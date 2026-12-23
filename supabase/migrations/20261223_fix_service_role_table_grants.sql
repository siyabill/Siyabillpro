-- Restore standard DML grants to service_role (Edge Functions / server-side backend)
-- across all public tables. Fixes sign-license v5 42501 "permission denied for table licenses".
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Keep authenticated strictly DML-only on menu_item_recipes (matching all other public tables)
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.menu_item_recipes FROM authenticated;

-- Ensure future tables created in public automatically grant DML to service_role
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
