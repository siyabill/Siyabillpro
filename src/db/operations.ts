import { supabase } from '../supabase';
import { localDb, notifyGlobalChange, getUserId, locallyCreatedIds } from './client';
import { db, runWithJwtRefresh, compactBillItem, compactBillData, getTable } from './hybridTable';
import { DBBill } from './types';
import { getLocalDateString, OrderItem } from '../types';
import { normalizePhone, mergeDuplicateCustomers } from './customers';
import { logger } from '../utils/logger';
import { parseSplitPayment } from '../utils/billingMath';

// ── Bill Number Helper ─────────────────────────────────────────────────────────

export const getNextBillNumber = async (retries = 3): Promise<number> => {
  const userId = getUserId();

  // ── Server-side path (authoritative with exponential backoff retry) ──────
  if (supabase && navigator.onLine && userId) {
    let lastError: any = null;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const { data, error } = await runWithJwtRefresh(() =>
          supabase!.rpc('get_next_bill_number', { p_user_id: userId })
        );
        if (!error && data && Number(data) > 0) {
          const serverBillNum = Number(data);
          // Keep local Dexie counter in sync without triggering full-row upsert
          await localDb.table('restaurant_settings').update('global', { billSequence: serverBillNum + 1 });
          return serverBillNum;
        }
        if (error) lastError = error;
      } catch (err) {
        lastError = err;
      }
      if (attempt < retries) {
        await new Promise(res => setTimeout(res, Math.pow(2, attempt - 1) * 300));
      }
    }
    logger.error('[BillSeq] Server RPC failed after retries:', lastError);
    throw new Error(`Server unavailable for bill sequence generation: ${lastError?.message || lastError || 'Unknown error'}`);
  }

  throw new Error("Internet is disconnected or the server is unavailable. Cannot generate bill.");
};

// ── KOT Number Helper ─────────────────────────────────────────────────────────

export const getNextKotNumber = async (): Promise<string> => {
  const today = getLocalDateString();
  const userId = getUserId();

  // 1. Try Server-side RPC for multi-device atomic sequence
  if (supabase && navigator.onLine && userId) {
    try {
      const { data, error } = await runWithJwtRefresh(() =>
        supabase!.rpc('get_next_kot_number', { p_user_id: userId, p_date: today })
      );
      if (!error && data && Number(data) > 0) {
        const serverKotSeq = Number(data);
        // Update ONLY local Dexie settings (never upsert entire restaurant_settings row back to Supabase,
        // which would overwrite bill_sequence with stale local values!)
        await localDb.table('restaurant_settings').update('global', {
          kotSequence: serverKotSeq + 1,
          lastKotDate: today
        }).catch(() => {});
        return serverKotSeq.toString().padStart(4, '0');
      }
    } catch (err) {
      logger.warn('[KotSeq] Server RPC unavailable, falling back locally:', err);
    }
  }

  // 2. Local Dexie Fallback (Single Device or Offline)
  const settings = await localDb.table('restaurant_settings').get('global');
  let kotSeq = settings?.kotSequence || 1;
  let lastDate = settings?.lastKotDate || today;
  if (lastDate !== today) {
    kotSeq = 1;
    lastDate = today;
  }
  const resultSeq = kotSeq;
  if (settings) {
    await localDb.table('restaurant_settings').update('global', {
      kotSequence: kotSeq + 1,
      lastKotDate: lastDate
    });
  }
  return resultSeq.toString().padStart(4, '0');
};

// ── Atomic Bill Settlement (Single Postgres Transaction) ─────────────────────

export interface SettleBillAtomicInput {
  billId: string;
  tableId: string | number;
  items: OrderItem[];
  subtotal: number;
  tax: number;
  total: number;
  discount?: number;
  discountType?: 'amount' | 'percentage';
  discountRate?: string | number;
  discountReason?: string;
  paymentMethod: string;
  timestamp: number;
  customerName?: string;
  customerPhone?: string;
  data?: Record<string, any>;
}

export interface SettleBillAtomicResult {
  billNumber: number;
  alreadyExists: boolean;
  billRecord: DBBill;
}

export const settleBillAtomic = async (
  input: SettleBillAtomicInput
): Promise<SettleBillAtomicResult> => {
  const userId = getUserId();
  if (!supabase || !navigator.onLine || !userId) {
    throw new Error('Internet is disconnected or the server is unavailable. Cannot settle bill.');
  }

  // Resolve multi-ingredient Recipe BOM rows if configured; fall back to single-item stockItemId binding
  const menuIds = Array.from(
    new Set((input.items || []).map(it => it?.menuItem?.id).filter((id): id is string => Boolean(id)))
  );
  const recipesByMenuId = new Map<string, Array<{ stock_item_id: string; qty_per_unit: number }>>();
  if (menuIds.length > 0) {
    try {
      const { data: recipeRows, error: recipeErr } = await supabase
        .from('menu_item_recipes')
        .select('menu_item_id, stock_item_id, qty_per_unit')
        .eq('app_user_id', userId)
        .in('menu_item_id', menuIds);
      if (!recipeErr && Array.isArray(recipeRows)) {
        for (const r of recipeRows) {
          const list = recipesByMenuId.get(String(r.menu_item_id)) || [];
          list.push({ stock_item_id: String(r.stock_item_id), qty_per_unit: Number(r.qty_per_unit || 0) });
          recipesByMenuId.set(String(r.menu_item_id), list);
        }
      }
    } catch (_) {
      // Never block billing if recipe table lookup fails transiently
    }
  }

  // Aggregate stock deductions by stockItemId for atomic, clean single-row updates per stock item
  const dedMap = new Map<string, number>();
  for (const item of input.items || []) {
    const itemQty = Number(item.quantity ?? 0);
    if (!Number.isFinite(itemQty) || itemQty <= 0) continue;

    const menuId = item?.menuItem?.id ? String(item.menuItem.id) : '';
    const recipeRows = menuId ? recipesByMenuId.get(menuId) : undefined;
    if (recipeRows && recipeRows.length > 0) {
      for (const rec of recipeRows) {
        if (rec.qty_per_unit > 0) {
          dedMap.set(rec.stock_item_id, (dedMap.get(rec.stock_item_id) || 0) + itemQty * rec.qty_per_unit);
        }
      }
      continue;
    }

    const binding = resolveStockBinding(item);
    if (!binding) continue;
    const qtyToDeduct = itemQty * binding.stockQtyPerUnit;
    dedMap.set(binding.stockItemId, (dedMap.get(binding.stockItemId) || 0) + qtyToDeduct);
  }
  const stockDeductions = Array.from(dedMap.entries()).map(([stock_item_id, qty]) => ({
    stock_item_id,
    qty: Math.round(qty * 10000) / 10000
  }));

  const normalizedPhone = input.customerPhone?.trim()
    ? (normalizePhone(input.customerPhone) || input.customerPhone.trim())
    : null;
  const cleanName = input.customerName?.trim() || null;

  let creditAmount = 0;
  const pmLower = (input.paymentMethod || '').toLowerCase();
  if (pmLower === 'credit' || pmLower === 'udhar') {
    creditAmount = input.total;
  } else if ((input.paymentMethod || '').startsWith('Split')) {
    creditAmount = parseSplitPayment(input.paymentMethod).Credit;
  }

  const packedItems = (input.items || []).map(compactBillItem);
  const packedData = compactBillData(input.data, {
    discountType: input.discountType,
    discountRate: input.discountRate as any,
    discountReason: input.discountReason
  });

  // Mark locally created BEFORE RPC so Realtime INSERT echo never double-prints
  locallyCreatedIds.add(String(input.billId));

  const { data: res, error } = await runWithJwtRefresh(() =>
    supabase!.rpc('settle_bill', {
      p_bill_id: input.billId,
      p_table_id: String(input.tableId),
      p_items: packedItems,
      p_subtotal: input.subtotal,
      p_tax: input.tax,
      p_total: input.total,
      p_discount: input.discount ?? 0,
      p_payment_method: input.paymentMethod,
      p_timestamp: input.timestamp,
      p_customer_name: cleanName,
      p_customer_phone: normalizedPhone,
      p_data: packedData,
      p_stock_deductions: stockDeductions,
      p_credit_amount: creditAmount
    })
  );

  if (error) {
    locallyCreatedIds.delete(String(input.billId));
    const msg = error.message || String(error);
    if (msg.includes('CREDIT_LIMIT_EXCEEDED')) {
      const detail = msg.split('|')[1] || 'Customer credit limit exceeded.';
      throw new Error(`Credit limit exceeded! ${detail}`);
    }
    if (msg.includes('RATE_LIMIT_EXCEEDED')) {
      window.dispatchEvent(new Event('supabase-rate-limit-exceeded'));
    }
    if (msg.includes('ACCOUNT_BLOCKED')) {
      window.dispatchEvent(new Event('supabase-account-blocked'));
    }
    throw new Error(msg);
  }

  const payload = (res || {}) as Record<string, any>;
  const serverBillNumber = Number(payload.bill_number);
  if (!Number.isFinite(serverBillNumber) || serverBillNumber <= 0) {
    throw new Error('Server returned an invalid bill number.');
  }

  const billRecord: DBBill = {
    id: input.billId,
    tableId: input.tableId,
    items: input.items,
    subtotal: input.subtotal,
    tax: input.tax,
    total: input.total,
    paymentMethod: input.paymentMethod,
    timestamp: input.timestamp,
    billNumber: serverBillNumber,
    discount: input.discount ?? 0,
    discountType: input.discountType,
    discountRate: input.discountRate as any,
    discountReason: input.discountReason,
    customerName: cleanName || undefined,
    customerPhone: normalizedPhone || undefined,
    data: input.data || {}
  };

  if (!payload.already_exists) {
    // Hydrate local Dexie cache from the authoritative RPC result (zero extra network calls)
    try {
      await localDb.table('bills').put(billRecord);
      notifyGlobalChange('bills');
    } catch (_) {}

    try {
      await localDb.table('restaurant_settings').update('global', {
        billSequence: serverBillNumber + 1
      });
    } catch (_) {}

    const stockUpdates = Array.isArray(payload.stock_updates) ? payload.stock_updates : [];
    if (stockUpdates.length > 0) {
      try {
        for (const u of stockUpdates) {
          await localDb.table('stock_items').update(u.id, {
            quantity: Number(u.quantity),
            lastUpdated: Number(u.last_updated)
          });
        }
        notifyGlobalChange('stock_items');
      } catch (_) {}
    }

    const stockTxs = Array.isArray(payload.stock_transactions) ? payload.stock_transactions : [];
    const stockTxMapper = getTable('stock_transactions');
    if (stockTxs.length > 0 && stockTxMapper) {
      try {
        await localDb.table('stock_transactions').bulkPut(stockTxs.map((tx: any) => stockTxMapper.fromRow(tx)));
        notifyGlobalChange('stock_transactions');
      } catch (_) {}
    }

    if (payload.pos_customer) {
      const posMapper = getTable('pos_customers');
      if (posMapper) {
        try {
          await localDb.table('pos_customers').put(posMapper.fromRow(payload.pos_customer));
          notifyGlobalChange('pos_customers');
        } catch (_) {}
      }
    }

    if (payload.customer) {
      const custMapper = getTable('customers');
      if (custMapper) {
        try {
          await localDb.table('customers').put(custMapper.fromRow(payload.customer));
          notifyGlobalChange('customers');
        } catch (_) {}
      }
    }

    if (payload.customer_transaction) {
      const ctxMapper = getTable('customer_transactions');
      if (ctxMapper) {
        try {
          await localDb.table('customer_transactions').put(ctxMapper.fromRow(payload.customer_transaction));
          notifyGlobalChange('customer_transactions');
        } catch (_) {}
      }
    }
  }

  return {
    billNumber: serverBillNumber,
    alreadyExists: Boolean(payload.already_exists),
    billRecord
  };
};

// ── Stock Deduction Helper for Sales ─────────────────────────────────────────

const resolveStockBinding = (item: OrderItem) => {
  const menuItem = item?.menuItem as any;
  if (!menuItem) return null;
  // Support variant-specific stock mapping when present, falling back to menuItem mapping
  let variantMatch: any = null;
  if (Array.isArray(menuItem.variants) && menuItem.name) {
    variantMatch = menuItem.variants.find((v: any) =>
      v?.name && (menuItem.name.endsWith(`(${v.name})`) || (item as any).variantName === v.name)
    );
  }
  const stockItemId = variantMatch?.stockItemId || menuItem.stockItemId;
  const stockQtyPerUnit = Number(variantMatch?.stockQtyPerUnit ?? menuItem.stockQtyPerUnit ?? 1);
  if (!stockItemId) return null;
  return {
    stockItemId,
    stockQtyPerUnit: Number.isFinite(stockQtyPerUnit) && stockQtyPerUnit > 0 ? stockQtyPerUnit : 1
  };
};

export const deductStockForBill = async (billId: string, items: OrderItem[], billNumber?: number) => {
  const formattedBillNum = billNumber ? billNumber.toString().padStart(6, '0') : billId;
  const errors: string[] = [];

  for (const item of items || []) {
    try {
      const binding = resolveStockBinding(item);
      if (!binding) continue;
      const itemQty = Number(item.quantity ?? 0);
      if (!Number.isFinite(itemQty) || itemQty <= 0) continue;

      const qtyToDeduct = itemQty * binding.stockQtyPerUnit;
      const stockItem = await db.stockItems.get(binding.stockItemId);
      if (!stockItem) continue;

      // Record exact amount actually deducted from available stock (prevents phantom inflation on cancel)
      const actualDeducted = Math.min(Math.max(0, stockItem.quantity || 0), qtyToDeduct);

      if (supabase && navigator.onLine) {
        const { error: rpcErr } = await runWithJwtRefresh(() =>
          supabase!.rpc('adjust_stock_quantity', {
            p_stock_id: binding.stockItemId,
            p_delta: -qtyToDeduct
          })
        );
        // Never silently fall back to non-atomic client overwrite when the server RPC fails
        if (rpcErr) {
          throw new Error(`Failed to deduct stock for item ${stockItem.id}: ${rpcErr.message || String(rpcErr)}`);
        }
      } else {
        const newQty = Math.max(0, (stockItem.quantity || 0) - qtyToDeduct);
        await db.stockItems.update(stockItem.id, {
          quantity: newQty,
          lastUpdated: Date.now()
        });
      }

      await db.stockTransactions.put({
        id: crypto.randomUUID(),
        stockItemId: stockItem.id,
        type: 'out',
        quantity: actualDeducted > 0 ? actualDeducted : qtyToDeduct,
        reason: `Bill #${formattedBillNum} generated`,
        timestamp: Date.now(),
        relatedBillId: billId
      });
    } catch (error: any) {
      logger.error('[Stock] Error deducting stock for item:', error);
      errors.push(error?.message || String(error));
    }
  }

  if (errors.length > 0) {
    logger.warn(`[Stock] ${errors.length} stock deduction error(s) for bill ${billId}`);
  }
};

// ── Revert Stock for Cancelled Bill ──────────────────────────────────────────

export const revertStockForBill = async (billId: string, items: OrderItem[], billNumber?: number) => {
  const formattedBillNum = billNumber ? billNumber.toString().padStart(6, '0') : billId;

  // Prefer actual logged 'out' stock transactions for this bill so reversal matches actual deduction
  const outTxsByStock = new Map<string, number>();
  try {
    const existingTxs = await db.stockTransactions.where('relatedBillId').equals(billId).toArray();
    for (const tx of existingTxs) {
      if (tx.type === 'out') {
        outTxsByStock.set(tx.stockItemId, (outTxsByStock.get(tx.stockItemId) || 0) + Number(tx.quantity || 0));
      }
    }
  } catch (err) {
    logger.warn('[Stock] Could not inspect prior stock transactions for bill:', err);
  }

  if (outTxsByStock.size > 0) {
    for (const [stockItemId, qtyToRevert] of outTxsByStock.entries()) {
      if (!(qtyToRevert > 0)) continue;
      if (supabase && navigator.onLine) {
        const { error: rpcErr } = await runWithJwtRefresh(() =>
          supabase!.rpc('adjust_stock_quantity', {
            p_stock_id: stockItemId,
            p_delta: qtyToRevert
          })
        );
        // Never silently fall back to non-atomic client overwrite when the server RPC fails
        if (rpcErr) {
          throw new Error(`Failed to revert stock for item ${stockItemId}: ${rpcErr.message || String(rpcErr)}`);
        }
      } else {
        const stockItem = await db.stockItems.get(stockItemId);
        if (stockItem) {
          await db.stockItems.update(stockItem.id, {
            quantity: (stockItem.quantity || 0) + qtyToRevert,
            lastUpdated: Date.now()
          });
        }
      }
      await db.stockTransactions.put({
        id: crypto.randomUUID(),
        stockItemId,
        type: 'in',
        quantity: qtyToRevert,
        reason: `Bill #${formattedBillNum} cancelled - stock returned`,
        timestamp: Date.now(),
        relatedBillId: billId
      });
    }
    return;
  }

  // Fallback for legacy bills without logged stock_transactions
  for (const item of items || []) {
    const binding = resolveStockBinding(item);
    if (!binding) continue;
    const itemQty = Number(item.quantity ?? 0);
    if (!Number.isFinite(itemQty) || itemQty <= 0) continue;

    const qtyToRevert = itemQty * binding.stockQtyPerUnit;
    if (supabase && navigator.onLine) {
      const { error: rpcErr } = await runWithJwtRefresh(() =>
        supabase!.rpc('adjust_stock_quantity', {
          p_stock_id: binding.stockItemId,
          p_delta: qtyToRevert
        })
      );
      // Never silently fall back to non-atomic client overwrite when the server RPC fails
      if (rpcErr) {
        throw new Error(`Failed to revert stock for item ${binding.stockItemId}: ${rpcErr.message || String(rpcErr)}`);
      }
    } else {
      const stockItem = await db.stockItems.get(binding.stockItemId);
      if (stockItem) {
        await db.stockItems.update(stockItem.id, {
          quantity: (stockItem.quantity || 0) + qtyToRevert,
          lastUpdated: Date.now()
        });
      }
    }

    await db.stockTransactions.put({
      id: crypto.randomUUID(),
      stockItemId: binding.stockItemId,
      type: 'in',
      quantity: qtyToRevert,
      reason: `Bill #${formattedBillNum} cancelled - stock returned`,
      timestamp: Date.now(),
      relatedBillId: billId
    });
  }
};

// ── Revert Customer Credit (Udhar) for Cancelled Bill ──────────────────────────

export const revertCustomerCreditForBill = async (
  billId: string,
  customerPhone: string,
  amount: number,
  billNumber?: number,
  customNote?: string
) => {
  if (!customerPhone || !(amount > 0)) return;
  const cleanPhone = normalizePhone(customerPhone);
  if (!cleanPhone) return;

  const customer = await mergeDuplicateCustomers(cleanPhone);
  if (customer) {
    const newBalance = Math.max(0, Math.round(((customer.balance || 0) - amount) * 100) / 100);
    await db.customers.update(customer.id, {
      balance: newBalance
    });

    const formattedBillNum = billNumber ? billNumber.toString().padStart(6, '0') : billId;
    await db.customerTransactions.put({
      id: crypto.randomUUID(),
      customerId: customer.id,
      type: 'payment', // 'payment' decreases the outstanding balance
      amount,
      relatedBillId: billId,
      timestamp: Date.now(),
      note: customNote || `Reversal: Bill #${formattedBillNum} cancelled`
    });
  }
};

export const sanitizeInputText = (text: string | undefined | null): string => {
  if (!text) return '';
  return String(text)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<[^>]*>?/gm, '')
    .trim();
};

// ── Cancel Bill Helper ───────────────────────────────────────────────────────

export const cancelBill = async (billId: string, reason: string) => {
  try {
    const cleanReason = sanitizeInputText(reason);
    if (!cleanReason) {
      throw new Error('Cancellation reason is required for authorization');
    }
    const bill = await db.bills.get(billId);
    if (!bill) throw new Error('Bill not found');

    // Idempotency guard: prevent double-reverting stock and Khata credit
    if (bill.data?.status === 'cancelled') {
      throw new Error('This bill has already been cancelled.');
    }

    // 1. Mark the bill as cancelled in the data field
    const updatedData = {
      ...(bill.data || {}),
      status: 'cancelled',
      cancelReason: cleanReason,
      cancelledAt: Date.now()
    };
    await db.bills.update(billId, { data: updatedData });

    // 2. Revert stock deductions
    const items = bill.items || bill.data?.items || [];
    await revertStockForBill(billId, items, bill.billNumber);

    // 3. Revert customer credit (Udhar) ONLY if payment method was Credit/Udhar or Split Credit
    // ('Unpaid' bills do NOT add to Khata balance, so cancelling them must NOT reduce customer Khata balance)
    let creditAmtToRevert = 0;
    const pMethod = bill.paymentMethod?.toLowerCase() || '';
    if (pMethod === 'udhar' || pMethod === 'credit') {
      creditAmtToRevert = bill.total;
    } else if (bill.paymentMethod?.startsWith('Split')) {
      creditAmtToRevert = parseSplitPayment(bill.paymentMethod).Credit;
    }
    if (creditAmtToRevert > 0 && bill.customerPhone) {
      await revertCustomerCreditForBill(billId, bill.customerPhone, creditAmtToRevert, bill.billNumber);
    }

    notifyGlobalChange('bills');
    return true;
  } catch (error) {
    logger.error('Error in cancelBill:', error);
    throw error;
  }
};

// ── Clear Local Tables Helper for Logout ─────────────────────────────────────

export const clearAllLocalTables = async () => {
  const tables = [
    'bills',
    'menu_items',
    'categories',
    'restaurant_profile',
    'restaurant_settings',
    'active_orders',
    'stock_items',
    'stock_transactions',
    'kds_orders',
    'customers',
    'customer_transactions',
    'expenses',
    'pos_customers',
    'carts',
    'syncQueue',
    'print_queue',
    'self_orders',
    'staff',
    'staff_attendance',
    'staff_advances',
    'counter_cash'
  ];
  for (const table of tables) {
    try {
      await localDb.table(table).clear();
    } catch (e) {
      logger.error(`Failed to clear table ${table}:`, e);
    }
  }
  // Clear sync & user-scoped cache keys on explicit logout so next login never inherits stale state
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (
      key && (
        key.startsWith('last_sync_') ||
        key.startsWith('table_discount_meta_') ||
        key.startsWith('table_merged_meta_') ||
        key.startsWith('table_active_cart_') ||
        key.startsWith('festivalDiscount') ||
        key.startsWith('quick_billing_') ||
        key === 'dexie_migrated_to_supabase_v3'
      )
    ) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach(key => localStorage.removeItem(key));
  logger.log('[DB] All local database tables cleared and sync timers reset');
};
