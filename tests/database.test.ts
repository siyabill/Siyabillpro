/**
 * Database Layer & Production Integrity Unit Tests
 * Imports and verifies REAL production exports from src/db/client, src/types, and src/db/customers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { OrderItem } from '../src/types';

// Stateful in-memory table mocks hoisted safely for vi.mock factories
const { txRows, customerRows, billRows, deletedTxIds } = vi.hoisted(() => ({
  txRows: [] as any[],
  customerRows: [] as any[],
  billRows: [] as any[],
  deletedTxIds: [] as string[],
}));

vi.mock('dexie', () => {
  class MockDexie {
    static liveQuery = vi.fn();
    version = vi.fn().mockReturnThis();
    stores = vi.fn().mockReturnThis();
    open = vi.fn().mockResolvedValue(undefined);
    constructor(_name?: string) {}
  }
  return { default: MockDexie };
});

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: vi.fn(),
}));

vi.mock('../src/supabase', () => ({
  supabase: null,
  isSupabaseConfigured: vi.fn(() => false),
}));

vi.mock('../src/db/sync', () => ({
  enqueueSync: vi.fn(),
  runWithJwtRefresh: vi.fn((fn: any) => fn()),
}));

vi.mock('../src/db/hybridTable', () => {
  const makeWhere = (rows: any[]) => (field: string) => ({
    equals: (val: any) => ({
      toArray: vi.fn(async () => rows.filter((r) => r[field] === val)),
      first: vi.fn(async () => rows.find((r) => r[field] === val)),
    }),
  });

  return {
    db: {
      customerTransactions: {
        toArray: vi.fn(async () => [...txRows]),
        where: makeWhere(txRows),
        delete: vi.fn(async (id: string) => {
          deletedTxIds.push(id);
          const idx = txRows.findIndex((r) => r.id === id);
          if (idx !== -1) txRows.splice(idx, 1);
        }),
        bulkDelete: vi.fn(async (ids: string[]) => {
          deletedTxIds.push(...ids);
          for (const id of ids) {
            const idx = txRows.findIndex((r) => r.id === id);
            if (idx !== -1) txRows.splice(idx, 1);
          }
        }),
        update: vi.fn(async (id: string, patch: any) => {
          const idx = txRows.findIndex((r) => r.id === id);
          if (idx !== -1) txRows[idx] = { ...txRows[idx], ...patch };
        }),
      },
      customers: {
        get: vi.fn(async (id: string) => customerRows.find((c) => c.id === id)),
        update: vi.fn(async (id: string, patch: any) => {
          const idx = customerRows.findIndex((c) => c.id === id);
          if (idx !== -1) customerRows[idx] = { ...customerRows[idx], ...patch };
        }),
      },
      bills: {
        get: vi.fn(async (id: string) => billRows.find((b) => b.id === id)),
      },
    },
  };
});

import { rescueBillItems, LocalIdCache } from '../src/db/client';
import { deduplicateCustomerTransactions } from '../src/db/customers';
import { getLocalDateString } from '../src/types';

describe('🛒 Production rescueBillItems (src/db/client.ts)', () => {
  const makeItem = (id: string, name: string, qty: number, price = 100): OrderItem => ({
    menuItem: { id, name, price, category: 'Food', isActive: true },
    quantity: qty,
  });

  it('returns empty array on empty or null bill items', () => {
    expect(rescueBillItems({ items: [] })).toEqual([]);
    expect(rescueBillItems({})).toEqual([]);
    expect(rescueBillItems({ items: null })).toEqual([]);
  });

  it('merges duplicate items sharing same id, name, and unit price', () => {
    const bill = {
      items: [makeItem('1', 'Paneer', 2, 200), makeItem('1', 'Paneer', 3, 200)],
    };
    const result = rescueBillItems(bill);
    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(5);
  });

  it('does NOT collapse variants or items with same base id/name when price differs', () => {
    const bill = {
      items: [makeItem('1', 'Paneer', 1, 150), makeItem('1', 'Paneer', 2, 260)],
    };
    const result = rescueBillItems(bill);
    expect(result).toHaveLength(2);
  });

  it('preserves zero quantity instead of coercing 0 to 1', () => {
    const bill = {
      items: [makeItem('1', 'Soup', 0, 90), makeItem('1', 'Soup', 2, 90)],
    };
    const result = rescueBillItems(bill);
    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(2);
  });

  it('falls back to bill.data.items and sums printedQuantity', () => {
    const bill = {
      items: [],
      data: {
        items: [
          { menuItem: { id: '1', name: 'Dal', price: 50, category: 'Food', isActive: true }, quantity: 2, printedQuantity: 1 },
          { menuItem: { id: '1', name: 'Dal', price: 50, category: 'Food', isActive: true }, quantity: 1, printedQuantity: 1 },
        ],
      },
    };
    const result = rescueBillItems(bill);
    expect(result).toHaveLength(1);
    expect(result[0].quantity).toBe(3);
    expect(result[0].printedQuantity).toBe(2);
  });
});

describe('💾 Production LocalIdCache (src/db/client.ts)', () => {
  let cache: LocalIdCache;

  beforeEach(() => {
    cache = new LocalIdCache();
  });

  it('tracks string and number IDs uniquely without inflating size', () => {
    cache.add('bill-001');
    cache.add('bill-001');
    cache.add(42);
    expect(cache.has('bill-001')).toBe(true);
    expect(cache.has('42')).toBe(true);
    expect(cache.has(42)).toBe(true);
    expect(cache.has('missing')).toBe(false);
    expect(cache.size).toBe(2);
  });

  it('evicts oldest entry cleanly when exceeding 200 items (FIFO)', () => {
    cache.add('first-item');
    for (let i = 0; i < 200; i++) {
      cache.add(`item-${i}`);
    }
    expect(cache.size).toBe(200);
    expect(cache.has('first-item')).toBe(false);
    expect(cache.has('item-199')).toBe(true);
  });
});

describe('📅 Production getLocalDateString (src/types.ts)', () => {
  it('formats dates as local YYYY-MM-DD with zero padding', () => {
    expect(getLocalDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(getLocalDateString(new Date(2026, 2, 1))).toBe('2026-03-01');
    expect(getLocalDateString(new Date(2026, 11, 31))).toBe('2026-12-31');
    expect(getLocalDateString()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('🧾 Production deduplicateCustomerTransactions (src/db/customers.ts)', () => {
  beforeEach(() => {
    txRows.length = 0;
    customerRows.length = 0;
    billRows.length = 0;
    deletedTxIds.length = 0;
  });

  it('removes duplicate credit rows for same customer + relatedBillId while keeping same-minute payments intact', async () => {
    customerRows.push({ id: 'cust-1', name: 'Ravi', phone: '9876543210', balance: 500 });
    txRows.push(
      { id: 'tx-c1', customerId: 'cust-1', type: 'credit', amount: 500, relatedBillId: 'bill-1', timestamp: 1725780000000 },
      { id: 'tx-c2', customerId: 'cust-1', type: 'credit', amount: 500, relatedBillId: 'bill-1', timestamp: 1725780005000 },
      // Two legitimate same-minute payments of identical ₹100 amount (e.g. Cash + UPI)
      { id: 'tx-p1', customerId: 'cust-1', type: 'payment', amount: 100, note: 'Cash', timestamp: 1725780060000 },
      { id: 'tx-p2', customerId: 'cust-1', type: 'payment', amount: 100, note: 'UPI', timestamp: 1725780065000 }
    );

    await deduplicateCustomerTransactions('cust-1');

    // Only the duplicate credit tx-c2 may be removed; both payment rows MUST survive!
    expect(deletedTxIds).toEqual(['tx-c2']);
    expect(txRows.map((r) => r.id)).toEqual(['tx-c1', 'tx-p1', 'tx-p2']);
  });
});
