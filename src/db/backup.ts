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

const MAX_BACKUP_CHARS = 50 * 1024 * 1024;
const MAX_ROWS_PER_TABLE = 25000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PROTECTED_PROFILE_FIELDS = new Set([
  'subscriptionStatus',
  'subscriptionPlan',
  'subscriptionExpiry',
  'licenseKey',
  'activationDate',
  'referredBy',
  'referralClaimed',
  'referredByRewardGranted',
  'restaurantCode',
  'subscription_status',
  'subscription_plan',
  'subscription_expiry',
  'license_key',
  'activation_date',
  'referred_by',
  'referral_claimed',
  'referred_by_reward_granted',
  'restaurant_code',
]);

function isPlainObject(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Non-destructively validates and restores records from a Siya Bill JSON backup file (upserts without wiping existing tables).
 */
export async function importDbFromJson(jsonContent: string): Promise<{ restoredTables: number; restoredRecords: number }> {
  if (typeof jsonContent !== 'string' || jsonContent.length > MAX_BACKUP_CHARS) {
    throw new Error('Backup file is invalid or exceeds the 50 MB limit.');
  }

  let parsed: any;
  let forbiddenKeyFound = false;
  try {
    parsed = JSON.parse(jsonContent, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) {
        forbiddenKeyFound = true;
        throw new Error(`Forbidden key "${key}" detected in backup file.`);
      }
      return value;
    });
  } catch {
    if (forbiddenKeyFound) {
      throw new Error('Backup file contains forbidden object keys and was rejected.');
    }
    throw new Error('Invalid JSON backup file.');
  }

  if (!isPlainObject(parsed) || parsed.app !== 'siya-bill' || !isPlainObject(parsed.tables)) {
    throw new Error('Unrecognized backup file format. Expected a Siya Bill JSON export.');
  }

  let restoredTables = 0;
  let restoredRecords = 0;

  for (const [tableName, rows] of Object.entries(parsed.tables)) {
    if (FORBIDDEN_KEYS.has(tableName) || TRANSIENT_TABLES.has(tableName)) continue;
    if (!Object.prototype.hasOwnProperty.call(HYBRID_TABLE_MAP, tableName)) continue;
    if (!Array.isArray(rows) || rows.length === 0) continue;

    if (rows.length > MAX_ROWS_PER_TABLE) {
      throw new Error(`Backup table "${tableName}" exceeds the maximum of ${MAX_ROWS_PER_TABLE} rows.`);
    }

    const sanitizedRows: Record<string, any>[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!isPlainObject(row)) {
        throw new Error(`Invalid record at index ${i} in backup table "${tableName}".`);
      }

      if (tableName === 'restaurant_profile') {
        const safeRow: Record<string, any> = {};
        for (const [field, val] of Object.entries(row)) {
          if (PROTECTED_PROFILE_FIELDS.has(field)) continue;
          safeRow[field] = val;
        }
        sanitizedRows.push(safeRow);
      } else {
        sanitizedRows.push(row);
      }
    }

    const hybrid = HYBRID_TABLE_MAP[tableName];
    await hybrid.bulkPut(sanitizedRows);
    restoredTables++;
    restoredRecords += sanitizedRows.length;
  }

  return { restoredTables, restoredRecords };
}
