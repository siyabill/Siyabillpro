// ── Types and Interfaces ──────────────────────────────────────────────────────
export * from './db/types';

// ── Database Client, Schema & LiveQuery ────────────────────────────────────────
export {
  localDb,
  locallyCreatedIds,
  rescueBillItems,
  notifyGlobalChange,
  getUserId,
  useLiveQuery
} from './db/client';

export { supabase } from './supabase';

// ── Supabase & IndexedDB Synchronizer ─────────────────────────────────────────
export {
  getSyncStatus,
  setSyncStatus,
  addSyncStatusListener,
  pullTable,
  pullFromSupabase,
  triggerPull,
  startAutoPoll,
  stopAutoPoll,
  setupRealtime,
  cleanupRealtime,
  initDb
} from './db/sync';

// ── HybridTable Dexie-Supabase Gateway ────────────────────────────────────────
export {
  db,
  getDatabase,
  getTable,
  HybridTable
} from './db/hybridTable';

// ── Customer Operations ───────────────────────────────────────────────────────
export {
  DEFAULT_CUSTOMER_CREDIT_LIMIT,
  resolveCustomerCreditLimit,
  normalizePhone,
  getPosCustomerByPhone,
  upsertPosCustomer,
  mergeDuplicateCustomers,
  deduplicateCustomerTransactions,
  getCreditAmountForBill,
  checkCustomerCreditLimit,
  updateCustomerCreditLimit,
  recordCustomerCredit,
  recordCustomerPayment,
  searchCustomersUnified,
  findCustomerByPhone
} from './db/customers';
export type { CustomerSearchResult } from './db/customers';

// ── Print Queue Relay ─────────────────────────────────────────────────────────
export {
  enqueuePrintJob,
  processPrintQueue,
  startPrintQueueProcessor,
  stopPrintQueueProcessor,
  handleCloudAutoPrint
} from './db/printQueue';

// ── Database Business Transactions ────────────────────────────────────────────
export {
  getNextBillNumber,
  getNextKotNumber,
  settleBillAtomic,
  deductStockForBill,
  revertStockForBill,
  revertCustomerCreditForBill,
  cancelBill,
  clearAllLocalTables
} from './db/operations';
export type { SettleBillAtomicInput, SettleBillAtomicResult } from './db/operations';

// Helper re-export
export { getLocalDateString } from './types';

// ── Database Backup & Restore Operations ──────────────────────────────────────
export {
  exportDbToJson,
  importDbFromJson
} from './db/backup';
