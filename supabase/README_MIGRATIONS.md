# Siya Bill — Supabase Migrations Baseline & Drift Map

This document maps the **25 historical incremental files** in `supabase/migrations/` to the **11 live migrations** applied to production Supabase project **`zqatplurzspvszsnnwvn`** (`Siyabillpro`, `ap-south-1`, Postgres `17.12`) as of `2026-12-23`.

> To avoid breaking existing migration timestamps or Git history, historical incremental files are kept intact. For staging/disaster recovery, apply the live Supabase schema (`supabase db dump --schema public,private`) or replay the ordered live migration chain below.

## Live Applied Migrations (`supabase_migrations.schema_migrations`)

| Version | Migration Name | Notes |
|---|---|---|
| `20261222065030` | `siyabillpro_schema_tables_constraints` | Consolidated base tables & constraints (replaces `0000_*`–`20261002_*`). |
| `20261222065314` | `siyabillpro_schema_functions_triggers` | Consolidated functions & triggers. |
| `20261222065508` | `siyabillpro_schema_rls_grants_realtime_cron` | Base RLS, grants, Realtime publication, and pg_cron jobs. |
| `20261222094140` | `high_security_rbac_and_hardening` | `private` schema, `is_superadmin()` (`app_metadata.role`), audit logs, rate limits, unique indexes, protective triggers. |
| `20261222094317` | `high_security_rls_grants_and_rpcs` | Zero-overlap RLS rebuild, `anon` lockdown, hardened RPCs. |
| `20261222094435` | `fix_payment_request_trigger_bypass` | Fixed `SECURITY DEFINER` `current_user` bypass in `validate_payment_request_insert()`. |
| `20261222102849` | `bill_storage_compact_and_summaries` | Compact `bills` JSONB, `daily_sales_summary`, `get_bill_storage_stats()`. |
| `20261222103950` | `bill_tuple_array_storage` | Tuple-array `bills.items` packing (~402 MB for 6 lakh bills). |
| `20261223070107` | `drop_unused_tables_and_legacy_functions` | Matches `20261222_drop_unused_tables_and_legacy_functions.sql` (dropped `device_tokens`, `online_orders`, legacy RPCs). |
| `20261223072444` | `fix_admin_process_payment_request_plan_resolution` | Matches `20261223_fix_admin_process_payment_request_plan_resolution.sql` (UUID `plan_id` → canonical slug). |
| `20261223074626` | `sprint2_settle_bill_and_ticket_reply` | Matches `20261223_sprint2_settle_bill_and_ticket_reply.sql` (`settle_bill`, `append_ticket_reply`, `get_reports_stats` RBAC). |

## Current Live Schema Footprint

- **`public` tables (27):** `account_requests`, `active_orders`, `bills`, `categories`, `counter_cash`, `customer_transactions`, `customers`, `daily_sales_summary`, `expenses`, `kds_orders`, `licenses`, `menu_items`, `payment_requests`, `pos_customers`, `presence_pings`, `restaurant_profile`, `restaurant_settings`, `self_orders`, `settings`, `staff`, `staff_advances`, `staff_attendance`, `stock_items`, `stock_transactions`, `subscription_plans`, `support_tickets`, `user_rate_violations`
- **`private` tables (2):** `public_rate_limits`, `security_audit_logs`
- **Edge Function:** `sign-license` **v5** (`verify_jwt = true`) — atomic `licenses` insert or `admin_process_payment_request` approval; requires `LICENSE_PRIVATE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and production `ADMIN_ALLOWED_ORIGINS`.

## Generating a Single Recovery Snapshot

When Supabase CLI is linked in your environment, run:

```bash
supabase db dump --schema public,private --file supabase/recovery_baseline.sql
```
