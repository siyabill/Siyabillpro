-- ==============================================================================
-- Migration: Comprehensive Security, RLS, RPC & Data Integrity Hardening
-- Date: 2026-12-16
-- Purpose: Remediate critical security and transactional integrity audit findings
--          while preserving 100% of existing tenant data and active licenses.
-- Safe to run multiple times (idempotent).
-- ==============================================================================

-- ─── 1. SEC-01: Lock down account_requests & destructive SECURITY DEFINER RPCs ─

ALTER TABLE public.account_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_can_create_account_requests" ON public.account_requests;
CREATE POLICY "users_can_create_account_requests"
  ON public.account_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    app_user_id = auth.uid()::TEXT
    AND status = 'pending'
    AND processed_at IS NULL
    AND processed_by IS NULL
  );

DROP POLICY IF EXISTS "users_can_cancel_own_account_requests" ON public.account_requests;
CREATE POLICY "users_can_cancel_own_account_requests"
  ON public.account_requests
  FOR UPDATE
  TO authenticated
  USING (app_user_id = auth.uid()::TEXT AND status = 'pending')
  WITH CHECK (app_user_id = auth.uid()::TEXT AND status = 'cancelled');

REVOKE ALL ON public.account_requests FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.account_requests TO authenticated;
GRANT ALL ON public.account_requests TO service_role;

CREATE OR REPLACE FUNCTION public.perform_account_reset(p_user_id TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: Administrative privilege required';
  END IF;

  v_uid := p_user_id::UUID;

  DELETE FROM public.bills                 WHERE app_user_id = v_uid;
  DELETE FROM public.kds_orders            WHERE app_user_id = v_uid;
  DELETE FROM public.stock_transactions    WHERE app_user_id = v_uid;
  DELETE FROM public.expenses              WHERE app_user_id = v_uid;
  DELETE FROM public.customers             WHERE app_user_id = v_uid;
  DELETE FROM public.customer_transactions WHERE app_user_id = v_uid;
  DELETE FROM public.pos_customers         WHERE app_user_id = v_uid;
  DELETE FROM public.support_tickets       WHERE app_user_id::TEXT = p_user_id;

  UPDATE public.restaurant_settings
  SET    bill_sequence = 1,
         kot_sequence  = 1,
         updated_at    = now()
  WHERE  app_user_id = v_uid;
END;
$$;

CREATE OR REPLACE FUNCTION public.perform_account_delete(p_user_id TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: Administrative privilege required';
  END IF;

  v_uid := p_user_id::UUID;

  DELETE FROM public.bills                 WHERE app_user_id = v_uid;
  DELETE FROM public.kds_orders            WHERE app_user_id = v_uid;
  DELETE FROM public.stock_transactions    WHERE app_user_id = v_uid;
  DELETE FROM public.stock_items           WHERE app_user_id = v_uid;
  DELETE FROM public.expenses              WHERE app_user_id = v_uid;
  DELETE FROM public.customers             WHERE app_user_id = v_uid;
  DELETE FROM public.customer_transactions WHERE app_user_id = v_uid;
  DELETE FROM public.pos_customers         WHERE app_user_id = v_uid;
  DELETE FROM public.menu_items            WHERE app_user_id = v_uid;
  DELETE FROM public.categories            WHERE app_user_id = v_uid;
  DELETE FROM public.restaurant_settings   WHERE app_user_id = v_uid;
  DELETE FROM public.restaurant_profile    WHERE app_user_id = v_uid;
  DELETE FROM public.support_tickets       WHERE app_user_id::TEXT = p_user_id;
  DELETE FROM public.settings              WHERE app_user_id = p_user_id;
  DELETE FROM public.licenses              WHERE claimed_by_user_id = v_uid;

  DELETE FROM auth.users WHERE id = v_uid;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_process_account_request(
  p_request_id UUID,
  p_action     TEXT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.account_requests%ROWTYPE;
BEGIN
  IF COALESCE(auth.jwt() ->> 'email', '') <> 'gudduk483@gmail.com'
     AND COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'superadmin' THEN
    RAISE EXCEPTION 'Access Denied: Only superadmin can call this function.';
  END IF;

  SELECT * INTO v_request
  FROM   public.account_requests
  WHERE  id = p_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found or already processed (id: %)', p_request_id;
  END IF;

  IF p_action = 'approve' THEN
    IF v_request.request_type = 'reset' THEN
      PERFORM public.perform_account_reset(v_request.app_user_id);
    ELSIF v_request.request_type = 'delete' THEN
      PERFORM public.perform_account_delete(v_request.app_user_id);
    END IF;

    UPDATE public.account_requests
    SET    status       = 'executed',
           processed_at = now(),
           processed_by = 'admin_manual'
    WHERE  id = p_request_id;
  ELSIF p_action = 'reject' THEN
    UPDATE public.account_requests
    SET    status       = 'rejected',
           processed_at = now(),
           processed_by = 'admin_manual'
    WHERE  id = p_request_id;
  ELSE
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_expired_account_requests()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.account_requests%ROWTYPE;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin') AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: Scheduled/service privilege required';
  END IF;

  FOR v_request IN
    SELECT * FROM public.account_requests
    WHERE  status = 'pending'
    AND    expires_at < now()
  LOOP
    BEGIN
      IF v_request.request_type = 'reset' THEN
        PERFORM public.perform_account_reset(v_request.app_user_id);
      ELSIF v_request.request_type = 'delete' THEN
        PERFORM public.perform_account_delete(v_request.app_user_id);
      END IF;

      UPDATE public.account_requests
      SET    status       = 'executed',
             processed_at = now(),
             processed_by = 'auto_cron'
      WHERE  id = v_request.id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Failed to process account request %: %', v_request.id, SQLERRM;
    END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.perform_account_reset(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.perform_account_delete(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_expired_account_requests() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_process_account_request(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.perform_account_reset(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.perform_account_delete(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_expired_account_requests() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_process_account_request(UUID, TEXT) TO authenticated, service_role;


-- ─── 2. SEC-03 & SEC-04: Referral Reward Hardening & Atomic License Activation ─

CREATE OR REPLACE FUNCTION public.grant_referrer_reward(p_referrer_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_claimant_uid UUID;
  v_claimant_ref_code TEXT;
  v_claimant_reward_granted BOOLEAN;
  v_claimant_plan TEXT;
  v_claimant_status TEXT;
  v_claimant_license TEXT;
  v_license_claimed BOOLEAN;
  v_referrer_uid UUID;
  v_referrer_expiry BIGINT;
  v_now_ms BIGINT;
  v_reward_ms BIGINT := 30::BIGINT * 24 * 60 * 60 * 1000;
BEGIN
  v_claimant_uid := auth.uid();
  IF v_claimant_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Unauthorized: User not authenticated');
  END IF;

  SELECT referred_by,
         COALESCE(referred_by_reward_granted, false),
         subscription_plan,
         subscription_status,
         license_key
  INTO   v_claimant_ref_code,
         v_claimant_reward_granted,
         v_claimant_plan,
         v_claimant_status,
         v_claimant_license
  FROM   public.restaurant_profile
  WHERE  app_user_id = v_claimant_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Profile not found');
  END IF;

  IF v_claimant_reward_granted THEN
    RETURN jsonb_build_object('success', false, 'message', 'Referral reward already granted');
  END IF;

  IF v_claimant_ref_code IS NULL OR UPPER(v_claimant_ref_code) <> UPPER(COALESCE(p_referrer_code, '')) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Referral code does not match registered referrer');
  END IF;

  IF v_claimant_status <> 'premium' OR v_claimant_plan NOT IN ('yearly', 'lifetime') THEN
    RETURN jsonb_build_object('success', false, 'message', 'Qualifying yearly or lifetime subscription required');
  END IF;

  -- Verify user holds a server-claimed yearly/lifetime license
  SELECT EXISTS (
    SELECT 1 FROM public.licenses
    WHERE claimed_by_user_id = v_claimant_uid
      AND UPPER(license_key) = UPPER(COALESCE(v_claimant_license, ''))
      AND status = 'claimed'
      AND plan_type IN ('yearly', 'lifetime')
  ) INTO v_license_claimed;

  IF NOT v_license_claimed THEN
    RETURN jsonb_build_object('success', false, 'message', 'Verified claimed yearly/lifetime license required');
  END IF;

  SELECT app_user_id, subscription_expiry
  INTO   v_referrer_uid, v_referrer_expiry
  FROM   public.restaurant_profile
  WHERE  UPPER(restaurant_code) = UPPER(p_referrer_code)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Referrer not found');
  END IF;

  IF v_referrer_uid = v_claimant_uid THEN
    RETURN jsonb_build_object('success', false, 'message', 'Self-referral reward is not allowed');
  END IF;

  v_now_ms := (extract(epoch from now()) * 1000)::BIGINT;

  UPDATE public.restaurant_profile
  SET    subscription_status = 'premium',
         subscription_expiry = CASE
           WHEN subscription_expiry IS NULL OR subscription_expiry < v_now_ms THEN v_now_ms + v_reward_ms
           ELSE subscription_expiry + v_reward_ms
         END,
         updated_at = NOW()
  WHERE  app_user_id = v_referrer_uid;

  UPDATE public.restaurant_profile
  SET    referred_by_reward_granted = true,
         updated_at = NOW()
  WHERE  app_user_id = v_claimant_uid;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Referral reward of 30 days granted to referrer successfully!'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.grant_referrer_reward(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_referrer_reward(TEXT) TO authenticated;


CREATE OR REPLACE FUNCTION public.activate_license(
  p_license_key     TEXT,
  p_restaurant_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid           UUID;
  v_clean_key     TEXT;
  v_clean_code    TEXT;
  v_lic           public.licenses%ROWTYPE;
  v_profile       public.restaurant_profile%ROWTYPE;
  v_now_ms        BIGINT;
  v_duration_ms   BIGINT := 0;
  v_new_expiry    BIGINT;
  v_plan          TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Authentication required');
  END IF;

  v_clean_key  := UPPER(TRIM(COALESCE(p_license_key, '')));
  v_clean_code := UPPER(TRIM(COALESCE(p_restaurant_code, '')));

  IF v_clean_key = '' OR v_clean_code = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'License key and restaurant code are required');
  END IF;

  SELECT * INTO v_lic
  FROM   public.licenses
  WHERE  UPPER(TRIM(license_key)) = v_clean_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'License key not found on server');
  END IF;

  IF v_lic.restaurant_code IS NOT NULL AND TRIM(v_lic.restaurant_code) <> ''
     AND UPPER(TRIM(v_lic.restaurant_code)) <> v_clean_code THEN
    RETURN jsonb_build_object('success', false, 'message', 'License key does not belong to this restaurant code');
  END IF;

  SELECT * INTO v_profile
  FROM   public.restaurant_profile
  WHERE  app_user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Restaurant profile not found');
  END IF;

  v_now_ms := (extract(epoch from now()) * 1000)::BIGINT;
  v_plan := COALESCE(v_lic.plan_type, 'monthly');

  -- If already claimed by another user, deny
  IF v_lic.status = 'claimed' AND v_lic.claimed_by_user_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'message', 'This license key has already been claimed by another account');
  END IF;

  -- If already claimed by THIS user (e.g., reinstall / second terminal), restore without re-stacking duration
  IF v_lic.status = 'claimed' AND v_lic.claimed_by_user_id = v_uid THEN
    v_new_expiry := COALESCE(
      v_profile.subscription_expiry,
      v_now_ms + (COALESCE(v_lic.expiry_days, 30)::BIGINT * 24 * 60 * 60 * 1000)
    );
    UPDATE public.restaurant_profile
    SET    subscription_status = 'premium',
           subscription_plan   = v_plan,
           subscription_expiry = v_new_expiry,
           license_key         = v_lic.license_key,
           updated_at          = now()
    WHERE  app_user_id = v_uid;

    RETURN jsonb_build_object(
      'success', true,
      'already_claimed', true,
      'plan', v_plan,
      'subscription_expiry', v_new_expiry,
      'message', 'License restored on this device'
    );
  END IF;

  IF v_lic.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'message', 'License key is inactive or revoked');
  END IF;

  -- Compute server-authoritative duration
  IF v_plan = 'lifetime' THEN
    v_duration_ms := 36500::BIGINT * 24 * 60 * 60 * 1000;
  ELSE
    v_duration_ms := COALESCE(v_lic.expiry_days,
      CASE v_plan
        WHEN 'monthly' THEN 30
        WHEN 'half-yearly' THEN 180
        WHEN 'yearly' THEN 365
        ELSE 30
      END
    )::BIGINT * 24 * 60 * 60 * 1000;
  END IF;

  IF v_profile.subscription_status = 'premium' AND v_profile.subscription_expiry IS NOT NULL AND v_profile.subscription_expiry > v_now_ms THEN
    v_new_expiry := v_profile.subscription_expiry + v_duration_ms;
  ELSE
    v_new_expiry := v_now_ms + v_duration_ms;
  END IF;

  UPDATE public.licenses
  SET    status             = 'claimed',
         claimed_by_user_id = v_uid,
         claimed_at         = now(),
         restaurant_code    = COALESCE(NULLIF(TRIM(restaurant_code), ''), v_clean_code)
  WHERE  id = v_lic.id;

  UPDATE public.restaurant_profile
  SET    subscription_status = 'premium',
         subscription_plan   = v_plan,
         subscription_expiry = v_new_expiry,
         license_key         = v_lic.license_key,
         activation_date     = COALESCE(activation_date, v_now_ms),
         updated_at          = now()
  WHERE  app_user_id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'already_claimed', false,
    'plan', v_plan,
    'subscription_expiry', v_new_expiry,
    'message', 'License activated successfully'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_license(TEXT, TEXT) TO authenticated;


-- ─── 3. SEC-05: Remove Global Public Reads & Realtime License Broadcasts ──────

DROP POLICY IF EXISTS "Allow authenticated claim license" ON public.licenses;
DROP POLICY IF EXISTS "Allow authenticated update claim license" ON public.licenses;
DROP POLICY IF EXISTS "Users can read own claimed licenses" ON public.licenses;
CREATE POLICY "Users can read own claimed licenses"
  ON public.licenses
  FOR SELECT
  TO authenticated
  USING (claimed_by_user_id = auth.uid());

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'licenses'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.licenses;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not drop licenses from supabase_realtime: %', SQLERRM;
END $$;

DROP POLICY IF EXISTS "Allow public select on restaurant_settings" ON public.restaurant_settings;
DROP POLICY IF EXISTS "Allow public select on online_orders" ON public.online_orders;

-- Safe public RPC returning only storefront info + online order toggles (no secrets/sequences)
CREATE OR REPLACE FUNCTION public.get_public_restaurant_info(p_restaurant_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile  RECORD;
  v_settings RECORD;
BEGIN
  SELECT app_user_id, restaurant_name, upi_id, upi_enabled
  INTO   v_profile
  FROM   public.restaurant_profile
  WHERE  UPPER(restaurant_code) = UPPER(TRIM(COALESCE(p_restaurant_code, '')))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT online_delivery_enabled, online_takeaway_enabled
  INTO   v_settings
  FROM   public.restaurant_settings
  WHERE  app_user_id = v_profile.app_user_id
    AND  id = 'global'
  LIMIT 1;

  RETURN jsonb_build_object(
    'app_user_id', v_profile.app_user_id,
    'restaurant_name', COALESCE(v_profile.restaurant_name, 'Restaurant'),
    'upi_id', COALESCE(v_profile.upi_id, ''),
    'upi_enabled', COALESCE(v_profile.upi_enabled, false),
    'online_delivery_enabled', COALESCE(v_settings.online_delivery_enabled, true),
    'online_takeaway_enabled', COALESCE(v_settings.online_takeaway_enabled, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_restaurant_info(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_restaurant_info(TEXT) TO anon, authenticated;

-- Safe public RPC returning non-PII status for a known order UUID
CREATE OR REPLACE FUNCTION public.get_public_order_status(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ord RECORD;
BEGIN
  SELECT id, status, order_type, est_prep_time, created_at, timestamp
  INTO   v_ord
  FROM   public.online_orders
  WHERE  id = p_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_ord.id,
    'status', v_ord.status,
    'order_type', v_ord.order_type,
    'est_prep_time', v_ord.est_prep_time,
    'created_at', v_ord.created_at,
    'timestamp', v_ord.timestamp
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_order_status(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_order_status(UUID) TO anon, authenticated;


-- ─── 4. SEC-06, SEC-08, SEC-09: Server-Validated Public Ordering & Rate Limits ─

DROP POLICY IF EXISTS "Rate limit by IP: max 100 per hour" ON public.online_orders;
DROP POLICY IF EXISTS "Rate limit by phone: max 5 per hour" ON public.online_orders;
DROP POLICY IF EXISTS "Allow public insert on online_orders" ON public.online_orders;

REVOKE INSERT, SELECT, UPDATE, DELETE ON public.online_orders FROM anon;

CREATE OR REPLACE FUNCTION public.create_public_online_order(
  p_restaurant_code  TEXT,
  p_customer_name    TEXT,
  p_customer_phone   TEXT,
  p_order_type       TEXT,
  p_delivery_address TEXT,
  p_pickup_time      TEXT,
  p_items            JSONB,
  p_client_ip        TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid           UUID;
  v_clean_phone   TEXT;
  v_delivery_on   BOOLEAN := true;
  v_takeaway_on   BOOLEAN := true;
  v_phone_count   INTEGER;
  v_ip_count      INTEGER;
  v_elem          JSONB;
  v_raw_id        TEXT;
  v_qty           INTEGER;
  v_menu_row      RECORD;
  v_variant       JSONB;
  v_variant_name  TEXT;
  v_base_id       TEXT;
  v_unit_price    NUMERIC;
  v_item_name     TEXT;
  v_verified_items JSONB := '[]'::jsonb;
  v_order_id      UUID;
  v_ts            BIGINT;
BEGIN
  SELECT app_user_id INTO v_uid
  FROM   public.restaurant_profile
  WHERE  UPPER(restaurant_code) = UPPER(TRIM(COALESCE(p_restaurant_code, '')))
  LIMIT 1;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Restaurant not found';
  END IF;

  SELECT COALESCE(online_delivery_enabled, true), COALESCE(online_takeaway_enabled, true)
  INTO   v_delivery_on, v_takeaway_on
  FROM   public.restaurant_settings
  WHERE  app_user_id = v_uid AND id = 'global'
  LIMIT 1;

  IF p_order_type = 'delivery' AND NOT v_delivery_on THEN
    RAISE EXCEPTION 'Online delivery is currently disabled';
  ELSIF p_order_type = 'takeaway' AND NOT v_takeaway_on THEN
    RAISE EXCEPTION 'Online takeaway is currently disabled';
  ELSIF p_order_type NOT IN ('delivery', 'takeaway') THEN
    RAISE EXCEPTION 'Invalid order type';
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_customer_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) > 10 THEN
    v_clean_phone := right(v_clean_phone, 10);
  END IF;
  IF v_clean_phone !~ '^[0-9]{10}$' THEN
    RAISE EXCEPTION 'A valid 10-digit phone number is required';
  END IF;

  IF TRIM(COALESCE(p_customer_name, '')) = '' THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  IF p_order_type = 'delivery' AND TRIM(COALESCE(p_delivery_address, '')) = '' THEN
    RAISE EXCEPTION 'Delivery address is required';
  END IF;
  IF p_order_type = 'takeaway' AND TRIM(COALESCE(p_pickup_time, '')) = '' THEN
    RAISE EXCEPTION 'Pickup time is required';
  END IF;

  -- Real per-phone & per-IP rate limits (both enforced independently!)
  SELECT COUNT(*) INTO v_phone_count
  FROM   public.online_orders
  WHERE  customer_phone = v_clean_phone
    AND  created_at > (now() - INTERVAL '1 hour');
  IF v_phone_count >= 5 THEN
    RAISE EXCEPTION 'Rate limit exceeded for this phone number. Please wait before ordering again.';
  END IF;

  IF p_client_ip IS NOT NULL AND TRIM(p_client_ip) <> '' THEN
    SELECT COUNT(*) INTO v_ip_count
    FROM   public.online_orders
    WHERE  client_ip = TRIM(p_client_ip)
      AND  created_at > (now() - INTERVAL '1 hour');
    IF v_ip_count >= 100 THEN
      RAISE EXCEPTION 'Too many orders from this network.';
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order cart cannot be empty';
  END IF;

  -- Re-price every item strictly from authoritative menu_items table
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_raw_id := COALESCE(v_elem -> 'menuItem' ->> 'id', v_elem ->> 'menuItemId', '');
    v_qty    := COALESCE((v_elem ->> 'quantity')::INTEGER, 0);

    IF v_qty < 1 OR v_qty > 50 THEN
      RAISE EXCEPTION 'Item quantity must be between 1 and 50';
    END IF;

    -- Exact match first, then variant format "<menu_id>-<variant_name>"
    SELECT id, name, price, category, variants, printer_target
    INTO   v_menu_row
    FROM   public.menu_items
    WHERE  app_user_id = v_uid AND id = v_raw_id AND is_active = true
    LIMIT 1;

    IF FOUND THEN
      v_unit_price := v_menu_row.price;
      v_item_name  := v_menu_row.name;
    ELSE
      SELECT id, name, price, category, variants, printer_target
      INTO   v_menu_row
      FROM   public.menu_items
      WHERE  app_user_id = v_uid
        AND  is_active = true
        AND  v_raw_id LIKE (id || '-%')
      ORDER BY length(id) DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Menu item unavailable: %', v_raw_id;
      END IF;

      v_base_id := v_menu_row.id;
      v_variant_name := substr(v_raw_id, length(v_base_id) + 2);
      v_unit_price := NULL;

      IF v_menu_row.variants IS NOT NULL AND jsonb_typeof(v_menu_row.variants) = 'array' THEN
        FOR v_variant IN SELECT * FROM jsonb_array_elements(v_menu_row.variants)
        LOOP
          IF (v_variant ->> 'name') = v_variant_name AND COALESCE((v_variant ->> 'isActive')::BOOLEAN, true) THEN
            v_unit_price := (v_variant ->> 'price')::NUMERIC;
            v_item_name  := v_menu_row.name || ' (' || v_variant_name || ')';
            EXIT;
          END IF;
        END LOOP;
      END IF;

      IF v_unit_price IS NULL THEN
        RAISE EXCEPTION 'Menu item variant unavailable: %', v_raw_id;
      END IF;
    END IF;

    v_verified_items := v_verified_items || jsonb_build_array(
      jsonb_build_object(
        'menuItem', jsonb_build_object(
          'id', v_raw_id,
          'name', v_item_name,
          'price', v_unit_price,
          'category', v_menu_row.category,
          'printerTarget', COALESCE(v_menu_row.printer_target, 'kitchen')
        ),
        'quantity', v_qty
      )
    );
  END LOOP;

  v_ts := (extract(epoch from now()) * 1000)::BIGINT;

  INSERT INTO public.online_orders (
    app_user_id, customer_name, customer_phone, order_type,
    delivery_address, pickup_time, payment_method, payment_status,
    client_ip, items, status, timestamp
  ) VALUES (
    v_uid,
    LEFT(TRIM(p_customer_name), 100),
    v_clean_phone,
    p_order_type,
    CASE WHEN p_order_type = 'delivery' THEN LEFT(TRIM(p_delivery_address), 500) ELSE NULL END,
    CASE WHEN p_order_type = 'takeaway' THEN LEFT(TRIM(p_pickup_time), 100) ELSE NULL END,
    'UPI',
    'pending',
    NULLIF(LEFT(TRIM(COALESCE(p_client_ip, '')), 64), ''),
    v_verified_items,
    'pending',
    v_ts
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('id', v_order_id, 'status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_online_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_online_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) TO anon, authenticated;


CREATE OR REPLACE FUNCTION public.create_public_self_order(
  p_restaurant_code TEXT,
  p_table_id        TEXT,
  p_pin             TEXT,
  p_customer_name   TEXT,
  p_customer_phone  TEXT,
  p_items           JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid           UUID;
  v_pin_ok        BOOLEAN := false;
  v_clean_phone   TEXT;
  v_elem          JSONB;
  v_raw_id        TEXT;
  v_qty           INTEGER;
  v_menu_row      RECORD;
  v_variant       JSONB;
  v_variant_name  TEXT;
  v_unit_price    NUMERIC;
  v_item_name     TEXT;
  v_verified_items JSONB := '[]'::jsonb;
  v_order_id      UUID;
  v_ts            BIGINT;
BEGIN
  SELECT public.verify_table_pin(p_restaurant_code, p_table_id, p_pin) INTO v_pin_ok;
  IF NOT COALESCE(v_pin_ok, false) THEN
    RAISE EXCEPTION 'Invalid or expired table PIN';
  END IF;

  SELECT app_user_id INTO v_uid
  FROM   public.restaurant_profile
  WHERE  UPPER(restaurant_code) = UPPER(TRIM(COALESCE(p_restaurant_code, '')))
  LIMIT 1;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Restaurant not found';
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_customer_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) > 10 THEN
    v_clean_phone := right(v_clean_phone, 10);
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order cart cannot be empty';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_raw_id := COALESCE(v_elem -> 'menuItem' ->> 'id', v_elem ->> 'menuItemId', '');
    v_qty    := COALESCE((v_elem ->> 'quantity')::INTEGER, 0);

    IF v_qty < 1 OR v_qty > 50 THEN
      RAISE EXCEPTION 'Item quantity must be between 1 and 50';
    END IF;

    SELECT id, name, price, category, variants, printer_target
    INTO   v_menu_row
    FROM   public.menu_items
    WHERE  app_user_id = v_uid AND id = v_raw_id AND is_active = true
    LIMIT 1;

    IF FOUND THEN
      v_unit_price := v_menu_row.price;
      v_item_name  := v_menu_row.name;
    ELSE
      SELECT id, name, price, category, variants, printer_target
      INTO   v_menu_row
      FROM   public.menu_items
      WHERE  app_user_id = v_uid AND is_active = true AND v_raw_id LIKE (id || '-%')
      ORDER BY length(id) DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Menu item unavailable: %', v_raw_id;
      END IF;

      v_variant_name := substr(v_raw_id, length(v_menu_row.id) + 2);
      v_unit_price := NULL;

      IF v_menu_row.variants IS NOT NULL AND jsonb_typeof(v_menu_row.variants) = 'array' THEN
        FOR v_variant IN SELECT * FROM jsonb_array_elements(v_menu_row.variants)
        LOOP
          IF (v_variant ->> 'name') = v_variant_name AND COALESCE((v_variant ->> 'isActive')::BOOLEAN, true) THEN
            v_unit_price := (v_variant ->> 'price')::NUMERIC;
            v_item_name  := v_menu_row.name || ' (' || v_variant_name || ')';
            EXIT;
          END IF;
        END LOOP;
      END IF;

      IF v_unit_price IS NULL THEN
        RAISE EXCEPTION 'Menu item variant unavailable: %', v_raw_id;
      END IF;
    END IF;

    v_verified_items := v_verified_items || jsonb_build_array(
      jsonb_build_object(
        'menuItem', jsonb_build_object(
          'id', v_raw_id,
          'name', v_item_name,
          'price', v_unit_price,
          'category', v_menu_row.category,
          'printerTarget', COALESCE(v_menu_row.printer_target, 'kitchen')
        ),
        'quantity', v_qty
      )
    );
  END LOOP;

  v_ts := (extract(epoch from now()) * 1000)::BIGINT;

  INSERT INTO public.self_orders (
    app_user_id, table_id, customer_name, customer_phone, items, status, timestamp
  ) VALUES (
    v_uid,
    p_table_id,
    LEFT(TRIM(p_customer_name), 100),
    v_clean_phone,
    v_verified_items,
    'pending',
    v_ts
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('id', v_order_id, 'status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_self_order(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_self_order(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;


-- ─── 5. SEC-07: Tenant Authorization & Atomicity in Sequence RPCs ────────────

CREATE OR REPLACE FUNCTION public.get_next_bill_number(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current integer;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Forbidden: Cannot generate bill numbers for another tenant';
  END IF;

  UPDATE public.restaurant_settings
  SET bill_sequence = bill_sequence + 1,
      updated_at    = now()
  WHERE app_user_id = p_user_id
    AND id          = 'global'
  RETURNING bill_sequence - 1 INTO v_current;

  IF v_current IS NULL THEN
    RAISE EXCEPTION 'Restaurant settings not found for user %.', p_user_id;
  END IF;

  RETURN v_current;
END;
$$;

REVOKE ALL ON FUNCTION public.get_next_bill_number(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_bill_number(uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.get_next_kot_number(p_user_id uuid, p_date text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result integer;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Forbidden: Cannot generate KOT numbers for another tenant';
  END IF;

  -- Single atomic UPDATE prevents midnight rollover race condition
  UPDATE public.restaurant_settings
  SET kot_sequence = CASE
        WHEN last_kot_date IS DISTINCT FROM p_date THEN 2
        ELSE COALESCE(kot_sequence, 1) + 1
      END,
      last_kot_date = p_date,
      updated_at    = now()
  WHERE app_user_id = p_user_id
    AND id          = 'global'
  RETURNING CASE
    WHEN kot_sequence = 2 AND last_kot_date = p_date THEN 1
    ELSE kot_sequence - 1
  END INTO v_result;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Restaurant settings not found for user %.', p_user_id;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_next_kot_number(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_kot_number(uuid, text) TO authenticated;


-- ─── 6. DB-05 / POS-01: Atomic Stock Quantity Adjustment RPC ──────────────────

CREATE OR REPLACE FUNCTION public.adjust_stock_quantity(
  p_stock_id TEXT,
  p_delta    NUMERIC
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid     UUID;
  v_new_qty NUMERIC;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE public.stock_items
  SET    quantity     = GREATEST(0, COALESCE(quantity, 0) + p_delta),
         last_updated = (extract(epoch from now()) * 1000)::BIGINT,
         updated_at   = now()
  WHERE  app_user_id = v_uid
    AND  id = p_stock_id
  RETURNING quantity INTO v_new_qty;

  RETURN v_new_qty;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_stock_quantity(TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock_quantity(TEXT, NUMERIC) TO authenticated;


-- ─── 7. SEC-10, SEC-11, SEC-18: Payment Requests & Least-Privilege Grants ─────

DROP POLICY IF EXISTS "users_can_create_payment_requests" ON public.payment_requests;
CREATE POLICY "users_can_create_payment_requests"
  ON public.payment_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    app_user_id = auth.uid()::TEXT
    AND status = 'pending'
    AND license_key IS NULL
    AND processed_at IS NULL
    AND processed_by IS NULL
    AND admin_notes IS NULL
    AND amount > 0
    AND utr ~ '^[0-9]{12}$'
  );

DROP POLICY IF EXISTS "users_can_delete_own_payment_requests" ON public.payment_requests;
CREATE POLICY "users_can_delete_own_payment_requests"
  ON public.payment_requests
  FOR DELETE
  TO authenticated
  USING (
    app_user_id = auth.uid()::TEXT
    AND status IN ('pending', 'rejected')
  );

REVOKE ALL ON public.payment_requests FROM anon;
REVOKE ALL ON public.staff FROM anon;
REVOKE ALL ON public.staff_attendance FROM anon;
REVOKE ALL ON public.staff_advances FROM anon;
REVOKE ALL ON public.counter_cash FROM anon;
REVOKE ALL ON public.settings FROM anon;
GRANT SELECT ON public.settings TO anon;

DROP POLICY IF EXISTS "Users can manage their own counter_cash" ON public.counter_cash;
CREATE POLICY "Users can manage their own counter_cash"
  ON public.counter_cash
  FOR ALL
  TO authenticated
  USING (auth.uid() = app_user_id)
  WITH CHECK (auth.uid() = app_user_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'admin_unblock_user' AND pronamespace = 'public'::regnamespace) THEN
    REVOKE ALL ON FUNCTION public.admin_unblock_user(uuid) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.admin_unblock_user(uuid) TO service_role;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Note on admin_unblock_user: %', SQLERRM;
END $$;


-- ─── 8. SEC-22: Optional Idempotent Cleanup Cron Jobs ────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('cleanup-fake-online-orders')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-fake-online-orders');

    PERFORM cron.schedule(
      'cleanup-fake-online-orders',
      '0 * * * *',
      $cron$
        DELETE FROM public.online_orders
        WHERE (status = 'pending' AND created_at < now() - INTERVAL '24 hours')
           OR (status IN ('rejected', 'cancelled') AND created_at < now() - INTERVAL '7 days');
      $cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_cron setup: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
