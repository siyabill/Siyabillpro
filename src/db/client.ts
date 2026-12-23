import { useState, useEffect } from 'react';
import Dexie from 'dexie';
import { OrderItem } from '../types';
import { DBBill } from './types';

// ── rescueBillItems ───────────────────────────────────────────────────────────

export const rescueBillItems = (bill: DBBill | Record<string, any> | any): OrderItem[] => {
  let itemsToProcess: OrderItem[] = [];
  const billObj = bill as { items?: OrderItem[]; data?: { items?: OrderItem[] } };
  if (Array.isArray(billObj.items) && billObj.items.length > 0) {
    itemsToProcess = billObj.items;
  } else if (billObj.data?.items && Array.isArray(billObj.data.items)) {
    itemsToProcess = billObj.data.items;
  }
  const uniqueItemsMap = new Map<string, OrderItem>();
  for (const item of itemsToProcess) {
    const rawItem = item as unknown as Record<string, unknown> & { id?: string; name?: string; price?: number; menuItem?: { id?: string; name?: string; price?: number } };
    const baseId = rawItem?.menuItem?.id || rawItem?.id || Math.random().toString();
    const namePart = rawItem?.menuItem?.name || rawItem?.name || '';
    const pricePart = rawItem?.menuItem?.price ?? rawItem?.price ?? 0;
    const itemKey = `${baseId}_${namePart}_${pricePart}`;
    if (!uniqueItemsMap.has(itemKey)) {
      uniqueItemsMap.set(itemKey, JSON.parse(JSON.stringify(item)));
    } else {
      const existing = uniqueItemsMap.get(itemKey)!;
      existing.quantity = (existing.quantity ?? 0) + (item.quantity ?? 0);
      if (item.printedQuantity) existing.printedQuantity = (existing.printedQuantity || 0) + item.printedQuantity;
    }
  }
  return Array.from(uniqueItemsMap.values());
};

// ── Global Live Query Engine ──────────────────────────────────────────────────

export const tableListeners = new Map<string, Set<() => void>>();

export const notifyGlobalChange = (tableName?: string) => {
  if (tableName) {
    const listeners = tableListeners.get(tableName);
    if (listeners) {
      listeners.forEach(fn => fn());
    }
  }
};

export const getUserId = () => localStorage.getItem('activeUserId') || '';

// Bounded FIFO cache to track IDs of records mutated on this client (works in both offline and online-only modes)
export class LocalIdCache {
  private ids: Set<string> = new Set();
  private max = 200;

  add(id: string | number) {
    const idStr = String(id);
    if (!this.ids.has(idStr)) {
      this.ids.add(idStr);
      if (this.ids.size > this.max) {
        const firstKey = this.ids.values().next().value;
        if (firstKey) this.ids.delete(firstKey);
      }
    }
  }

  has(id: string | number): boolean {
    return this.ids.has(String(id));
  }

  delete(id: string | number) {
    this.ids.delete(String(id));
  }

  get size(): number {
    return this.ids.size;
  }
}

export const locallyCreatedIds = new LocalIdCache();

// ── Local Database Schema ────────────────────────────────────────────────────

export const localDb = new Dexie('RestaurantPOS_v3');
localDb.version(1).stores({
  bills: 'id, tableId, timestamp, paymentMethod, customerPhone, billNumber',
  menu_items: 'id, name, category, isActive, isFavorite',
  categories: 'id, name',
  restaurant_profile: 'id',
  restaurant_settings: 'id',
  active_orders: 'id, status',
  stock_items: 'id, name, quantity',
  stock_transactions: 'id, stockItemId, timestamp, relatedBillId',
  kds_orders: 'id, status, timestamp, kotNumber',
  syncQueue: '++id, tableName, action, recordId, timestamp'
});

localDb.version(2).stores({
  customers: 'id, name, phone, timestamp',
  customer_transactions: 'id, customerId, timestamp, relatedBillId',
  expenses: 'id, category, timestamp, paymentMethod'
});

localDb.version(3).stores({
  carts: 'userId'  // Stores active cart per user; key = userId
});

localDb.version(4).stores({
  pos_customers: 'id, phone, name, lastVisit, visitCount, totalSpent, createdAt'
});

localDb.version(5).stores({
  print_queue: 'id, type, status, timestamp'
});

localDb.version(6).stores({
  self_orders: 'id, tableId, status'
});

localDb.version(7).stores({
  staff: 'id, name, role, phone, status',
  staff_attendance: 'id, staffId, date, status',
  staff_advances: 'id, staffId, date, type'
});

localDb.version(8).stores({
  counter_cash: 'id, date, timestamp, cashierName'
});

import { useLiveQuery as dexieUseLiveQuery } from 'dexie-react-hooks';

export function useLiveQuery<T>(
  querier: () => T | Promise<T>,
  deps: unknown[] = [],
  tableNames?: string | string[]
): T | undefined {
  const [tick, setTick] = useState(0);
  const tableKey = Array.isArray(tableNames) ? tableNames.join(',') : (tableNames || '');

  useEffect(() => {
    if (!tableKey) return;
    const onChanged = () => setTick(v => v + 1);

    // Determine target tables from stable key
    const targetTables: string[] = tableKey.split(',').filter(Boolean);

    targetTables.forEach(table => {
      let listeners = tableListeners.get(table);
      if (!listeners) {
        listeners = new Set();
        tableListeners.set(table, listeners);
      }
      listeners.add(onChanged);
    });

    return () => {
      targetTables.forEach(table => {
        const listeners = tableListeners.get(table);
        if (listeners) {
          listeners.delete(onChanged);
        }
      });
    };
  }, [tableKey]);

  return dexieUseLiveQuery(querier, [...deps, tick]);
}

