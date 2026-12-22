import { localDb } from './client';
import { db } from './hybridTable';
import { getLocalDateString } from '../types';

const TRANSIENT_TABLES = new Set(['syncQueue', 'print_queue', 'carts']);

const HYBRID_TABLE_MAP: Record<string, { toArray: () => Promise<any[]>; bulkPut: (rows: any[]) => Promise<void> }> = {
  bills: db.bills,
  menu_items: db.menuItems,
  categories: db.categories,
  restaurant_profile: db.restaurantProfile,
  restaurant_settings: db.restaurantSettings,
  active_orders: db.activeOrders,
  stock_items: db.stockItems,
  stock_transactions: db.stockTransactions,
  kds_orders: db.kdsOrders,
  customers: db.customers,
  customer_transactions: db.customerTransactions,
  expenses: db.expenses,
  pos_customers: db.posCustomers,
  staff: db.staff,
  staff_attendance: db.staffAttendance,
  staff_advances: db.staffAdvances,
  counter_cash: db.counterCash,
};

/**
 * Exports all POS data (both Dexie-cached and online-only tables when online) to a JSON backup file.
 */
export async function exportDbToJson(): Promise<void> {
  const backup: any = {
    app: 'siya-bill',
    version: import.meta.env.VITE_APP_VERSION || '0.0.1',
    schemaVersion: localDb.verno,
    timestamp: Date.now(),
    tables: {}
  };

  for (const table of localDb.tables) {
    const name = table.name;
    if (TRANSIENT_TABLES.has(name)) continue;

    const hybrid = HYBRID_TABLE_MAP[name];
    let records: any[] = [];
    if (hybrid && navigator.onLine) {
      try {
        records = await hybrid.toArray();
      } catch {
        records = await table.toArray();
      }
    } else {
      records = await table.toArray();
    }
    backup.tables[name] = records;
  }

  const jsonStr = JSON.stringify(backup, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  const dateStr = getLocalDateString();
  a.href = url;
  a.download = `siyabill_backup_${dateStr}.json`;
  document.body.appendChild(a);
  a.click();

  document.body.removeChild(a);
  // Defer revocation so Electron / Chromium finishes reading the Blob stream
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Non-destructively validates and restores records from a Siya Bill JSON backup file (upserts without wiping existing tables).
 */
export async function importDbFromJson(jsonContent: string): Promise<{ restoredTables: number; restoredRecords: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonContent);
  } catch {
    throw new Error('Invalid JSON backup file.');
  }

  if (!parsed || parsed.app !== 'siya-bill' || !parsed.tables || typeof parsed.tables !== 'object') {
    throw new Error('Unrecognized backup file format. Expected a Siya Bill JSON export.');
  }

  let restoredTables = 0;
  let restoredRecords = 0;

  for (const [tableName, rows] of Object.entries(parsed.tables)) {
    if (TRANSIENT_TABLES.has(tableName)) continue;
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const hybrid = HYBRID_TABLE_MAP[tableName];
    if (hybrid) {
      await hybrid.bulkPut(rows as any[]);
      restoredTables++;
      restoredRecords += rows.length;
    }
  }

  return { restoredTables, restoredRecords };
}
