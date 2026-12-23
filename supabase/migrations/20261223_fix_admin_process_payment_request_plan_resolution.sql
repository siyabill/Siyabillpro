-- Fix admin_process_payment_request so UUID plan_id values submitted by POS
-- resolve to canonical plan slugs ('monthly' | 'half-yearly' | 'yearly' | 'lifetime')
-- instead of defaulting to 'lifetime' in licenses.plan_type and writing raw UUIDs
-- to restaurant_profile.subscription_plan.

CREATE OR REPLACE FUNCTION public.admin_process_payment_request(
  p_request_id uuid,
  p_action text,
  p_license_key text,
  p_duration_days integer,
  p_admin_notes text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_request        public.payment_requests%ROWTYPE;
  v_now_ms         bigint;
  v_target_expiry  bigint;
  v_current_status text;
  v_current_expiry bigint;
  v_clean_key      text;
  v_plan_days      numeric;
  v_plan_name      text;
  v_resolved_plan  text;
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Access Denied: Only superadmin can call this function.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM   public.payment_requests
  WHERE  id = p_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment request not found or already processed';
  END IF;

  IF p_action = 'approve' THEN
    v_clean_key := NULLIF(TRIM(COALESCE(p_license_key, '')), '');
    IF v_clean_key IS NULL THEN
      RAISE EXCEPTION 'License key is required when approving payment request';
    END IF;
    IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 36500 THEN
      RAISE EXCEPTION 'Invalid duration days';
    END IF;

    IF v_request.plan_id IN ('monthly', 'half-yearly', 'yearly', 'lifetime') THEN
      v_resolved_plan := v_request.plan_id;
    ELSE
      SELECT duration_days, name
      INTO   v_plan_days, v_plan_name
      FROM   public.subscription_plans
      WHERE  id::text = v_request.plan_id
      LIMIT  1;

      v_plan_name := LOWER(COALESCE(v_plan_name, v_request.plan_name, v_request.plan_id, ''));
      v_plan_days := COALESCE(v_plan_days, p_duration_days);

      IF v_plan_days >= 3650 OR v_plan_name LIKE '%life%' OR v_plan_name LIKE '%permanent%' THEN
        v_resolved_plan := 'lifetime';
      ELSIF v_plan_days >= 360 OR (v_plan_name LIKE '%year%' AND v_plan_name NOT LIKE '%half%') THEN
        v_resolved_plan := 'yearly';
      ELSIF v_plan_days >= 150 OR v_plan_name LIKE '%half%' OR v_plan_name LIKE '%6 month%' THEN
        v_resolved_plan := 'half-yearly';
      ELSE
        v_resolved_plan := 'monthly';
      END IF;
    END IF;

    PERFORM set_config('app.trusted_profile_mutation', 'on', true);
    v_now_ms := (extract(epoch from now())::bigint) * 1000;

    SELECT subscription_status, subscription_expiry
    INTO   v_current_status, v_current_expiry
    FROM   public.restaurant_profile
    WHERE  app_user_id = v_request.app_user_id::uuid
    FOR UPDATE;

    IF v_current_status = 'premium' AND COALESCE(v_current_expiry, 0) > v_now_ms THEN
      v_target_expiry := v_current_expiry + (p_duration_days::bigint * 24 * 60 * 60 * 1000);
    ELSE
      v_target_expiry := v_now_ms + (p_duration_days::bigint * 24 * 60 * 60 * 1000);
    END IF;

    UPDATE public.restaurant_profile
    SET    subscription_status = 'premium',
           subscription_plan   = CASE
             WHEN subscription_plan = 'lifetime' THEN 'lifetime'
             ELSE v_resolved_plan
           END,
           subscription_expiry = v_target_expiry,
           license_key         = CASE
             WHEN subscription_plan = 'lifetime' AND v_resolved_plan <> 'lifetime' AND COALESCE(license_key, '') <> '' THEN license_key
             ELSE v_clean_key
           END,
           updated_at          = now()
    WHERE  app_user_id = v_request.app_user_id::uuid;

    INSERT INTO public.licenses (
      license_key, plan_type, expiry_days, status, restaurant_code,
      claimed_by_user_id, claimed_at, created_at
    ) VALUES (
      v_clean_key,
      v_resolved_plan,
      p_duration_days,
      'claimed',
      v_request.restaurant_code,
      v_request.app_user_id::uuid,
      now(),
      now()
    );

    UPDATE public.payment_requests
    SET    status       = 'approved',
           license_key  = v_clean_key,
           admin_notes  = p_admin_notes,
           processed_at = now(),
           processed_by = auth.uid()::text
    WHERE  id = p_request_id;

  ELSIF p_action = 'reject' THEN
    UPDATE public.payment_requests
    SET    status       = 'rejected',
           admin_notes  = p_admin_notes,
           processed_at = now(),
           processed_by = auth.uid()::text
    WHERE  id = p_request_id;
  ELSE
    RAISE EXCEPTION 'Invalid action';
  END IF;

  PERFORM private.write_audit_log(
    auth.uid(),
    'admin_payment_request_' || p_action,
    'payment_requests',
    p_request_id::text,
    jsonb_build_object(
      'target_user_id', v_request.app_user_id,
      'duration_days', p_duration_days,
      'resolved_plan', v_resolved_plan
    )
  );
END;
$function$;
