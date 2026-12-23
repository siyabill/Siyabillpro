-- Recipe / Ingredient-Level Inventory (BOM) & Food Costing

ALTER TABLE public.stock_items
  ADD COLUMN IF NOT EXISTS cost_per_unit numeric NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.stock_items'::regclass
      AND conname = 'chk_stock_items_cost_nonneg'
  ) THEN
    ALTER TABLE public.stock_items
      ADD CONSTRAINT chk_stock_items_cost_nonneg CHECK (cost_per_unit >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.menu_item_recipes (
  app_user_id   uuid NOT NULL,
  menu_item_id  text NOT NULL,
  stock_item_id text NOT NULL,
  qty_per_unit  numeric NOT NULL CHECK (qty_per_unit > 0 AND qty_per_unit <= 10000),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_user_id, menu_item_id, stock_item_id),
  CONSTRAINT fk_recipes_menu_item
    FOREIGN KEY (app_user_id, menu_item_id)
    REFERENCES public.menu_items(app_user_id, id)
    ON DELETE CASCADE,
  CONSTRAINT fk_recipes_stock_item
    FOREIGN KEY (app_user_id, stock_item_id)
    REFERENCES public.stock_items(app_user_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_menu_item_recipes_stock
  ON public.menu_item_recipes (app_user_id, stock_item_id);

ALTER TABLE public.menu_item_recipes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.menu_item_recipes FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.menu_item_recipes TO authenticated;

DROP POLICY IF EXISTS menu_item_recipes_owner_or_admin ON public.menu_item_recipes;
CREATE POLICY menu_item_recipes_owner_or_admin
  ON public.menu_item_recipes
  FOR ALL
  TO authenticated
  USING ((app_user_id = (SELECT auth.uid())) OR (SELECT public.is_superadmin()))
  WITH CHECK ((app_user_id = (SELECT auth.uid())) OR (SELECT public.is_superadmin()));
