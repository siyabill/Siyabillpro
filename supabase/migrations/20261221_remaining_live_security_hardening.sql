-- ==============================================================================
-- Migration: Remaining Live Security Hardening (Follow-up to 20261216)
-- Date: 2026-12-21
-- Purpose: Close critical security gaps in RPCs, RLS policies, and anon grants
--          with ZERO data modifications or data loss.
--   1. Fix NULL-check bypass & revoke anon execute on admin_process_payment_request
--   2. Fix NULL-check bug & search_path on admin_unblock_user
--   3. Revoke client execute on legacy claim_referral (free 30-day exploit)
--   4. Fix mutable search_path on verify_table_pin (Security Advisor 0011)
--   5. Drop leftover wide-open RLS policies on licenses, settings, self_orders,
--      and restaurant_profile
--   6. Revoke unnecessary anon table privileges on private tenant tables
-- Safe to run multiple times (idempotent).
-- ==============================================================================

-- ─── 1. Fix admin_process_payment_request NULL bypass & anon execute ─────────

CREATE OR REPLACE FUNCTION public.admin_process_payment_request(
  p_request_id    uuid,
  p_action        text,
  p_license_key   text,
  p_duration_days integer,
  p_admin_notes   text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request        public.payment_requests%ROWTYPE;
  v_now_ms         BIGINT;
  v_target_expiry  BIGINT;
  v_current_status TEXT;
  v_current_expiry BIGINT;
BEGIN
  -- COALESCE prevents NULL <> 'email' evaluating to NULL (falsy) in PL/pgSQL
  IF COALESCE(auth.jwt() ->> 'email', '') <> 'gudduk483@gmail.com'
     AND COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'superadmin' THEN
    RAISE EXCEPTION 'Access Denied: Only superadmin can call this function.';
  END IF;

  -- Lock row to prevent concurrent double-approval
  SELECT * INTO v_request
  FROM   public.payment_requests
  WHERE  id = p_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment request not found or already processed (id: %)', p_request_id;
  END IF;

  IF p_action = 'approve' THEN
    IF p_duration_days IS NULL OR p_duration_days <= 0 THEN
      RAISE EXCEPTION 'Invalid duration days: %', p_duration_days;
    END IF;

    v_now_ms := (extract(epoch from now())::BIGINT) * 1000;

    SELECT subscription_status, subscription_expiry
    INTO   v_current_status, v_current_expiry
    FROM   public.restaurant_profile
    WHERE  app_user_id = v_request.app_user_id::UUID
    FOR UPDATE;

    IF v_current_status = 'premium' AND COALESCE(v_current_expiry, 0) > v_now_ms THEN
      v_target_expiry := v_current_expiry + (p_duration_days::BIGINT * 24 * 60 * 60 * 1000);
    ELSE
      v_target_expiry := v_now_ms + (p_duration_days::BIGINT * 24 * 60 * 60 * 1000);
    END IF;

    UPDATE public.restaurant_profile
    SET    subscription_status = 'premium',
           subscription_plan   = v_request.plan_id,
           subscription_expiry = v_target_expiry,
           license_key         = p_license_key,
           updated_at          = now()
    WHERE  app_user_id = v_request.app_user_id::UUID;

    INSERT INTO public.licenses (
      license_key, plan_type, expiry_days, status, restaurant_code,
      claimed_by_user_id, claimed_at, created_at
    ) VALUES (
      p_license_key,
      CASE
        WHEN v_request.plan_id = 'monthly' THEN 'monthly'
        WHEN v_request.plan_id = 'half-yearly' THEN 'half-yearly'
        WHEN v_request.plan_id = 'yearly' THEN 'yearly'
        ELSE 'lifetime'
      END,
      p_duration_days,
      'claimed',
      v_request.restaurant_code,
      v_request.app_user_id::UUID,
      now(),
      now()
    );

    UPDATE public.payment_requests
    SET    status       = 'approved',
           license_key  = p_license_key,
           admin_notes  = p_admin_notes,
           processed_at = now(),
           processed_by = 'admin_manual'
    WHERE  id = p_request_id;

  ELSIF p_action = 'reject' THEN
    UPDATE public.payment_requests
    SET    status       = 'rejected',
           admin_notes  = p_admin_notes,
           processed_at = now(),
           processed_by = 'admin_manual'
    WHERE  id = p_request_id;

  ELSE
    RAISE EXCEPTION 'Invalid action: %. Must be ''approve'' or ''reject''.', p_action;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_process_payment_request(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_payment_request(uuid, text, text, integer, text) TO authenticated, service_role;


-- ─── 2. Fix admin_unblock_user NULL check & search_path ──────────────────────

CREATE OR REPLACE FUNCTION public.admin_unblock_user(p_target_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.jwt() ->> 'email', '') <> 'gudduk483@gmail.com'
     AND COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'superadmin' THEN
    RAISE EXCEPTION 'Unauthorized: Sirf super admin unblock kar sakta hai';
  END IF;

  UPDATE public.user_rate_violations
     SET blocked_until  = NULL,
         blocked_reason = NULL,
         warning_count  = 0,
         unblocked_by   = auth.uid(),
         unblocked_at   = NOW(),
         updated_at     = NOW()
   WHERE user_id = p_target_user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_unblock_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unblock_user(uuid) TO service_role;


-- ─── 3. Disable legacy claim_referral (unverified free 30-day exploit) ───────

REVOKE ALL ON FUNCTION public.claim_referral(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_referral(text) TO service_role;

REVOKE ALL ON FUNCTION public.check_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_referral_code(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_rate_violation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_rate_violation() TO authenticated, service_role;


-- ─── 4. Fix mutable search_path on verify_table_pin ──────────────────────────

ALTER FUNCTION public.verify_table_pin(text, text, text) SET search_path = public, pg_temp;


-- ─── 5. Drop leftover wide-open RLS policies ─────────────────────────────────

-- licenses: remove global read and direct bypass policies (use activate_license RPC)
DROP POLICY IF EXISTS "Global read licenses" ON public.licenses;
DROP POLICY IF EXISTS "licenses_select" ON public.licenses;
DROP POLICY IF EXISTS "licenses_update" ON public.licenses;

-- settings: remove policy letting any authenticated user overwrite 'global' rows
DROP POLICY IF EXISTS "Users can update their own settings" ON public.settings;

-- self_orders: force QR self-orders through create_public_self_order RPC (PIN + price check)
DROP POLICY IF EXISTS "Allow public insert" ON public.self_orders;

-- restaurant_profile: force unauthenticated reads through get_public_restaurant_info RPC
DROP POLICY IF EXISTS "Allow public select on restaurant_profile" ON public.restaurant_profile;


-- ─── 6. Least-privilege anon table grants on private tenant tables ───────────
-- Note: Public SELECT remains intact on categories, menu_items, settings, and subscription_plans.

REVOKE ALL ON public.active_orders        FROM anon;
REVOKE ALL ON public.bills                FROM anon;
REVOKE ALL ON public.kds_orders           FROM anon;
REVOKE ALL ON public.licenses             FROM anon;
REVOKE ALL ON public.presence_pings       FROM anon;
REVOKE ALL ON public.restaurant_profile   FROM anon;
REVOKE ALL ON public.restaurant_settings  FROM anon;
REVOKE ALL ON public.self_orders          FROM anon;
REVOKE ALL ON public.stock_items          FROM anon;
REVOKE ALL ON public.stock_transactions   FROM anon;
REVOKE ALL ON public.support_tickets      FROM anon;
REVOKE ALL ON public.user_rate_violations FROM anon;

NOTIFY pgrst, 'reload schema';
