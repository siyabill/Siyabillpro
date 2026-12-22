-- ==============================================================================
-- Siyabillpro — Complete Clean Initial Schema (Schema-Only, ZERO Old Data)
-- Prepared on 2026-12-22
-- Includes all 28 public tables, constraints, indexes, hardened functions,
-- triggers (including auth.users), RLS policies, grants, realtime, and cron.
-- ==============================================================================

-- ─── 1. Extensions ──────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_cron extension (enable in Dashboard if needed): %', SQLERRM;
END $$;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";

-- ─── 2. Tables ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public."account_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" text NOT NULL,
  "restaurant_name" text,
  "email" text,
  "request_type" text NOT NULL,
  "reason" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL,
  "processed_at" timestamp with time zone,
  "processed_by" text,
  CONSTRAINT "account_requests_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."active_orders" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "status" text DEFAULT 'available'::text NOT NULL,
  "orders" jsonb DEFAULT '[]'::jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  "table_pin" text,
  "customer_name" text,
  "customer_phone" text,
  CONSTRAINT "active_orders_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."bills" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "table_id" text,
  "items" jsonb DEFAULT '[]'::jsonb,
  "subtotal" numeric,
  "tax" numeric,
  "total" numeric,
  "discount" numeric DEFAULT 0,
  "customer_name" text,
  "customer_phone" text,
  "payment_method" text,
  "timestamp" bigint,
  "bill_number" numeric,
  "data" jsonb DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "bills_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."categories" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "name" text,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "categories_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."counter_cash" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "date" text NOT NULL,
  "timestamp" bigint NOT NULL,
  "cashier_name" text,
  "notes_500" numeric DEFAULT 0,
  "notes_200" numeric DEFAULT 0,
  "notes_100" numeric DEFAULT 0,
  "notes_50" numeric DEFAULT 0,
  "notes_20" numeric DEFAULT 0,
  "notes_10" numeric DEFAULT 0,
  "notes_5" numeric DEFAULT 0,
  "coins_20" numeric DEFAULT 0,
  "coins_10" numeric DEFAULT 0,
  "coins_5" numeric DEFAULT 0,
  "coins_2" numeric DEFAULT 0,
  "coins_1" numeric DEFAULT 0,
  "total_cash" numeric DEFAULT 0,
  "big_notes_total" numeric DEFAULT 0,
  "small_notes_coins_total" numeric DEFAULT 0,
  "owner_withdrawal" numeric DEFAULT 0,
  "counter_closing_float" numeric DEFAULT 0,
  "expected_cash" numeric,
  "discrepancy" numeric,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "counter_cash_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."customer_transactions" (
  "id" text NOT NULL,
  "app_user_id" uuid NOT NULL,
  "customer_id" text NOT NULL,
  "type" text NOT NULL,
  "amount" numeric NOT NULL,
  "related_bill_id" text,
  "timestamp" bigint NOT NULL,
  "note" text,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "customer_transactions_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."customers" (
  "id" text NOT NULL,
  "app_user_id" uuid NOT NULL,
  "name" text NOT NULL,
  "phone" text NOT NULL,
  "credit_limit" numeric DEFAULT 10000,
  "balance" numeric DEFAULT 0,
  "timestamp" bigint NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "customers_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."device_tokens" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" uuid NOT NULL,
  "fcm_token" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "device_tokens_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."expenses" (
  "id" text NOT NULL,
  "app_user_id" uuid NOT NULL,
  "amount" numeric NOT NULL,
  "category" text NOT NULL,
  "payment_method" text NOT NULL,
  "note" text,
  "timestamp" bigint NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "expenses_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."kds_orders" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "table_or_type" text,
  "items" jsonb DEFAULT '[]'::jsonb,
  "status" text,
  "timestamp" bigint,
  "kot_number" text,
  "completed_at" bigint,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "kds_orders_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."licenses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "license_key" text NOT NULL,
  "plan_type" text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "expiry_days" numeric NOT NULL,
  "created_by" uuid,
  "claimed_by_user_id" uuid,
  "claimed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "restaurant_code" text,
  CONSTRAINT "licenses_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."menu_items" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "name" text,
  "price" numeric,
  "category" text,
  "is_active" boolean,
  "is_favorite" boolean DEFAULT false,
  "variants" jsonb DEFAULT '[]'::jsonb,
  "data" jsonb DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  "printer_target" text DEFAULT 'kitchen'::text,
  CONSTRAINT "menu_items_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."online_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" uuid NOT NULL,
  "customer_name" text NOT NULL,
  "customer_phone" text NOT NULL,
  "order_type" text NOT NULL,
  "delivery_address" text,
  "pickup_time" text,
  "payment_method" text NOT NULL,
  "payment_status" text DEFAULT 'pending'::text NOT NULL,
  "items" jsonb NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "est_prep_time" integer,
  "timestamp" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "client_ip" text,
  CONSTRAINT "online_orders_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."payment_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" text NOT NULL,
  "restaurant_code" text NOT NULL,
  "restaurant_name" text,
  "plan_id" text NOT NULL,
  "plan_name" text NOT NULL,
  "amount" numeric NOT NULL,
  "utr" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "license_key" text,
  "admin_notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone,
  "processed_by" text,
  CONSTRAINT "payment_requests_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."pos_customers" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "name" text NOT NULL,
  "phone" text NOT NULL,
  "email" text,
  "address" text,
  "birthday" text,
  "visit_count" integer DEFAULT 0,
  "total_spent" numeric DEFAULT 0.0,
  "last_visit" bigint,
  "created_at" bigint,
  "tags" text[] DEFAULT '{}'::text[],
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "pos_customers_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."presence_pings" (
  "app_user_id" uuid NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "presence_pings_pkey" PRIMARY KEY (app_user_id)
);

CREATE TABLE IF NOT EXISTS public."restaurant_profile" (
  "app_user_id" uuid NOT NULL,
  "id" text DEFAULT 'global'::text NOT NULL,
  "restaurant_name" text,
  "phone" text,
  "email" text,
  "address" text,
  "gst_number" text,
  "fssai_number" text,
  "restaurant_code" text,
  "upi_id" text,
  "upi_enabled" boolean DEFAULT false,
  "thank_you_message" text,
  "gst_percentage" numeric DEFAULT 0,
  "subscription_status" text DEFAULT 'trial'::text,
  "subscription_plan" text DEFAULT 'free-trial'::text,
  "subscription_expiry" bigint,
  "license_key" text,
  "activation_date" bigint,
  "referred_by_reward_granted" boolean DEFAULT false,
  "updated_at" timestamp with time zone DEFAULT now(),
  "referred_by" text,
  "referral_claimed" boolean DEFAULT false,
  "festival_discount_enabled" boolean DEFAULT false,
  "festival_discount_name" text DEFAULT 'Festival Offer'::text,
  "festival_discount_type" text DEFAULT 'percentage'::text,
  "festival_discount_value" numeric DEFAULT 10,
  "festival_discount_min_order" numeric DEFAULT 0,
  CONSTRAINT "restaurant_profile_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."restaurant_settings" (
  "app_user_id" uuid NOT NULL,
  "id" text DEFAULT 'global'::text NOT NULL,
  "bill_sequence" numeric DEFAULT 1 NOT NULL,
  "kot_sequence" numeric,
  "last_kot_date" text,
  "print_phone" boolean DEFAULT true,
  "print_email" boolean DEFAULT false,
  "print_address" boolean DEFAULT true,
  "print_fssai" boolean DEFAULT true,
  "print_gst" boolean DEFAULT true,
  "print_thank_you" boolean DEFAULT true,
  "print_qr_code" boolean DEFAULT false,
  "baud_rate" numeric DEFAULT 9600,
  "printer_width" numeric DEFAULT 32,
  "printer_mode" text DEFAULT 'single'::text,
  "updated_at" timestamp with time zone DEFAULT now(),
  "online_delivery_enabled" boolean DEFAULT true,
  "online_takeaway_enabled" boolean DEFAULT true,
  CONSTRAINT "restaurant_settings_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."self_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" uuid NOT NULL,
  "table_id" text NOT NULL,
  "customer_name" text,
  "customer_phone" text,
  "items" jsonb NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "timestamp" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "self_orders_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."settings" (
  "app_user_id" text NOT NULL,
  "id" text NOT NULL,
  "data" jsonb DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "settings_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."staff" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "name" text NOT NULL,
  "role" text DEFAULT 'waiter'::text NOT NULL,
  "phone" text,
  "salary" numeric DEFAULT 0,
  "salary_type" text DEFAULT 'monthly'::text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "joining_date" text,
  "timestamp" bigint,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "allowed_leaves" numeric DEFAULT 4,
  CONSTRAINT "staff_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."staff_advances" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "staff_id" text NOT NULL,
  "amount" numeric DEFAULT 0,
  "date" text NOT NULL,
  "type" text DEFAULT 'advance'::text NOT NULL,
  "payment_method" text DEFAULT 'cash'::text NOT NULL,
  "note" text,
  "timestamp" bigint,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "staff_advances_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."staff_attendance" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "staff_id" text NOT NULL,
  "date" text NOT NULL,
  "status" text DEFAULT 'present'::text NOT NULL,
  "check_in_time" text,
  "check_out_time" text,
  "note" text,
  "timestamp" bigint,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  CONSTRAINT "staff_attendance_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."stock_items" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "name" text,
  "quantity" numeric,
  "unit" text,
  "min_threshold" numeric,
  "last_updated" bigint,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "stock_items_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."stock_transactions" (
  "app_user_id" uuid NOT NULL,
  "id" text NOT NULL,
  "stock_item_id" text,
  "type" text,
  "quantity" numeric,
  "reason" text,
  "timestamp" bigint,
  "related_bill_id" text,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "stock_transactions_pkey" PRIMARY KEY (app_user_id, id)
);

CREATE TABLE IF NOT EXISTS public."subscription_plans" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "price" numeric NOT NULL,
  "duration_days" numeric NOT NULL,
  "features" jsonb DEFAULT '[]'::jsonb,
  "stripe_price_id" text,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."support_tickets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_user_id" uuid,
  "restaurant_code" text,
  "restaurant_name" text,
  "category" text,
  "subject" text NOT NULL,
  "description" text NOT NULL,
  "priority" text DEFAULT 'medium'::text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "replies" jsonb DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "support_tickets_pkey" PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public."user_rate_violations" (
  "user_id" uuid NOT NULL,
  "warning_count" integer DEFAULT 0 NOT NULL,
  "warning_date" date DEFAULT CURRENT_DATE NOT NULL,
  "blocked_until" timestamp with time zone,
  "blocked_at" timestamp with time zone,
  "blocked_reason" text,
  "unblocked_by" uuid,
  "unblocked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_rate_violations_pkey" PRIMARY KEY (user_id)
);

-- ─── 3. Unique & Check Constraints ──────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_tokens_fcm_token_key' AND conrelid = 'public."device_tokens"'::regclass) THEN
    ALTER TABLE public."device_tokens" ADD CONSTRAINT "device_tokens_fcm_token_key" UNIQUE (fcm_token);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_app_user_id_id_key' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_app_user_id_id_key" UNIQUE (app_user_id, id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_requests_utr_key' AND conrelid = 'public."payment_requests"'::regclass) THEN
    ALTER TABLE public."payment_requests" ADD CONSTRAINT "payment_requests_utr_key" UNIQUE (utr);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_requests_request_type_check' AND conrelid = 'public."account_requests"'::regclass) THEN
    ALTER TABLE public."account_requests" ADD CONSTRAINT "account_requests_request_type_check" CHECK ((request_type = ANY (ARRAY['delete'::text, 'reset'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_requests_status_check' AND conrelid = 'public."account_requests"'::regclass) THEN
    ALTER TABLE public."account_requests" ADD CONSTRAINT "account_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'executed'::text, 'cancelled'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_transactions_type_check' AND conrelid = 'public."customer_transactions"'::regclass) THEN
    ALTER TABLE public."customer_transactions" ADD CONSTRAINT "customer_transactions_type_check" CHECK ((type = ANY (ARRAY['credit'::text, 'payment'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_printer_target_check' AND conrelid = 'public."menu_items"'::regclass) THEN
    ALTER TABLE public."menu_items" ADD CONSTRAINT "menu_items_printer_target_check" CHECK ((printer_target = ANY (ARRAY['kitchen'::text, 'bar'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_order_type_check' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_order_type_check" CHECK ((order_type = ANY (ARRAY['delivery'::text, 'takeaway'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_payment_method_check' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_payment_method_check" CHECK ((payment_method = 'UPI'::text));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_payment_status_check' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_payment_status_check" CHECK ((payment_status = ANY (ARRAY['pending'::text, 'paid'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_status_check' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'preparing'::text, 'dispatched'::text, 'delivered'::text, 'rejected'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_requests_status_check' AND conrelid = 'public."payment_requests"'::regclass) THEN
    ALTER TABLE public."payment_requests" ADD CONSTRAINT "payment_requests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));
  END IF;
END $$;

-- ─── 4. Foreign Key Constraints ─────────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_active_orders_user' AND conrelid = 'public."active_orders"'::regclass) THEN
    ALTER TABLE public."active_orders" ADD CONSTRAINT "fk_active_orders_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_bills_user' AND conrelid = 'public."bills"'::regclass) THEN
    ALTER TABLE public."bills" ADD CONSTRAINT "fk_bills_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_categories_user' AND conrelid = 'public."categories"'::regclass) THEN
    ALTER TABLE public."categories" ADD CONSTRAINT "fk_categories_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'counter_cash_app_user_id_fkey' AND conrelid = 'public."counter_cash"'::regclass) THEN
    ALTER TABLE public."counter_cash" ADD CONSTRAINT "counter_cash_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_tokens_app_user_id_fkey' AND conrelid = 'public."device_tokens"'::regclass) THEN
    ALTER TABLE public."device_tokens" ADD CONSTRAINT "device_tokens_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_kds_orders_user' AND conrelid = 'public."kds_orders"'::regclass) THEN
    ALTER TABLE public."kds_orders" ADD CONSTRAINT "fk_kds_orders_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_licenses_claimed_by' AND conrelid = 'public."licenses"'::regclass) THEN
    ALTER TABLE public."licenses" ADD CONSTRAINT "fk_licenses_claimed_by" FOREIGN KEY (claimed_by_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_licenses_created_by' AND conrelid = 'public."licenses"'::regclass) THEN
    ALTER TABLE public."licenses" ADD CONSTRAINT "fk_licenses_created_by" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_menu_items_user' AND conrelid = 'public."menu_items"'::regclass) THEN
    ALTER TABLE public."menu_items" ADD CONSTRAINT "fk_menu_items_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'online_orders_app_user_id_fkey' AND conrelid = 'public."online_orders"'::regclass) THEN
    ALTER TABLE public."online_orders" ADD CONSTRAINT "online_orders_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_customers_app_user_id_fkey' AND conrelid = 'public."pos_customers"'::regclass) THEN
    ALTER TABLE public."pos_customers" ADD CONSTRAINT "pos_customers_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'presence_pings_app_user_id_fkey' AND conrelid = 'public."presence_pings"'::regclass) THEN
    ALTER TABLE public."presence_pings" ADD CONSTRAINT "presence_pings_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_restaurant_profile_user' AND conrelid = 'public."restaurant_profile"'::regclass) THEN
    ALTER TABLE public."restaurant_profile" ADD CONSTRAINT "fk_restaurant_profile_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_restaurant_settings_user' AND conrelid = 'public."restaurant_settings"'::regclass) THEN
    ALTER TABLE public."restaurant_settings" ADD CONSTRAINT "fk_restaurant_settings_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_app_user_id_fkey' AND conrelid = 'public."staff"'::regclass) THEN
    ALTER TABLE public."staff" ADD CONSTRAINT "staff_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_app_user_id_fkey' AND conrelid = 'public."staff_advances"'::regclass) THEN
    ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_app_user_id_fkey' AND conrelid = 'public."staff_attendance"'::regclass) THEN
    ALTER TABLE public."staff_attendance" ADD CONSTRAINT "staff_attendance_app_user_id_fkey" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stock_items_user' AND conrelid = 'public."stock_items"'::regclass) THEN
    ALTER TABLE public."stock_items" ADD CONSTRAINT "fk_stock_items_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stock_transactions_stock_item' AND conrelid = 'public."stock_transactions"'::regclass) THEN
    ALTER TABLE public."stock_transactions" ADD CONSTRAINT "fk_stock_transactions_stock_item" FOREIGN KEY (app_user_id, stock_item_id) REFERENCES stock_items(app_user_id, id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stock_transactions_user' AND conrelid = 'public."stock_transactions"'::regclass) THEN
    ALTER TABLE public."stock_transactions" ADD CONSTRAINT "fk_stock_transactions_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_support_tickets_user' AND conrelid = 'public."support_tickets"'::regclass) THEN
    ALTER TABLE public."support_tickets" ADD CONSTRAINT "fk_support_tickets_user" FOREIGN KEY (app_user_id) REFERENCES auth.users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_rate_violations_unblocked_by_fkey' AND conrelid = 'public."user_rate_violations"'::regclass) THEN
    ALTER TABLE public."user_rate_violations" ADD CONSTRAINT "user_rate_violations_unblocked_by_fkey" FOREIGN KEY (unblocked_by) REFERENCES auth.users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_rate_violations_user_id_fkey' AND conrelid = 'public."user_rate_violations"'::regclass) THEN
    ALTER TABLE public."user_rate_violations" ADD CONSTRAINT "user_rate_violations_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

-- ─── 5. Indexes ─────────────────────────────────────────────────────────────

-- ─── 6. Functions ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.activate_license(p_license_key text, p_restaurant_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."activate_license"(p_license_key text, p_restaurant_code text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."activate_license"(p_license_key text, p_restaurant_code text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.adjust_stock_quantity(p_stock_id text, p_delta numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."adjust_stock_quantity"(p_stock_id text, p_delta numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."adjust_stock_quantity"(p_stock_id text, p_delta numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_process_account_request(p_request_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."admin_process_account_request"(p_request_id uuid, p_action text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."admin_process_account_request"(p_request_id uuid, p_action text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_process_payment_request(p_request_id uuid, p_action text, p_license_key text, p_duration_days integer, p_admin_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request        public.payment_requests%ROWTYPE;
  v_now_ms         BIGINT;
  v_target_expiry  BIGINT;
  v_current_status TEXT;
  v_current_expiry BIGINT;
BEGIN
  IF COALESCE(auth.jwt() ->> 'email', '') <> 'gudduk483@gmail.com'
     AND COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'superadmin' THEN
    RAISE EXCEPTION 'Access Denied: Only superadmin can call this function.';
  END IF;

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
           license_key         = CASE
             WHEN subscription_plan = 'lifetime' AND v_request.plan_id <> 'lifetime' AND COALESCE(license_key, '') <> '' THEN license_key
             ELSE p_license_key
           END,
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
$function$;
REVOKE ALL ON FUNCTION public."admin_process_payment_request"(p_request_id uuid, p_action text, p_license_key text, p_duration_days integer, p_admin_notes text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."admin_process_payment_request"(p_request_id uuid, p_action text, p_license_key text, p_duration_days integer, p_admin_notes text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_unblock_user(p_target_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."admin_unblock_user"(p_target_user_id uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."admin_unblock_user"(p_target_user_id uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.assign_bill_number_if_null()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.bill_number IS NULL THEN
    NEW.bill_number := COALESCE(
      (SELECT MAX(bill_number) FROM public.bills WHERE app_user_id = NEW.app_user_id),
      0
    ) + 1;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."assign_bill_number_if_null"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."assign_bill_number_if_null"() TO service_role;

CREATE OR REPLACE FUNCTION public.assign_official_bill_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_next_number numeric;
BEGIN
  -- Only generate and increment if bill_number is NOT provided by the client
  IF NEW.bill_number IS NULL OR NEW.bill_number = 0 THEN
    
    -- Fetch the current sequence from restaurant_settings and lock the row
    SELECT bill_sequence INTO v_next_number
    FROM public.restaurant_settings
    WHERE app_user_id = NEW.app_user_id
    FOR UPDATE;

    -- Fallback if sequence is not found in restaurant_settings
    IF v_next_number IS NULL THEN
      v_next_number := COALESCE(
        (SELECT MAX(bill_number) FROM public.bills WHERE app_user_id = NEW.app_user_id),
        0
      ) + 1;
    ELSE
      -- Increment the sequence on the server
      UPDATE public.restaurant_settings
      SET bill_sequence = v_next_number + 1,
          updated_at = NOW()
      WHERE app_user_id = NEW.app_user_id;
    END IF;

    -- Overwrite NEW.bill_number with the generated number
    NEW.bill_number := v_next_number;
    
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."assign_official_bill_number"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."assign_official_bill_number"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_and_rotate_kds_orders()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  today_count INTEGER;
  day_start   TIMESTAMPTZ;
  oldest_id   TEXT;
BEGIN
  day_start := DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  SELECT COUNT(*) INTO today_count FROM public.kds_orders
   WHERE app_user_id = NEW.app_user_id AND updated_at >= day_start;
  IF today_count >= 500 THEN
    SELECT id INTO oldest_id FROM public.kds_orders
     WHERE app_user_id = NEW.app_user_id AND updated_at >= day_start
       AND status IN ('completed', 'delivered', 'cancelled')
     ORDER BY updated_at ASC LIMIT 1;
    IF oldest_id IS NOT NULL THEN
      DELETE FROM public.kds_orders WHERE app_user_id = NEW.app_user_id AND id = oldest_id;
    ELSE
      RAISE EXCEPTION 'KDS limit: Aaj ke 500 active orders ho gaye. Kuch orders complete mark karein.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_and_rotate_kds_orders"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_and_rotate_kds_orders"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_bill_item_quantity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  item       JSONB;
  item_qty   NUMERIC;
  item_name  TEXT;
BEGIN
  IF NEW.items IS NULL OR jsonb_typeof(NEW.items) != 'array' THEN
    RETURN NEW;
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(NEW.items)
  LOOP
    item_qty  := (item->>'quantity')::NUMERIC;
    item_name := COALESCE(item->>'name', item->'menuItem'->>'name');
    IF item_qty IS NOT NULL AND item_qty > 10000 THEN
      RAISE EXCEPTION
        '% ki quantity % limit se zyada',
        COALESCE(item_name, 'Unknown'), item_qty
        USING ERRCODE = 'P0001';
    END IF;
    IF item_qty IS NOT NULL AND item_qty < 0 THEN
      RAISE EXCEPTION
        'Invalid quantity: "%" item ki quantity negative nahi ho sakti.',
        COALESCE(item_name, 'Unknown')
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_bill_item_quantity"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_bill_item_quantity"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_bill_items_count()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  items_count INTEGER;
BEGIN
  IF NEW.items IS NOT NULL AND jsonb_typeof(NEW.items) = 'array' THEN
    items_count := jsonb_array_length(NEW.items);
    IF items_count > 100 THEN
      RAISE EXCEPTION
        'Bill mein maximum 100 alag items allowed hain. Is bill mein % items hain.', items_count
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_bill_items_count"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_bill_items_count"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_bills_rate_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  current_minute_count INTEGER;
  current_minute_start TIMESTAMPTZ;
BEGIN
  current_minute_start := DATE_TRUNC('minute', NOW());
  SELECT COUNT(*) INTO current_minute_count
    FROM public.bills
   WHERE app_user_id = NEW.app_user_id
     AND updated_at >= current_minute_start;
  IF current_minute_count >= 20 THEN
    RAISE EXCEPTION
      'RATE_LIMIT_EXCEEDED|Agli minute % se try karein.',
      TO_CHAR(current_minute_start + INTERVAL '1 minute', 'HH24:MI')
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_bills_rate_limit"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_bills_rate_limit"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_menu_items_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  total_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO total_count FROM public.menu_items WHERE app_user_id = NEW.app_user_id;
  IF total_count >= 500 THEN
    RAISE EXCEPTION
      'Menu limit: Maximum 500 menu items allowed. Kuch purane items delete karein pehle.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_menu_items_limit"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_menu_items_limit"() TO service_role;

CREATE OR REPLACE FUNCTION public.check_referral_code(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claimant_uid UUID;
  v_claimant_code TEXT;
  v_claimant_claimed BOOLEAN;
  v_referrer_uid UUID;
BEGIN
  -- Get active user ID
  v_claimant_uid := auth.uid();
  IF v_claimant_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Unauthorized: User not authenticated');
  END IF;

  -- Get claimant details
  SELECT restaurant_code, referral_claimed
  INTO v_claimant_code, v_claimant_claimed
  FROM public.restaurant_profile
  WHERE app_user_id = v_claimant_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Restaurant profile not found');
  END IF;

  -- Check if already claimed
  IF COALESCE(v_claimant_claimed, false) = true THEN
    RETURN jsonb_build_object('success', false, 'message', 'You have already registered a referral code!');
  END IF;

  -- Check if self referral
  IF UPPER(p_code) = UPPER(v_claimant_code) THEN
    RETURN jsonb_build_object('success', false, 'message', 'You cannot refer your own restaurant!');
  END IF;

  -- Find referrer
  SELECT app_user_id
  INTO v_referrer_uid
  FROM public.restaurant_profile
  WHERE UPPER(restaurant_code) = UPPER(p_code);

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Invalid Referral Code! Please verify the code.');
  END IF;

  -- Register referral (mark referral_claimed as true, referred_by as p_code)
  UPDATE public.restaurant_profile
  SET 
    referral_claimed = true,
    referred_by = UPPER(p_code),
    updated_at = NOW()
  WHERE app_user_id = v_claimant_uid;

  RETURN jsonb_build_object(
    'success', true, 
    'message', '🎉 Referral code registered! You and your referrer will get 30 Days Premium extra when you activate a 12-Month or Lifetime plan.',
    'referred_by', UPPER(p_code)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."check_referral_code"(p_code text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_referral_code"(p_code text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.check_user_not_blocked()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_blocked_until timestamptz;
BEGIN
  SELECT blocked_until INTO v_blocked_until
    FROM public.user_rate_violations
   WHERE user_id = NEW.app_user_id;
  IF v_blocked_until IS NOT NULL AND v_blocked_until > NOW() THEN
    -- Encode epoch timestamp in message so frontend can parse countdown
    RAISE EXCEPTION 'ACCOUNT_BLOCKED|%',
      EXTRACT(EPOCH FROM v_blocked_until)::bigint
      USING ERRCODE = 'P0002';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_user_not_blocked"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."check_user_not_blocked"() TO service_role;

CREATE OR REPLACE FUNCTION public.claim_referral(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claimant_uid UUID;
  v_claimant_code TEXT;
  v_claimant_expiry BIGINT;
  v_claimant_status TEXT;
  v_claimant_claimed BOOLEAN;
  v_referrer_uid UUID;
  v_referrer_expiry BIGINT;
  v_referrer_status TEXT;
  v_now_ms BIGINT;
  v_reward_ms BIGINT := 30::BIGINT * 24 * 60 * 60 * 1000; -- 30 Days in milliseconds
BEGIN
  -- Get active user ID from authentication session
  v_claimant_uid := auth.uid();
  IF v_claimant_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Unauthorized: User not authenticated');
  END IF;

  -- Get claimant profile details
  SELECT restaurant_code, subscription_expiry, subscription_status, referral_claimed
  INTO v_claimant_code, v_claimant_expiry, v_claimant_status, v_claimant_claimed
  FROM public.restaurant_profile
  WHERE app_user_id = v_claimant_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Restaurant profile not found');
  END IF;

  -- Check if already claimed
  IF COALESCE(v_claimant_claimed, false) = true THEN
    RETURN jsonb_build_object('success', false, 'message', 'You have already claimed a referral code!');
  END IF;

  -- Check if referring self
  IF UPPER(p_code) = UPPER(v_claimant_code) THEN
    RETURN jsonb_build_object('success', false, 'message', 'You cannot refer your own restaurant!');
  END IF;

  -- Find referrer profile details
  SELECT app_user_id, subscription_expiry, subscription_status
  INTO v_referrer_uid, v_referrer_expiry, v_referrer_status
  FROM public.restaurant_profile
  WHERE UPPER(restaurant_code) = UPPER(p_code);

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Invalid Referral Code! Please verify the code.');
  END IF;

  v_now_ms := extract(epoch from now())::BIGINT * 1000;

  -- 1. Update Claimant profile: Add 30 days premium, mark as claimed
  UPDATE public.restaurant_profile
  SET 
    subscription_status = 'premium',
    subscription_expiry = CASE 
      WHEN subscription_expiry IS NULL OR subscription_expiry < v_now_ms THEN v_now_ms + v_reward_ms
      ELSE subscription_expiry + v_reward_ms
    END,
    referral_claimed = true,
    referred_by = UPPER(p_code),
    updated_at = NOW()
  WHERE app_user_id = v_claimant_uid;

  -- 2. Update Referrer profile: Add 30 days premium
  UPDATE public.restaurant_profile
  SET 
    subscription_status = 'premium',
    subscription_expiry = CASE 
      WHEN subscription_expiry IS NULL OR subscription_expiry < v_now_ms THEN v_now_ms + v_reward_ms
      ELSE subscription_expiry + v_reward_ms
    END,
    updated_at = NOW()
  WHERE app_user_id = v_referrer_uid;

  RETURN jsonb_build_object(
    'success', true, 
    'message', '🎉 Referral code applied successfully! 30 Days Premium added to both accounts.',
    'referred_by', UPPER(p_code)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."claim_referral"(p_code text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."claim_referral"(p_code text) TO service_role;

CREATE OR REPLACE FUNCTION public.create_public_online_order(p_restaurant_code text, p_customer_name text, p_customer_phone text, p_order_type text, p_delivery_address text, p_pickup_time text, p_items jsonb, p_client_ip text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."create_public_online_order"(p_restaurant_code text, p_customer_name text, p_customer_phone text, p_order_type text, p_delivery_address text, p_pickup_time text, p_items jsonb, p_client_ip text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."create_public_online_order"(p_restaurant_code text, p_customer_name text, p_customer_phone text, p_order_type text, p_delivery_address text, p_pickup_time text, p_items jsonb, p_client_ip text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_public_self_order(p_restaurant_code text, p_table_id text, p_pin text, p_customer_name text, p_customer_phone text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."create_public_self_order"(p_restaurant_code text, p_table_id text, p_pin text, p_customer_name text, p_customer_phone text, p_items jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."create_public_self_order"(p_restaurant_code text, p_table_id text, p_pin text, p_customer_name text, p_customer_phone text, p_items jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_next_bill_number(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."get_next_bill_number"(p_user_id uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."get_next_bill_number"(p_user_id uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_next_kot_number(p_user_id uuid, p_date text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."get_next_kot_number"(p_user_id uuid, p_date text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."get_next_kot_number"(p_user_id uuid, p_date text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_order_status(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."get_public_order_status"(p_order_id uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."get_public_order_status"(p_order_id uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_restaurant_info(p_restaurant_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."get_public_restaurant_info"(p_restaurant_code text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."get_public_restaurant_info"(p_restaurant_code text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_reports_stats(start_ts bigint, end_ts bigint, uid text)
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
    result json;
BEGIN
    WITH filtered_bills AS (
        SELECT *
        FROM bills
        WHERE app_user_id = uid::uuid
          AND timestamp >= start_ts
          AND timestamp <= end_ts
    ),
    totals AS (
        SELECT 
            COALESCE(SUM(total), 0) AS "totalSales",
            COUNT(*) AS "totalOrders",
            COALESCE(SUM(tax), 0) AS "totalTax",
            COALESCE(SUM(subtotal), 0) AS "subTotal",
            COALESCE(SUM(discount), 0) AS "totalDiscount"
        FROM filtered_bills
    ),
    payment_stats AS (
        SELECT 
            payment_method,
            SUM(total) AS amount
        FROM filtered_bills
        GROUP BY payment_method
    ),
    payment_json AS (
        SELECT json_object_agg(payment_method, amount) AS p_stats
        FROM payment_stats
    ),
    hourly_groups AS (
        SELECT 
            LPAD(EXTRACT(HOUR FROM to_timestamp(timestamp / 1000.0) AT TIME ZONE 'Asia/Kolkata')::text, 2, '0') || ':00 - ' ||
            LPAD((EXTRACT(HOUR FROM to_timestamp(timestamp / 1000.0) AT TIME ZONE 'Asia/Kolkata') + 1)::text, 2, '0') || ':00' AS hour_block,
            SUM(total) AS sales,
            COUNT(*) AS orders
        FROM filtered_bills
        GROUP BY 1
    ),
    hourly_json AS (
        SELECT json_object_agg(hour_block, json_build_object('sales', sales, 'orders', orders)) AS h_stats
        FROM hourly_groups
    ),
    daily_groups AS (
        SELECT 
            TO_CHAR(to_timestamp(timestamp / 1000.0) AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS day_block,
            SUM(total) AS sales,
            SUM(tax) AS tax,
            SUM(subtotal) AS subtotal,
            SUM(discount) AS discount,
            COUNT(*) AS orders
        FROM filtered_bills
        GROUP BY 1
    ),
    daily_json AS (
        SELECT json_object_agg(day_block, json_build_object('sales', sales, 'orders', orders, 'tax', tax, 'subtotal', subtotal, 'discount', discount)) AS d_stats
        FROM daily_groups
    ),
    item_unnest AS (
        SELECT 
            jsonb_array_elements(
                CASE 
                    WHEN jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0 THEN items
                    WHEN jsonb_typeof(data->'items') = 'array' AND jsonb_array_length(data->'items') > 0 THEN data->'items'
                    ELSE '[]'::jsonb
                END
            ) AS item
        FROM filtered_bills
    ),
    item_stats_grouped AS (
        SELECT 
            COALESCE(item->'menuItem'->>'name', item->>'name', 'Unknown Item') AS item_name,
            MAX(COALESCE(item->'menuItem'->>'category', item->>'category', 'Unknown')) AS category,
            SUM(COALESCE((item->>'quantity')::numeric, 0)) AS qty,
            SUM(
                COALESCE((item->'menuItem'->>'price')::numeric, (item->>'price')::numeric, 0) * 
                COALESCE((item->>'quantity')::numeric, 0)
            ) AS revenue
        FROM item_unnest
        GROUP BY 1
    ),
    item_json AS (
        SELECT json_object_agg(
            item_name, 
            json_build_object('qty', qty, 'revenue', revenue, 'category', category)
        ) AS i_stats
        FROM item_stats_grouped
    )
    SELECT json_build_object(
        'totalSales', COALESCE((SELECT "totalSales" FROM totals), 0),
        'totalOrders', COALESCE((SELECT "totalOrders" FROM totals), 0),
        'totalTax', COALESCE((SELECT "totalTax" FROM totals), 0),
        'subTotal', COALESCE((SELECT "subTotal" FROM totals), 0),
        'totalDiscount', COALESCE((SELECT "totalDiscount" FROM totals), 0),
        'paymentStats', COALESCE((SELECT p_stats FROM payment_json), '{}'::json),
        'hourlyStats', COALESCE((SELECT h_stats FROM hourly_json), '{}'::json),
        'dailyStats', COALESCE((SELECT d_stats FROM daily_json), '{}'::json),
        'itemStats', COALESCE((SELECT i_stats FROM item_json), '{}'::json)
    ) INTO result;
    RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION public."get_reports_stats"(start_ts bigint, end_ts bigint, uid text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."get_reports_stats"(start_ts bigint, end_ts bigint, uid text) TO service_role;

CREATE OR REPLACE FUNCTION public.grant_referrer_reward(p_referrer_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."grant_referrer_reward"(p_referrer_code text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."grant_referrer_reward"(p_referrer_code text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Insert default restaurant profile using metadata from sign up
  INSERT INTO public.restaurant_profile (
    app_user_id, 
    id, 
    restaurant_name, 
    phone, 
    subscription_status, 
    subscription_plan, 
    subscription_expiry, 
    activation_date
  )
  VALUES (
    new.id, 
    'global', 
    COALESCE(new.raw_user_meta_data->>'restaurant_name', 'My Restaurant'), 
    COALESCE(new.raw_user_meta_data->>'phone', ''),
    'trial',
    'free-trial',
    (EXTRACT(EPOCH FROM now()) * 1000) + (3 * 24 * 60 * 60 * 1000), -- 3 days trial
    (EXTRACT(EPOCH FROM now()) * 1000)
  )
  ON CONFLICT (app_user_id, id) DO NOTHING;
  
  -- Insert default restaurant settings
  INSERT INTO public.restaurant_settings (
    app_user_id, 
    id,
    bill_sequence,
    print_phone,
    print_address,
    print_fssai,
    print_gst,
    print_thank_you,
    print_qr_code,
    baud_rate,
    printer_width,
    printer_mode
  )
  VALUES (
    new.id, 
    'global',
    1,
    true,
    true,
    true,
    true,
    true,
    false,
    9600,
    32,
    'single'
  )
  ON CONFLICT (app_user_id, id) DO NOTHING;
  
  RETURN new;
END;
$function$;
REVOKE ALL ON FUNCTION public."handle_new_user"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO service_role;

CREATE OR REPLACE FUNCTION public.perform_account_delete(p_user_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."perform_account_delete"(p_user_id text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."perform_account_delete"(p_user_id text) TO service_role;

CREATE OR REPLACE FUNCTION public.perform_account_reset(p_user_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."perform_account_reset"(p_user_id text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."perform_account_reset"(p_user_id text) TO service_role;

CREATE OR REPLACE FUNCTION public.process_expired_account_requests()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;
REVOKE ALL ON FUNCTION public."process_expired_account_requests"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."process_expired_account_requests"() TO service_role;

CREATE OR REPLACE FUNCTION public.record_rate_violation()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id        uuid := auth.uid();
  v_warning_count  integer;
  v_blocked_until  timestamptz;
  today_date       date := CURRENT_DATE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: User authentication required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.user_rate_violations
    (user_id, warning_count, warning_date, updated_at)
  VALUES
    (v_user_id, 1, today_date, NOW())
  ON CONFLICT (user_id) DO UPDATE
    SET
      warning_count = CASE
        WHEN user_rate_violations.warning_date = today_date
          THEN user_rate_violations.warning_count + 1
        ELSE 1
      END,
      warning_date  = today_date,
      blocked_until = CASE
        WHEN user_rate_violations.warning_date = today_date
         AND user_rate_violations.warning_count + 1 >= 5
          THEN NOW() + INTERVAL '2 hours'
        WHEN user_rate_violations.warning_date != today_date
          THEN NULL
        ELSE user_rate_violations.blocked_until
      END,
      blocked_at    = CASE
        WHEN user_rate_violations.warning_date = today_date
         AND user_rate_violations.warning_count + 1 >= 5
          THEN NOW()
        ELSE user_rate_violations.blocked_at
      END,
      blocked_reason = CASE
        WHEN user_rate_violations.warning_date = today_date
         AND user_rate_violations.warning_count + 1 >= 5
          THEN 'Rate limit 5 baar exceed ki aaj'
        ELSE user_rate_violations.blocked_reason
      END,
      unblocked_by  = NULL,
      unblocked_at  = NULL,
      updated_at    = NOW()
  RETURNING warning_count, blocked_until
    INTO v_warning_count, v_blocked_until;
  RETURN jsonb_build_object(
    'warning_count',      v_warning_count,
    'blocked_until_epoch', COALESCE(EXTRACT(EPOCH FROM v_blocked_until)::bigint, 0),
    'is_blocked',         (v_blocked_until IS NOT NULL AND v_blocked_until > NOW())
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."record_rate_violation"() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."record_rate_violation"() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verify_table_pin(p_restaurant_code text, p_table_id text, p_pin text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_profile_uid UUID;
    v_match BOOLEAN;
BEGIN
    -- 1. Find profile user id by restaurant code
    SELECT app_user_id INTO v_profile_uid 
    FROM public.restaurant_profile 
    WHERE restaurant_code = p_restaurant_code 
    LIMIT 1;

    IF v_profile_uid IS NULL THEN
        RETURN FALSE;
    END IF;

    -- 2. Verify PIN using robust text comparison
    SELECT (table_pin = p_pin) INTO v_match 
    FROM public.active_orders 
    WHERE app_user_id = v_profile_uid 
      AND id::text = p_table_id::text;

    RETURN COALESCE(v_match, FALSE);
END;
$function$;
REVOKE ALL ON FUNCTION public."verify_table_pin"(p_restaurant_code text, p_table_id text, p_pin text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public."verify_table_pin"(p_restaurant_code text, p_table_id text, p_pin text) TO anon, authenticated, service_role;

-- ─── 7. Triggers ────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS "on_auth_user_created" ON "auth"."users";
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();
DROP TRIGGER IF EXISTS "trg_assign_official_bill_number" ON "public"."bills";
CREATE TRIGGER trg_assign_official_bill_number BEFORE INSERT ON public.bills FOR EACH ROW EXECUTE FUNCTION assign_official_bill_number();
DROP TRIGGER IF EXISTS "trg_bill_item_quantity" ON "public"."bills";
CREATE TRIGGER trg_bill_item_quantity BEFORE INSERT OR UPDATE ON public.bills FOR EACH ROW EXECUTE FUNCTION check_bill_item_quantity();
DROP TRIGGER IF EXISTS "trg_bill_items_count" ON "public"."bills";
CREATE TRIGGER trg_bill_items_count BEFORE INSERT OR UPDATE ON public.bills FOR EACH ROW EXECUTE FUNCTION check_bill_items_count();
DROP TRIGGER IF EXISTS "trg_bills_rate_limit" ON "public"."bills";
CREATE TRIGGER trg_bills_rate_limit BEFORE INSERT ON public.bills FOR EACH ROW EXECUTE FUNCTION check_bills_rate_limit();
DROP TRIGGER IF EXISTS "trg_check_user_not_blocked" ON "public"."bills";
CREATE TRIGGER trg_check_user_not_blocked BEFORE INSERT ON public.bills FOR EACH ROW EXECUTE FUNCTION check_user_not_blocked();
DROP TRIGGER IF EXISTS "trg_kds_orders_rotate" ON "public"."kds_orders";
CREATE TRIGGER trg_kds_orders_rotate BEFORE INSERT ON public.kds_orders FOR EACH ROW EXECUTE FUNCTION check_and_rotate_kds_orders();
DROP TRIGGER IF EXISTS "trg_menu_items_limit" ON "public"."menu_items";
CREATE TRIGGER trg_menu_items_limit BEFORE INSERT ON public.menu_items FOR EACH ROW EXECUTE FUNCTION check_menu_items_limit();

-- ─── 8. Row Level Security & Policies ───────────────────────────────────────
ALTER TABLE public."account_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."active_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."bills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."counter_cash" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."device_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."kds_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."licenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."menu_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."online_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."payment_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pos_customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."presence_pings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."restaurant_profile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."restaurant_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."self_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_advances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_attendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."stock_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."stock_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."subscription_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user_rate_violations" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "superadmin_manage_all_account_requests" ON public."account_requests";
CREATE POLICY "superadmin_manage_all_account_requests" ON public."account_requests" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "users_can_cancel_own_account_requests" ON public."account_requests";
CREATE POLICY "users_can_cancel_own_account_requests" ON public."account_requests" AS PERMISSIVE FOR UPDATE TO authenticated USING (((app_user_id = (auth.uid())::text) AND (status = 'pending'::text))) WITH CHECK (((app_user_id = (auth.uid())::text) AND (status = 'cancelled'::text)));
DROP POLICY IF EXISTS "users_can_create_account_requests" ON public."account_requests";
CREATE POLICY "users_can_create_account_requests" ON public."account_requests" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((app_user_id = (auth.uid())::text) AND (status = 'pending'::text) AND (processed_at IS NULL) AND (processed_by IS NULL)));
DROP POLICY IF EXISTS "users_can_read_own_account_requests" ON public."account_requests";
CREATE POLICY "users_can_read_own_account_requests" ON public."account_requests" AS PERMISSIVE FOR SELECT TO authenticated USING ((app_user_id = (auth.uid())::text));
DROP POLICY IF EXISTS "Super Admin Access" ON public."active_orders";
CREATE POLICY "Super Admin Access" ON public."active_orders" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User active_orders access" ON public."active_orders";
CREATE POLICY "User active_orders access" ON public."active_orders" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Enforce Premium for Billing" ON public."bills";
CREATE POLICY "Enforce Premium for Billing" ON public."bills" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM restaurant_profile
  WHERE ((restaurant_profile.app_user_id = auth.uid()) AND (restaurant_profile.subscription_expiry > ((EXTRACT(epoch FROM now()))::bigint * 1000))))));
DROP POLICY IF EXISTS "Super Admin Access" ON public."bills";
CREATE POLICY "Super Admin Access" ON public."bills" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User bills access" ON public."bills";
CREATE POLICY "User bills access" ON public."bills" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Allow public select on categories" ON public."categories";
CREATE POLICY "Allow public select on categories" ON public."categories" AS PERMISSIVE FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Super Admin Access" ON public."categories";
CREATE POLICY "Super Admin Access" ON public."categories" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User categories access" ON public."categories";
CREATE POLICY "User categories access" ON public."categories" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users can manage their own counter_cash" ON public."counter_cash";
CREATE POLICY "Users can manage their own counter_cash" ON public."counter_cash" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users manage own customer_transactions" ON public."customer_transactions";
CREATE POLICY "Users manage own customer_transactions" ON public."customer_transactions" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users manage own customers" ON public."customers";
CREATE POLICY "Users manage own customers" ON public."customers" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users can manage their own device tokens" ON public."device_tokens";
CREATE POLICY "Users can manage their own device tokens" ON public."device_tokens" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users manage own expenses" ON public."expenses";
CREATE POLICY "Users manage own expenses" ON public."expenses" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."kds_orders";
CREATE POLICY "Super Admin Access" ON public."kds_orders" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User kds_orders access" ON public."kds_orders";
CREATE POLICY "User kds_orders access" ON public."kds_orders" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."licenses";
CREATE POLICY "Super Admin Access" ON public."licenses" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "Super Admin manage licenses" ON public."licenses";
CREATE POLICY "Super Admin manage licenses" ON public."licenses" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "Users can read own claimed licenses" ON public."licenses";
CREATE POLICY "Users can read own claimed licenses" ON public."licenses" AS PERMISSIVE FOR SELECT TO authenticated USING ((claimed_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "licenses_admin_all" ON public."licenses";
CREATE POLICY "licenses_admin_all" ON public."licenses" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "Allow public select on menu_items" ON public."menu_items";
CREATE POLICY "Allow public select on menu_items" ON public."menu_items" AS PERMISSIVE FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Super Admin Access" ON public."menu_items";
CREATE POLICY "Super Admin Access" ON public."menu_items" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User menu_items access" ON public."menu_items";
CREATE POLICY "User menu_items access" ON public."menu_items" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Allow owner full access on online_orders" ON public."online_orders";
CREATE POLICY "Allow owner full access on online_orders" ON public."online_orders" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "superadmin_manage_all_payment_requests" ON public."payment_requests";
CREATE POLICY "superadmin_manage_all_payment_requests" ON public."payment_requests" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "users_can_create_payment_requests" ON public."payment_requests";
CREATE POLICY "users_can_create_payment_requests" ON public."payment_requests" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((app_user_id = (auth.uid())::text) AND (status = 'pending'::text) AND (license_key IS NULL) AND (processed_at IS NULL) AND (processed_by IS NULL) AND (admin_notes IS NULL) AND (amount > (0)::numeric) AND (utr ~ '^[0-9]{12}$'::text)));
DROP POLICY IF EXISTS "users_can_delete_own_payment_requests" ON public."payment_requests";
CREATE POLICY "users_can_delete_own_payment_requests" ON public."payment_requests" AS PERMISSIVE FOR DELETE TO authenticated USING (((app_user_id = (auth.uid())::text) AND (status = ANY (ARRAY['pending'::text, 'rejected'::text]))));
DROP POLICY IF EXISTS "users_can_read_own_payment_requests" ON public."payment_requests";
CREATE POLICY "users_can_read_own_payment_requests" ON public."payment_requests" AS PERMISSIVE FOR SELECT TO authenticated USING ((app_user_id = (auth.uid())::text));
DROP POLICY IF EXISTS "Users can manage their own POS customers" ON public."pos_customers";
CREATE POLICY "Users can manage their own POS customers" ON public."pos_customers" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users manage own presence" ON public."presence_pings";
CREATE POLICY "Users manage own presence" ON public."presence_pings" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "presence_admin_select" ON public."presence_pings";
CREATE POLICY "presence_admin_select" ON public."presence_pings" AS PERMISSIVE FOR SELECT TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "presence_self_all" ON public."presence_pings";
CREATE POLICY "presence_self_all" ON public."presence_pings" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."restaurant_profile";
CREATE POLICY "Super Admin Access" ON public."restaurant_profile" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User restaurant_profile access" ON public."restaurant_profile";
CREATE POLICY "User restaurant_profile access" ON public."restaurant_profile" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "admin_restaurant_profile_all" ON public."restaurant_profile";
CREATE POLICY "admin_restaurant_profile_all" ON public."restaurant_profile" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "Super Admin Access" ON public."restaurant_settings";
CREATE POLICY "Super Admin Access" ON public."restaurant_settings" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User restaurant_settings access" ON public."restaurant_settings";
CREATE POLICY "User restaurant_settings access" ON public."restaurant_settings" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "admin_restaurant_settings_all" ON public."restaurant_settings";
CREATE POLICY "admin_restaurant_settings_all" ON public."restaurant_settings" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "Allow tenant read" ON public."self_orders";
CREATE POLICY "Allow tenant read" ON public."self_orders" AS PERMISSIVE FOR SELECT TO authenticated USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Allow tenant update" ON public."self_orders";
CREATE POLICY "Allow tenant update" ON public."self_orders" AS PERMISSIVE FOR UPDATE TO authenticated USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Settings Access" ON public."settings";
CREATE POLICY "Super Admin Settings Access" ON public."settings" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "public_read_global_settings" ON public."settings";
CREATE POLICY "public_read_global_settings" ON public."settings" AS PERMISSIVE FOR SELECT TO public USING ((app_user_id = 'global'::text));
DROP POLICY IF EXISTS "users_manage_own_settings" ON public."settings";
CREATE POLICY "users_manage_own_settings" ON public."settings" AS PERMISSIVE FOR ALL TO authenticated USING ((app_user_id = (auth.uid())::text)) WITH CHECK ((app_user_id = (auth.uid())::text));
DROP POLICY IF EXISTS "Users can manage their own staff" ON public."staff";
CREATE POLICY "Users can manage their own staff" ON public."staff" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users can manage their own staff advances" ON public."staff_advances";
CREATE POLICY "Users can manage their own staff advances" ON public."staff_advances" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users can manage their own staff attendance" ON public."staff_attendance";
CREATE POLICY "Users can manage their own staff attendance" ON public."staff_attendance" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."stock_items";
CREATE POLICY "Super Admin Access" ON public."stock_items" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User stock_items access" ON public."stock_items";
CREATE POLICY "User stock_items access" ON public."stock_items" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."stock_transactions";
CREATE POLICY "Super Admin Access" ON public."stock_transactions" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User stock_transactions access" ON public."stock_transactions";
CREATE POLICY "User stock_transactions access" ON public."stock_transactions" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Super Admin Access" ON public."subscription_plans";
CREATE POLICY "Super Admin Access" ON public."subscription_plans" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "subscription_plans_admin_all" ON public."subscription_plans";
CREATE POLICY "subscription_plans_admin_all" ON public."subscription_plans" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "subscription_plans_read" ON public."subscription_plans";
CREATE POLICY "subscription_plans_read" ON public."subscription_plans" AS PERMISSIVE FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Super Admin Access" ON public."support_tickets";
CREATE POLICY "Super Admin Access" ON public."support_tickets" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "User Support Tickets" ON public."support_tickets";
CREATE POLICY "User Support Tickets" ON public."support_tickets" AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "support_tickets_admin_all" ON public."support_tickets";
CREATE POLICY "support_tickets_admin_all" ON public."support_tickets" AS PERMISSIVE FOR ALL TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "support_tickets_user_all" ON public."support_tickets";
CREATE POLICY "support_tickets_user_all" ON public."support_tickets" AS PERMISSIVE FOR ALL TO authenticated USING ((auth.uid() = app_user_id)) WITH CHECK ((auth.uid() = app_user_id));
DROP POLICY IF EXISTS "Users view own violations" ON public."user_rate_violations";
CREATE POLICY "Users view own violations" ON public."user_rate_violations" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "urv_admin_all" ON public."user_rate_violations";
CREATE POLICY "urv_admin_all" ON public."user_rate_violations" AS PERMISSIVE FOR ALL TO public USING (((auth.jwt() ->> 'email'::text) = 'gudduk483@gmail.com'::text));
DROP POLICY IF EXISTS "urv_self_read" ON public."user_rate_violations";
CREATE POLICY "urv_self_read" ON public."user_rate_violations" AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = user_id));

-- ─── 9. Table Grants ────────────────────────────────────────────────────────
REVOKE ALL ON public."account_requests" FROM anon;
GRANT ALL ON public."account_requests" TO service_role;
REVOKE ALL ON public."active_orders" FROM anon;
GRANT ALL ON public."active_orders" TO service_role;
REVOKE ALL ON public."bills" FROM anon;
GRANT ALL ON public."bills" TO service_role;
REVOKE ALL ON public."categories" FROM anon;
GRANT ALL ON public."categories" TO service_role;
REVOKE ALL ON public."counter_cash" FROM anon;
GRANT ALL ON public."counter_cash" TO service_role;
REVOKE ALL ON public."customer_transactions" FROM anon;
GRANT ALL ON public."customer_transactions" TO service_role;
REVOKE ALL ON public."customers" FROM anon;
GRANT ALL ON public."customers" TO service_role;
REVOKE ALL ON public."device_tokens" FROM anon;
GRANT ALL ON public."device_tokens" TO service_role;
REVOKE ALL ON public."expenses" FROM anon;
GRANT ALL ON public."expenses" TO service_role;
REVOKE ALL ON public."kds_orders" FROM anon;
GRANT ALL ON public."kds_orders" TO service_role;
REVOKE ALL ON public."licenses" FROM anon;
GRANT ALL ON public."licenses" TO service_role;
REVOKE ALL ON public."menu_items" FROM anon;
GRANT ALL ON public."menu_items" TO service_role;
REVOKE ALL ON public."online_orders" FROM anon;
GRANT ALL ON public."online_orders" TO service_role;
REVOKE ALL ON public."payment_requests" FROM anon;
GRANT ALL ON public."payment_requests" TO service_role;
REVOKE ALL ON public."pos_customers" FROM anon;
GRANT ALL ON public."pos_customers" TO service_role;
REVOKE ALL ON public."presence_pings" FROM anon;
GRANT ALL ON public."presence_pings" TO service_role;
REVOKE ALL ON public."restaurant_profile" FROM anon;
GRANT ALL ON public."restaurant_profile" TO service_role;
REVOKE ALL ON public."restaurant_settings" FROM anon;
GRANT ALL ON public."restaurant_settings" TO service_role;
REVOKE ALL ON public."self_orders" FROM anon;
GRANT ALL ON public."self_orders" TO service_role;
REVOKE ALL ON public."settings" FROM anon;
GRANT ALL ON public."settings" TO service_role;
REVOKE ALL ON public."staff" FROM anon;
GRANT ALL ON public."staff" TO service_role;
REVOKE ALL ON public."staff_advances" FROM anon;
GRANT ALL ON public."staff_advances" TO service_role;
REVOKE ALL ON public."staff_attendance" FROM anon;
GRANT ALL ON public."staff_attendance" TO service_role;
REVOKE ALL ON public."stock_items" FROM anon;
GRANT ALL ON public."stock_items" TO service_role;
REVOKE ALL ON public."stock_transactions" FROM anon;
GRANT ALL ON public."stock_transactions" TO service_role;
REVOKE ALL ON public."subscription_plans" FROM anon;
GRANT ALL ON public."subscription_plans" TO service_role;
REVOKE ALL ON public."support_tickets" FROM anon;
GRANT ALL ON public."support_tickets" TO service_role;
REVOKE ALL ON public."user_rate_violations" FROM anon;
GRANT ALL ON public."user_rate_violations" TO service_role;
GRANT SELECT ON public."categories" TO anon;
GRANT SELECT ON public."menu_items" TO anon;
GRANT SELECT ON public."settings" TO anon;
GRANT SELECT ON public."subscription_plans" TO anon;
GRANT DELETE, INSERT, SELECT, UPDATE ON public."account_requests" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."active_orders" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."bills" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."categories" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."counter_cash" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."customer_transactions" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."customers" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."expenses" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."kds_orders" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."licenses" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."menu_items" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."online_orders" TO authenticated;
GRANT DELETE, INSERT, SELECT, UPDATE ON public."payment_requests" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."pos_customers" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."presence_pings" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."restaurant_profile" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."restaurant_settings" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."self_orders" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."settings" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."staff" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."staff_advances" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."staff_attendance" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."stock_items" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."stock_transactions" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."subscription_plans" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."support_tickets" TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public."user_rate_violations" TO authenticated;

-- ─── 10. Realtime Publication ───────────────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'account_requests') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."account_requests";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'active_orders') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."active_orders";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bills') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."bills";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'categories') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."categories";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'counter_cash') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."counter_cash";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'customer_transactions') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."customer_transactions";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'customers') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."customers";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'expenses') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."expenses";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'kds_orders') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."kds_orders";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'menu_items') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."menu_items";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'online_orders') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."online_orders";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'payment_requests') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."payment_requests";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pos_customers') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."pos_customers";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'presence_pings') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."presence_pings";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'restaurant_profile') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."restaurant_profile";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'restaurant_settings') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."restaurant_settings";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'self_orders') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."self_orders";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'settings') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."settings";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."staff";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff_advances') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."staff_advances";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff_attendance') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."staff_attendance";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'stock_items') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."stock_items";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'stock_transactions') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."stock_transactions";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'subscription_plans') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."subscription_plans";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'support_tickets') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."support_tickets";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_rate_violations') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public."user_rate_violations";
  END IF;
END $$;

-- ─── 11. Scheduled Cleanup Jobs (pg_cron) ──────────────────────────────────
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('cleanup-fake-online-orders') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-fake-online-orders');
    PERFORM cron.schedule('cleanup-fake-online-orders', '0 * * * *', $cron$
        DELETE FROM public.online_orders
        WHERE (status = 'pending' AND created_at < now() - INTERVAL '24 hours')
           OR (status IN ('rejected', 'cancelled') AND created_at < now() - INTERVAL '7 days');
      $cron$);
    PERFORM cron.unschedule('cleanup-old-kds-orders') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-old-kds-orders');
    PERFORM cron.schedule('cleanup-old-kds-orders', '0 0 * * *', $cron$
    DELETE FROM public.kds_orders
    WHERE timestamp < (extract(epoch from (now() - interval '30 days')) * 1000);
  $cron$);
    PERFORM cron.unschedule('process-account-requests') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-account-requests');
    PERFORM cron.schedule('process-account-requests', '*/15 * * * *', $cron$SELECT public.process_expired_account_requests()$cron$);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_cron setup: %', SQLERRM;
END $$;

-- ─── 12. Default Subscription Plans Catalog (non-PII seed if empty) ──────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.subscription_plans) THEN
    INSERT INTO public.subscription_plans (name, price, duration_days, features, is_active) VALUES
      ('Monthly Plan', 99, 30, '["Full POS Access","WhatsApp Support","Priority Support","1 Store"]'::jsonb, true),
      ('Half-Yearly Plan', 499, 180, '["Full POS Access","WhatsApp Support","Priority Support","1 Store"]'::jsonb, true),
      ('Yearly Plan', 999, 365, '["Full POS Access","WhatsApp Support","Priority Support","1 Store"]'::jsonb, true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';