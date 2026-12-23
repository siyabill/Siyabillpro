-- ==============================================================================
-- Migration: Full Cleanup of Unused Tables, Disabled Online Delivery & Legacy RPCs
-- Date: 2026-12-23
-- Run in Supabase SQL Editor (Dashboard -> SQL Editor -> New Query)
--
-- Everything dropped here has 0 rows and 0 active callers across Main POS,
-- React Admin Portal, and Flutter Admin.
-- QR Dine-in Table Self-Ordering (self_orders, verify_table_pin,
-- get_public_restaurant_info, get_public_restaurant_menu, create_public_self_order)
-- remains 100% intact.
-- ==============================================================================

-- 1. Unused FCM leftover table (0 rows, 0 callers)
DROP TABLE IF EXISTS public.device_tokens;

-- 2. Disabled legacy RPCs (replaced by check_referral_code/grant_referrer_reward & assign_official_bill_number)
DROP FUNCTION IF EXISTS public.claim_referral(text);
DROP FUNCTION IF EXISTS public.assign_bill_number_if_null();

-- 3. Disabled Online Delivery / Takeaway cron job, RPCs, table, and settings columns
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-fake-online-orders') THEN
    PERFORM cron.unschedule('cleanup-fake-online-orders');
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.create_public_online_order(text, text, text, text, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.get_public_order_status(uuid);
DROP TABLE IF EXISTS public.online_orders;

-- Update get_public_restaurant_info before dropping the two unused columns
CREATE OR REPLACE FUNCTION public.get_public_restaurant_info(p_restaurant_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_clean_code text;
  v_ip         text;
  v_profile    RECORD;
BEGIN
  v_ip := private.get_client_ip();
  IF NOT private.check_rate_limit('pubinfo:' || v_ip, 60, 60, 120) THEN
    RAISE EXCEPTION 'Too many requests. Please slow down.' USING ERRCODE = 'P0001';
  END IF;

  v_clean_code := UPPER(TRIM(COALESCE(p_restaurant_code, '')));
  IF v_clean_code = '' THEN
    RETURN NULL;
  END IF;

  SELECT restaurant_name, upi_id, upi_enabled
  INTO   v_profile
  FROM   public.restaurant_profile
  WHERE  UPPER(TRIM(restaurant_code)) = v_clean_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'restaurant_name', COALESCE(v_profile.restaurant_name, 'Restaurant'),
    'upi_id', CASE WHEN COALESCE(v_profile.upi_enabled, false) THEN COALESCE(v_profile.upi_id, '') ELSE '' END,
    'upi_enabled', COALESCE(v_profile.upi_enabled, false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_restaurant_info(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_restaurant_info(text) TO anon, authenticated, service_role;

ALTER TABLE public.restaurant_settings
  DROP COLUMN IF EXISTS online_delivery_enabled,
  DROP COLUMN IF EXISTS online_takeaway_enabled;

NOTIFY pgrst, 'reload schema';
