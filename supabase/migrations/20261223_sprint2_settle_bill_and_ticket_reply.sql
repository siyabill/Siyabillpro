-- Sprint 2: Atomic settle_bill RPC, atomic append_ticket_reply RPC, and get_reports_stats RBAC hardening

CREATE OR REPLACE FUNCTION public.settle_bill(
  p_bill_id          text,
  p_table_id         text,
  p_items            jsonb,
  p_subtotal         numeric,
  p_tax              numeric,
  p_total            numeric,
  p_discount         numeric DEFAULT 0,
  p_payment_method   text DEFAULT 'Cash',
  p_timestamp        bigint DEFAULT NULL,
  p_customer_name    text DEFAULT NULL,
  p_customer_phone   text DEFAULT NULL,
  p_data             jsonb DEFAULT '{}'::jsonb,
  p_stock_deductions jsonb DEFAULT '[]'::jsonb,
  p_credit_amount    numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid            uuid := auth.uid();
  v_is_admin       boolean := public.is_superadmin();
  v_now_ms         bigint := (extract(epoch from now())::bigint) * 1000;
  v_bill_ts        bigint;
  v_existing_num   numeric;
  v_bill_num       integer;
  v_bill_row       public.bills%ROWTYPE;
  v_clean_name     text;
  v_clean_phone    text;
  v_digits         text;
  v_ded            jsonb;
  v_stock_id       text;
  v_ded_qty        numeric;
  v_stock_row      public.stock_items%ROWTYPE;
  v_actual_ded     numeric;
  v_new_stock_qty  numeric;
  v_stock_updates  jsonb := '[]'::jsonb;
  v_stock_tx_rows  jsonb := '[]'::jsonb;
  v_pos_cust       public.pos_customers%ROWTYPE;
  v_pos_cust_json  jsonb := NULL;
  v_cust           public.customers%ROWTYPE;
  v_cust_json      jsonb := NULL;
  v_cust_tx_id     text;
  v_cust_tx_json   jsonb := NULL;
  v_new_balance    numeric;
  v_formatted_num  text;
  v_tx_id          text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_bill_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Bill ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT bill_number INTO v_existing_num
  FROM public.bills
  WHERE app_user_id = v_uid AND id = p_bill_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'bill_id', p_bill_id,
      'bill_number', v_existing_num,
      'already_exists', true
    );
  END IF;

  IF NOT v_is_admin AND NOT EXISTS (
    SELECT 1
    FROM public.restaurant_profile rp
    WHERE rp.app_user_id = v_uid
      AND rp.subscription_expiry > v_now_ms
  ) THEN
    RAISE EXCEPTION 'Subscription expired. Please renew to create bills.' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Bill must contain at least one item' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_subtotal, -1) < 0 OR COALESCE(p_tax, -1) < 0 OR COALESCE(p_total, -1) < 0
     OR COALESCE(p_discount, 0) < 0 OR COALESCE(p_credit_amount, 0) < 0 THEN
    RAISE EXCEPTION 'Bill amounts cannot be negative' USING ERRCODE = '22023';
  END IF;

  v_bill_ts := COALESCE(p_timestamp, v_now_ms);
  v_clean_name := LEFT(TRIM(COALESCE(p_customer_name, '')), 120);
  v_digits := REGEXP_REPLACE(COALESCE(p_customer_phone, ''), '[^0-9]', '', 'g');
  IF LENGTH(v_digits) >= 10 THEN
    v_clean_phone := RIGHT(v_digits, 10);
  ELSE
    v_clean_phone := LEFT(TRIM(COALESCE(p_customer_phone, '')), 20);
  END IF;

  IF COALESCE(p_credit_amount, 0) > 0 THEN
    IF v_clean_phone = '' OR v_clean_name = '' THEN
      RAISE EXCEPTION 'Customer name and phone number are required for Credit settlement' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_cust
    FROM public.customers
    WHERE app_user_id = v_uid AND phone = v_clean_phone
    ORDER BY timestamp ASC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_new_balance := ROUND((COALESCE(v_cust.balance, 0) + p_credit_amount)::numeric, 2);
      IF v_new_balance > COALESCE(v_cust.credit_limit, 10000) THEN
        RAISE EXCEPTION 'CREDIT_LIMIT_EXCEEDED|Limit: %, Current: %, Needed: %',
          COALESCE(v_cust.credit_limit, 10000), COALESCE(v_cust.balance, 0), v_new_balance
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      IF p_credit_amount > 10000 THEN
        RAISE EXCEPTION 'CREDIT_LIMIT_EXCEEDED|Default limit 10000 exceeded for new customer'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  UPDATE public.restaurant_settings
  SET bill_sequence = bill_sequence + 1,
      updated_at    = now()
  WHERE app_user_id = v_uid
    AND id = 'global'
  RETURNING bill_sequence - 1 INTO v_bill_num;

  IF v_bill_num IS NULL THEN
    RAISE EXCEPTION 'Restaurant settings not found for user.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.bills (
    app_user_id, id, table_id, items, subtotal, tax, total, discount,
    customer_name, customer_phone, payment_method, timestamp, bill_number, data, updated_at
  ) VALUES (
    v_uid, p_bill_id, COALESCE(NULLIF(p_table_id, ''), 'Quick'), p_items,
    p_subtotal, p_tax, p_total, COALESCE(p_discount, 0),
    NULLIF(v_clean_name, ''), NULLIF(v_clean_phone, ''),
    COALESCE(NULLIF(p_payment_method, ''), 'Cash'),
    v_bill_ts, v_bill_num, COALESCE(p_data, '{}'::jsonb), now()
  )
  RETURNING * INTO v_bill_row;

  v_formatted_num := LPAD(v_bill_num::text, 6, '0');

  IF p_stock_deductions IS NOT NULL AND jsonb_typeof(p_stock_deductions) = 'array' THEN
    FOR v_ded IN SELECT * FROM jsonb_array_elements(p_stock_deductions)
    LOOP
      v_stock_id := NULLIF(TRIM(COALESCE(v_ded->>'stock_item_id', '')), '');
      v_ded_qty := COALESCE(NULLIF(v_ded->>'qty', '')::numeric, 0);
      IF v_stock_id IS NULL OR v_ded_qty <= 0 OR v_ded_qty > 1000000 THEN
        CONTINUE;
      END IF;

      SELECT * INTO v_stock_row
      FROM public.stock_items
      WHERE app_user_id = v_uid AND id = v_stock_id
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      v_actual_ded := LEAST(GREATEST(0, COALESCE(v_stock_row.quantity, 0)), v_ded_qty);
      v_new_stock_qty := GREATEST(0, COALESCE(v_stock_row.quantity, 0) - v_ded_qty);

      UPDATE public.stock_items
      SET quantity     = v_new_stock_qty,
          last_updated = v_bill_ts,
          updated_at   = now()
      WHERE app_user_id = v_uid AND id = v_stock_id;

      v_tx_id := gen_random_uuid()::text;
      INSERT INTO public.stock_transactions (
        app_user_id, id, stock_item_id, type, quantity, reason, timestamp, related_bill_id, updated_at
      ) VALUES (
        v_uid, v_tx_id, v_stock_id, 'out',
        CASE WHEN v_actual_ded > 0 THEN v_actual_ded ELSE v_ded_qty END,
        'Bill #' || v_formatted_num || ' generated',
        v_bill_ts, p_bill_id, now()
      );

      v_stock_updates := v_stock_updates || jsonb_build_array(jsonb_build_object(
        'id', v_stock_id,
        'quantity', v_new_stock_qty,
        'last_updated', v_bill_ts
      ));
      v_stock_tx_rows := v_stock_tx_rows || jsonb_build_array(jsonb_build_object(
        'id', v_tx_id,
        'stock_item_id', v_stock_id,
        'type', 'out',
        'quantity', CASE WHEN v_actual_ded > 0 THEN v_actual_ded ELSE v_ded_qty END,
        'reason', 'Bill #' || v_formatted_num || ' generated',
        'timestamp', v_bill_ts,
        'related_bill_id', p_bill_id
      ));
    END LOOP;
  END IF;

  IF v_clean_name <> '' AND v_clean_phone <> '' THEN
    SELECT * INTO v_pos_cust
    FROM public.pos_customers
    WHERE app_user_id = v_uid AND phone = v_clean_phone
    ORDER BY created_at ASC NULLS LAST
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.pos_customers
      SET name        = v_clean_name,
          visit_count = COALESCE(visit_count, 0) + 1,
          total_spent = ROUND((COALESCE(total_spent, 0) + p_total)::numeric, 2),
          last_visit  = v_bill_ts,
          updated_at  = now()
      WHERE app_user_id = v_uid AND id = v_pos_cust.id
      RETURNING * INTO v_pos_cust;
    ELSE
      INSERT INTO public.pos_customers (
        app_user_id, id, name, phone, visit_count, total_spent, last_visit, created_at, tags, updated_at
      ) VALUES (
        v_uid, gen_random_uuid()::text, v_clean_name, v_clean_phone,
        1, ROUND(p_total::numeric, 2), v_bill_ts, v_bill_ts, '{}'::text[], now()
      )
      RETURNING * INTO v_pos_cust;
    END IF;
    v_pos_cust_json := to_jsonb(v_pos_cust);
  END IF;

  IF COALESCE(p_credit_amount, 0) > 0 THEN
    IF v_cust.id IS NOT NULL THEN
      UPDATE public.customers
      SET name       = v_clean_name,
          balance    = ROUND((COALESCE(balance, 0) + p_credit_amount)::numeric, 2),
          updated_at = now()
      WHERE app_user_id = v_uid AND id = v_cust.id
      RETURNING * INTO v_cust;
    ELSE
      INSERT INTO public.customers (
        app_user_id, id, name, phone, credit_limit, balance, timestamp, updated_at
      ) VALUES (
        v_uid, gen_random_uuid()::text, v_clean_name, v_clean_phone,
        10000, ROUND(p_credit_amount::numeric, 2), v_bill_ts, now()
      )
      RETURNING * INTO v_cust;
    END IF;

    v_cust_tx_id := gen_random_uuid()::text;
    INSERT INTO public.customer_transactions (
      app_user_id, id, customer_id, type, amount, related_bill_id, timestamp, note, updated_at
    ) VALUES (
      v_uid, v_cust_tx_id, v_cust.id, 'credit', ROUND(p_credit_amount::numeric, 2),
      p_bill_id, v_bill_ts, 'Bill #' || v_formatted_num, now()
    );

    v_cust_json := to_jsonb(v_cust);
    v_cust_tx_json := jsonb_build_object(
      'id', v_cust_tx_id,
      'customer_id', v_cust.id,
      'type', 'credit',
      'amount', ROUND(p_credit_amount::numeric, 2),
      'related_bill_id', p_bill_id,
      'timestamp', v_bill_ts,
      'note', 'Bill #' || v_formatted_num
    );
  END IF;

  RETURN jsonb_build_object(
    'bill_id', v_bill_row.id,
    'bill_number', v_bill_num,
    'already_exists', false,
    'stock_updates', v_stock_updates,
    'stock_transactions', v_stock_tx_rows,
    'pos_customer', v_pos_cust_json,
    'customer', v_cust_json,
    'customer_transaction', v_cust_tx_json
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_bill(text, text, jsonb, numeric, numeric, numeric, numeric, text, bigint, text, text, jsonb, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_bill(text, text, jsonb, numeric, numeric, numeric, numeric, text, bigint, text, text, jsonb, jsonb, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.append_ticket_reply(
  p_ticket_id   uuid,
  p_message     text,
  p_sender_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_is_admin   boolean := public.is_superadmin();
  v_ticket     public.support_tickets%ROWTYPE;
  v_clean_msg  text := TRIM(COALESCE(p_message, ''));
  v_sender     text;
  v_name       text;
  v_new_status text;
  v_reply      jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF LENGTH(v_clean_msg) = 0 OR LENGTH(v_clean_msg) > 2000 THEN
    RAISE EXCEPTION 'Reply message must be between 1 and 2000 characters' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ticket
  FROM public.support_tickets
  WHERE id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_admin AND v_ticket.app_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  IF v_is_admin THEN
    v_sender := 'admin';
    v_name := COALESCE(NULLIF(TRIM(p_sender_name), ''), 'Super Admin');
    v_new_status := 'in-progress';
  ELSE
    v_sender := 'user';
    v_name := COALESCE(NULLIF(TRIM(p_sender_name), ''), NULLIF(v_ticket.restaurant_name, ''), 'Restaurant Owner');
    v_new_status := 'open';
  END IF;

  v_reply := jsonb_build_object(
    'sender', v_sender,
    'senderName', LEFT(v_name, 120),
    'message', v_clean_msg,
    'timestamp', to_jsonb(now())
  );

  UPDATE public.support_tickets
  SET replies    = COALESCE(replies, '[]'::jsonb) || jsonb_build_array(v_reply),
      status     = v_new_status,
      updated_at = now()
  WHERE id = p_ticket_id
  RETURNING * INTO v_ticket;

  RETURN to_jsonb(v_ticket);
END;
$function$;

REVOKE ALL ON FUNCTION public.append_ticket_reply(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_ticket_reply(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_reports_stats(start_ts bigint, end_ts bigint, uid text)
RETURNS json
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result json;
  v_target_uid uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  v_target_uid := uid::uuid;
  IF v_target_uid IS DISTINCT FROM auth.uid() AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  WITH filtered_bills AS (
    SELECT *
    FROM public.bills
    WHERE app_user_id = v_target_uid
      AND timestamp >= start_ts
      AND timestamp <= end_ts
      AND COALESCE(data->>'status', '') <> 'cancelled'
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
    SELECT payment_method, SUM(total) AS amount
    FROM filtered_bills
    GROUP BY payment_method
  ),
  payment_json AS (
    SELECT json_object_agg(payment_method, amount) AS p_stats FROM payment_stats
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
    SELECT json_object_agg(hour_block, json_build_object('sales', sales, 'orders', orders)) AS h_stats FROM hourly_groups
  ),
  daily_groups AS (
    SELECT
      TO_CHAR(to_timestamp(timestamp / 1000.0) AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS day_block,
      SUM(total) AS sales, SUM(tax) AS tax, SUM(subtotal) AS subtotal, SUM(discount) AS discount, COUNT(*) AS orders
    FROM filtered_bills
    GROUP BY 1
  ),
  daily_json AS (
    SELECT json_object_agg(day_block, json_build_object('sales', sales, 'orders', orders, 'tax', tax, 'subtotal', subtotal, 'discount', discount)) AS d_stats FROM daily_groups
  ),
  item_unnest AS (
    SELECT jsonb_array_elements(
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
      CASE WHEN jsonb_typeof(item) = 'array'
           THEN COALESCE(NULLIF(item->>0, ''), 'Unknown Item')
           ELSE COALESCE(item->>'n', item->'menuItem'->>'name', item->>'name', 'Unknown Item')
      END AS item_name,
      MAX(
        CASE WHEN jsonb_typeof(item) = 'array'
             THEN COALESCE(NULLIF(item->>3, ''), 'Unknown')
             ELSE COALESCE(item->>'c', item->'menuItem'->>'category', item->>'category', 'Unknown')
        END
      ) AS category,
      SUM(
        CASE WHEN jsonb_typeof(item) = 'array'
             THEN COALESCE(NULLIF(item->>2, '')::numeric, 0)
             ELSE COALESCE((item->>'q')::numeric, (item->>'quantity')::numeric, 0)
        END
      ) AS qty,
      SUM(
        CASE WHEN jsonb_typeof(item) = 'array'
             THEN COALESCE(NULLIF(item->>1, '')::numeric, 0) * COALESCE(NULLIF(item->>2, '')::numeric, 0)
             ELSE COALESCE((item->>'p')::numeric, (item->'menuItem'->>'price')::numeric, (item->>'price')::numeric, 0)
                  * COALESCE((item->>'q')::numeric, (item->>'quantity')::numeric, 0)
        END
      ) AS revenue
    FROM item_unnest
    GROUP BY 1
  ),
  item_json AS (
    SELECT json_object_agg(item_name, json_build_object('qty', qty, 'revenue', revenue, 'category', category)) AS i_stats FROM item_stats_grouped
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
