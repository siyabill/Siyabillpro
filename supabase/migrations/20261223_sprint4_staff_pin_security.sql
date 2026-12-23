-- Sprint 4: Server-verified bcrypt-hashed 4-digit staff PINs with 5-attempt / 15-min lockout

CREATE TABLE IF NOT EXISTS private.staff_pins (
  app_user_id     uuid NOT NULL,
  staff_id        text NOT NULL,
  pin_hash        text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_user_id, staff_id),
  CONSTRAINT fk_staff_pins_staff
    FOREIGN KEY (app_user_id, staff_id)
    REFERENCES public.staff(app_user_id, id)
    ON DELETE CASCADE
);

REVOKE ALL ON TABLE private.staff_pins FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_staff_pin(p_staff_id text, p_pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'PIN must be exactly 4 digits' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff WHERE app_user_id = v_uid AND id = p_staff_id) THEN
    RAISE EXCEPTION 'Staff member not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO private.staff_pins (app_user_id, staff_id, pin_hash, failed_attempts, locked_until, updated_at)
  VALUES (v_uid, p_staff_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), 0, NULL, now())
  ON CONFLICT (app_user_id, staff_id) DO UPDATE
  SET pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, locked_until = NULL, updated_at = now();

  PERFORM private.write_audit_log(v_uid, 'staff_pin_set', 'staff', p_staff_id, jsonb_build_object('staff_id', p_staff_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.set_staff_pin(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_staff_pin(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_staff_pin(p_staff_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  DELETE FROM private.staff_pins WHERE app_user_id = v_uid AND staff_id = p_staff_id;
  PERFORM private.write_audit_log(v_uid, 'staff_pin_cleared', 'staff', p_staff_id, jsonb_build_object('staff_id', p_staff_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.clear_staff_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_staff_pin(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_staff_pin_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'staff_id', sp.staff_id,
      'has_pin', true,
      'is_locked', (sp.locked_until IS NOT NULL AND sp.locked_until > now()),
      'locked_until', sp.locked_until
    ))
    FROM private.staff_pins sp
    WHERE sp.app_user_id = v_uid
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.list_staff_pin_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_staff_pin_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.verify_staff_pin(p_staff_id text, p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_staff    public.staff%ROWTYPE;
  v_pin_row  private.staff_pins%ROWTYPE;
  v_attempts integer;
  v_lock     timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_staff FROM public.staff
  WHERE app_user_id = v_uid AND id = p_staff_id AND status = 'active' LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Active staff member not found.');
  END IF;

  SELECT * INTO v_pin_row FROM private.staff_pins
  WHERE app_user_id = v_uid AND staff_id = p_staff_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PIN not configured for this staff member.');
  END IF;

  IF v_pin_row.locked_until IS NOT NULL AND v_pin_row.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'locked', true, 'locked_until', v_pin_row.locked_until, 'error', 'Too many wrong attempts. Account locked temporarily.');
  END IF;

  IF p_pin IS NOT NULL AND p_pin ~ '^[0-9]{4}$'
     AND extensions.crypt(p_pin, v_pin_row.pin_hash) = v_pin_row.pin_hash THEN
    UPDATE private.staff_pins SET failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE app_user_id = v_uid AND staff_id = p_staff_id;
    PERFORM private.write_audit_log(v_uid, 'staff_pin_verified', 'staff', p_staff_id, jsonb_build_object('role', v_staff.role));
    RETURN jsonb_build_object('ok', true, 'staff', jsonb_build_object('id', v_staff.id, 'name', v_staff.name, 'role', v_staff.role));
  END IF;

  v_attempts := COALESCE(v_pin_row.failed_attempts, 0) + 1;
  IF v_attempts >= 5 THEN
    v_lock := now() + interval '15 minutes';
    UPDATE private.staff_pins SET failed_attempts = 0, locked_until = v_lock, updated_at = now()
    WHERE app_user_id = v_uid AND staff_id = p_staff_id;
    RETURN jsonb_build_object('ok', false, 'locked', true, 'locked_until', v_lock, 'error', 'Too many wrong PIN attempts. Locked for 15 minutes.');
  END IF;

  UPDATE private.staff_pins SET failed_attempts = v_attempts, updated_at = now()
  WHERE app_user_id = v_uid AND staff_id = p_staff_id;
  RETURN jsonb_build_object('ok', false, 'remaining_attempts', (5 - v_attempts), 'error', 'Incorrect PIN. ' || (5 - v_attempts)::text || ' attempts left.');
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_staff_pin(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_staff_pin(text, text) TO authenticated;
