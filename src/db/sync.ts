import { supabase } from '../supabase';
import { localDb, notifyGlobalChange, getUserId, locallyCreatedIds } from './client';
import { getTable, db, runWithJwtRefresh } from './hybridTable';
import { logger } from '../utils/logger';
import { handleCloudAutoPrint, startPrintQueueProcessor, stopPrintQueueProcessor } from './printQueue';

export const enqueueSync = async (_tableName: string, _action: 'put' | 'delete', _recordId: string, _recordData: Record<string, any> | null) => {
  // No-op in pure online mode
};

let currentSyncStatus: 'synced' | 'syncing' | 'offline' | 'error' = 'synced';
const syncStatusListeners = new Set<(status: 'synced' | 'syncing' | 'offline' | 'error') => void>();

export const getSyncStatus = (): 'synced' | 'syncing' | 'offline' | 'error' => {
  if (!navigator.onLine || !supabase) return 'offline';
  return currentSyncStatus;
};

export const setSyncStatus = (status: 'synced' | 'syncing' | 'offline' | 'error') => {
  currentSyncStatus = status;
  syncStatusListeners.forEach(fn => fn(status));
};

export const addSyncStatusListener = (callback: (status: 'synced' | 'syncing' | 'offline' | 'error') => void) => {
  syncStatusListeners.add(callback);
  callback(getSyncStatus());
  return () => {
    syncStatusListeners.delete(callback);
  };
};

export const processSyncQueue = async () => {
  // No-op in pure online mode
};

const activeTablePulls = new Map<string, Promise<boolean>>();
let activeFullPull: Promise<void> | null = null;
let initializedUserId: string | null = null;
let initInFlightUserId: string | null = null;
let lastSyncActivityAt = 0;

// Track Realtime channel health so fallback polling stays lightweight when Realtime is active
const subscribedChannels = new Set<string>();
const isRealtimeHealthy = (): boolean => realtimeSetup && subscribedChannels.size > 0;

export const pullTable = async (tableName: string, userId: string): Promise<boolean> => {
  if (!supabase || !userId) return false;

  const inflightKey = `${userId}:${tableName}`;
  const existingPull = activeTablePulls.get(inflightKey);
  if (existingPull) {
    return existingPull;
  }

  const runPull = async (): Promise<boolean> => {
  try {
    const tableMapping = getTable(tableName);
    if (!tableMapping || tableMapping.onlineOnly) return true;

    const largeTables = ['bills', 'stock_transactions', 'customer_transactions', 'expenses', 'kds_orders', 'staff_attendance', 'staff_advances'];
    const isLargeTable = largeTables.includes(tableName);

    const dexieTable = localDb.table(tableName);
    const localCount = await dexieTable.count();

    const lastSyncKey = `last_sync_${tableName}_${userId}`;
    // If local table has 0 records, do a full pull from Supabase regardless of lastSync
    const rawLastSync = (isLargeTable && localCount > 0) ? localStorage.getItem(lastSyncKey) : null;
    // Apply a 5-second safety overlap window so client clock skew cannot skip concurrent writes
    let lastSync: string | null = null;
    if (rawLastSync) {
      const parsedTs = Date.parse(rawLastSync);
      lastSync = Number.isFinite(parsedTs)
        ? new Date(Math.max(0, parsedTs - 5000)).toISOString()
        : rawLastSync;
    }
    const currentSyncTime = new Date().toISOString();

    let allRows: Record<string, any>[] = [];
    let from = 0;
    const limit = 1000;
    let hasError = false;

    while (true) {
      const { data, error } = await runWithJwtRefresh(() => {
        let query = supabase!.from(tableName).select('*').eq('app_user_id', userId);
        if (lastSync) {
          query = query.gt('updated_at', lastSync);
        }
        return query.order('updated_at', { ascending: true }).range(from, from + limit - 1);
      });
      if (error) {
        console.error(`[pullTable] Error pulling table ${tableName}:`, error);
        hasError = true;
        break;
      }
      if (data && data.length > 0) {
        allRows = allRows.concat(data);
        if (data.length < limit) break;
        from += limit;
      } else {
        break;
      }
    }

    if (hasError) {
      return false;
    }

    lastSyncActivityAt = Date.now();

    if (isLargeTable) {
      let maxUpdatedAt = lastSync;
      for (const row of allRows) {
        if (row.updated_at && (!maxUpdatedAt || row.updated_at > maxUpdatedAt)) {
          maxUpdatedAt = row.updated_at;
        }
      }
      localStorage.setItem(lastSyncKey, maxUpdatedAt || currentSyncTime);
    }

    if (allRows.length === 0) {
      if (!isLargeTable && tableName !== 'active_orders') {
        if (tableName !== 'restaurant_profile' && tableName !== 'restaurant_settings') {
          // Guard against wiping local data when active user session does not match userId
          let sessionOk = true;
          try {
            if (supabase && typeof supabase.auth?.getSession === 'function') {
              const { data: { session } } = await supabase.auth.getSession();
              if (session?.user?.id && session.user.id !== userId) sessionOk = false;
            }
          } catch (_) {}
          if (sessionOk) {
            await localDb.table(tableName).clear();
          }
        }
      }
      return true;
    }

    const records = allRows.map(r => tableMapping.fromRow(r));

    await localDb.transaction('rw', [dexieTable], async () => {
      if (records.length > 0) {
        const chunkSize = 200;
        for (let i = 0; i < records.length; i += chunkSize) {
          await dexieTable.bulkPut(records.slice(i, i + chunkSize));
        }
      }

      if (!isLargeTable) {
        const localItems = await dexieTable.toArray();
        const remoteIds = new Set(records.map(r => String(r.id)));

        for (const localItem of localItems) {
          if (tableName === 'active_orders' && typeof localItem.id === 'string') {
            await dexieTable.delete(localItem.id);
            continue;
          }
          const localId = String(localItem.id);
          if (!remoteIds.has(localId)) {
            if (tableName === 'restaurant_profile' || tableName === 'restaurant_settings') continue;
            if (localItem.id !== undefined) {
              await dexieTable.delete(localItem.id);
            }
          }
        }
      }
    });

    notifyGlobalChange(tableName);
    return true;
  } catch (err) {
    console.error(`[pullTable] Fatal error in table ${tableName}:`, err);
    return false;
  } finally {
    activeTablePulls.delete(inflightKey);
  }
  };

  const promise = runPull();
  activeTablePulls.set(inflightKey, promise);
  return promise;
};

// ── Staff Local-to-Cloud Sync Helper ──────────────────────────────────────────

export const syncLocalStaffToSupabase = async (userId?: string) => {
  const uid = userId || getUserId();
  if (!supabase || !uid || !navigator.onLine) return;
  try {
    // 1. Staff Directory
    const localStaff = await localDb.table('staff').toArray();
    if (localStaff.length > 0) {
      const rows = localStaff.map(s => db.staff.toRow(s, uid));
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from('staff').upsert(rows, { onConflict: 'app_user_id,id' })
      );
      if (error) {
        logger.error('[syncLocalStaffToSupabase] Error uploading staff:', error);
      }
    }

    // 2. Staff Attendance
    const localAtt = await localDb.table('staff_attendance').toArray();
    if (localAtt.length > 0) {
      const rows = localAtt.map(a => db.staffAttendance.toRow(a, uid));
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error } = await runWithJwtRefresh(() =>
          supabase!.from('staff_attendance').upsert(chunk, { onConflict: 'app_user_id,id' })
        );
        if (error) {
          logger.error('[syncLocalStaffToSupabase] Error uploading attendance chunk:', error);
        }
      }
    }

    // 3. Staff Advances
    const localAdv = await localDb.table('staff_advances').toArray();
    if (localAdv.length > 0) {
      const rows = localAdv.map(v => db.staffAdvances.toRow(v, uid));
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error } = await runWithJwtRefresh(() =>
          supabase!.from('staff_advances').upsert(chunk, { onConflict: 'app_user_id,id' })
        );
        if (error) {
          logger.error('[syncLocalStaffToSupabase] Error uploading advances chunk:', error);
        }
      }
    }
    notifyGlobalChange('staff');
    notifyGlobalChange('staff_attendance');
    notifyGlobalChange('staff_advances');
    logger.log('[DB] Local staff data synchronized with Supabase successfully.');
  } catch (err) {
    console.error('[syncLocalStaffToSupabase] Unexpected error:', err);
  }
};

export const pullFromSupabase = async (skipTables: string[] = []) => {
  if (!supabase || !navigator.onLine) return;
  const userId = getUserId();
  if (!userId) return;

  if (activeFullPull) {
    return activeFullPull;
  }

  const tables = [
    'restaurant_profile',
    'restaurant_settings',
    'categories',
    'menu_items',
    'active_orders',
    'stock_items',
    'stock_transactions',
    'kds_orders',
    'bills',
    'customers',
    'customer_transactions',
    'expenses',
    'pos_customers',
    'staff',
    'staff_attendance',
    'staff_advances'
  ].filter(t => !skipTables.includes(t));

  activeFullPull = (async () => {
    try {
      for (const tableName of tables) {
        if (!navigator.onLine) break;
        await pullTable(tableName, userId);
      }
    } finally {
      activeFullPull = null;
    }
  })();

  return activeFullPull;
};

let pullTimeout: ReturnType<typeof setTimeout> | null = null;
export const triggerPull = (forceFull: boolean = false) => {
  if (forceFull) {
    const userId = getUserId();
    if (userId) {
      Object.keys(localStorage)
        .filter(k => k.startsWith('last_sync_'))
        .forEach(k => localStorage.removeItem(k));
    }
  }
  if (pullTimeout) clearTimeout(pullTimeout);
  pullTimeout = setTimeout(() => { pullFromSupabase(); }, 300);
};

export const triggerSync = () => {
  // No-op in pure online mode
};

// Adaptive polling configuration: longer interval when Realtime is healthy, exponential backoff on failures
export const POLL_INTERVAL_REALTIME_MS = 3 * 60 * 1000; // 3 minutes fallback when Realtime is active
export const POLL_INTERVAL_FALLBACK_MS = 60 * 1000;     // 60 seconds when Realtime is disconnected
export const MAX_POLL_BACKOFF_MS = 10 * 60 * 1000;      // Cap backoff at 10 minutes
const VISIBILITY_RESYNC_STALE_MS = 60 * 1000;

export const computeNextPollDelayMs = (realtimeHealthy: boolean, consecutiveErrors: number): number => {
  const base = realtimeHealthy ? POLL_INTERVAL_REALTIME_MS : POLL_INTERVAL_FALLBACK_MS;
  if (consecutiveErrors <= 0) return base;
  return Math.min(MAX_POLL_BACKOFF_MS, base * Math.pow(2, Math.min(consecutiveErrors, 4)));
};

let autoPollTimeout: ReturnType<typeof setTimeout> | null = null;
let autoPollUserId: string | null = null;
let isAutoPolling = false;
let consecutivePollErrors = 0;
let autoPollCycle = 0;
let visibilityListener: (() => void) | null = null;

const runCriticalPoll = async (userId: string, includeFullTables: boolean): Promise<boolean> => {
  if (!navigator.onLine || !supabase || isAutoPolling) return true;
  isAutoPolling = true;
  try {
    // bills & customer_transactions use incremental updated_at sync;
    // customers & active_orders pull full table so run them less frequently when Realtime is healthy
    const tablesToPull = includeFullTables
      ? ['bills', 'customers', 'customer_transactions', 'active_orders']
      : ['bills', 'customer_transactions'];

    let allSucceeded = true;
    for (const table of tablesToPull) {
      if (!navigator.onLine) break;
      const ok = await pullTable(table, userId);
      if (!ok) {
        allSucceeded = false;
        // Stop immediately on error so we don't keep hitting an unhealthy/restarting PostgREST instance
        break;
      }
    }
    return allSucceeded;
  } catch (err) {
    logger.warn('[AutoPoll] Pull failed silently:', err);
    return false;
  } finally {
    isAutoPolling = false;
  }
};

const scheduleNextAutoPoll = () => {
  if (!autoPollUserId || !supabase) return;
  if (autoPollTimeout) clearTimeout(autoPollTimeout);

  const delay = computeNextPollDelayMs(isRealtimeHealthy(), consecutivePollErrors);
  autoPollTimeout = setTimeout(async () => {
    const uid = autoPollUserId;
    if (!uid || !supabase) return;

    // Skip polling while tab is hidden to avoid background API load
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      scheduleNextAutoPoll();
      return;
    }

    autoPollCycle++;
    const includeFullTables = !isRealtimeHealthy() || autoPollCycle % 2 === 0;
    const ok = await runCriticalPoll(uid, includeFullTables);
    consecutivePollErrors = ok ? 0 : consecutivePollErrors + 1;
    scheduleNextAutoPoll();
  }, delay);
};

export const startAutoPoll = (userId: string) => {
  if (!supabase || !userId) return;
  if (autoPollUserId === userId && autoPollTimeout) return; // Already running for this user

  stopAutoPoll();
  autoPollUserId = userId;
  consecutivePollErrors = 0;
  autoPollCycle = 0;

  if (typeof document !== 'undefined') {
    visibilityListener = () => {
      if (document.visibilityState === 'visible' && autoPollUserId) {
        const elapsed = Date.now() - lastSyncActivityAt;
        if (elapsed >= VISIBILITY_RESYNC_STALE_MS && navigator.onLine) {
          runCriticalPoll(autoPollUserId, true).then(ok => {
            consecutivePollErrors = ok ? 0 : consecutivePollErrors + 1;
          });
        }
      }
    };
    document.addEventListener('visibilitychange', visibilityListener);
  }

  scheduleNextAutoPoll();
  logger.log('[AutoPoll] Started adaptive polling for userId:', userId);
};

export const stopAutoPoll = () => {
  if (autoPollTimeout) {
    clearTimeout(autoPollTimeout);
    autoPollTimeout = null;
  }
  if (visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityListener);
    visibilityListener = null;
  }
  if (autoPollUserId) {
    autoPollUserId = null;
    consecutivePollErrors = 0;
    logger.log('[AutoPoll] Stopped');
  }
};

// ── Supabase Realtime (live updates from other devices) ───────────────────────

let realtimeSetup = false;
export const setupRealtime = (userId: string) => {
  if (!supabase || realtimeSetup || !userId) return;
  realtimeSetup = true;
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
    'self_orders',
    'staff',
    'staff_attendance',
    'staff_advances',
    'counter_cash'
  ];
  tables.forEach(table => {
    supabase!.channel(`rt_${table}`)
      .on('postgres_changes' as 'postgres_changes', { event: '*', schema: 'public', table, filter: `app_user_id=eq.${userId}` }, async (payload: { eventType: string; new: Record<string, any>; old: Record<string, any> }) => {
        try {
          const tableMapping = getTable(table);
          if (!tableMapping) return;

          if (tableMapping.onlineOnly) {
            notifyGlobalChange(table);
            return;
          }

          const dexieTable = localDb.table(table);
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const localRecord = tableMapping.fromRow(payload.new);
            
            const isInsert = payload.eventType === 'INSERT';
            let isNewFromOtherDevice = false;
            if (isInsert && (table === 'bills' || table === 'kds_orders')) {
              const recordId = String(localRecord.id);
              const existing = await dexieTable.get(recordId);
              const isCloudPrintReceivingEnabled = localStorage.getItem('enableCloudPrintReceiving') !== 'false';
              if (
                !existing &&
                !locallyCreatedIds.has(recordId) &&
                !String(recordId).endsWith('-nocp') &&
                (localRecord as any)?.data?.shouldPrint !== false &&
                isCloudPrintReceivingEnabled
              ) {
                isNewFromOtherDevice = true;
              }
            }

            if (table === 'active_orders') {
              localRecord.id = Number(localRecord.id);
              await dexieTable.delete(String(localRecord.id));
              try {
                const saved = localStorage.getItem(`table_discount_meta_${localRecord.id}`);
                if (saved) {
                  const parsed = JSON.parse(saved);
                  if (parsed.discountAmount) {
                    (localRecord as any).discountAmount = parsed.discountAmount;
                    (localRecord as any).discountType = parsed.discountType;
                    (localRecord as any).discountReason = parsed.discountReason;
                  }
                }
              } catch (_) {}
            }

            await dexieTable.put(localRecord);
            notifyGlobalChange(table);

            if (isNewFromOtherDevice && (window as unknown as { electronAPI?: unknown }).electronAPI) {
              handleCloudAutoPrint(table, localRecord);
            }
          } else if (payload.eventType === 'DELETE') {
            const oldId = payload.old?.id;
            if (oldId !== undefined && oldId !== null && table !== 'restaurant_profile' && table !== 'restaurant_settings') {
              if (table === 'active_orders') {
                const numId = Number(oldId);
                await dexieTable.delete(numId);
                await dexieTable.delete(String(oldId));
              } else {
                await dexieTable.delete(oldId);
              }
              notifyGlobalChange(table);
            }
          }
        } catch (err) {
          console.error(`[Realtime] Error applying change to table ${table}:`, err);
        }
      })
      .subscribe((status: string) => {
        if (status === 'SUBSCRIBED') {
          subscribedChannels.add(table);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          subscribedChannels.delete(table);
        }
      });
  });
  logger.log('[Realtime] Subscriptions started for', userId);
};

export const cleanupRealtime = async () => {
  if (supabase) {
    try {
      await supabase.removeAllChannels();
    } catch (e) {
      console.error('[Realtime] Cleanup failed:', e);
    }
  }
  realtimeSetup = false;
  subscribedChannels.clear();
  initializedUserId = null;
  initInFlightUserId = null;
  stopAutoPoll(); // Also stop the background polling
  stopPrintQueueProcessor();
  logger.log('[Realtime] Subscriptions cleaned up');
};

if (supabase) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      cleanupRealtime();
    }
  });
}

// ── initDb ────────────────────────────────────────────────────────────────────

export const initDb = async () => {
  const userId = getUserId();
  if (!userId || !supabase) return;

  if (initializedUserId === userId || initInFlightUserId === userId) {
    return;
  }
  initInFlightUserId = userId;

  try {
    setupRealtime(userId);
    startAutoPoll(userId); // Adaptive fallback polling for cross-device sync
    startPrintQueueProcessor();

    // Priority pull profile, settings, and active_orders so Dine-In tables are immediately ready
    let activeOrdersPulled = false;
    if (navigator.onLine) {
      try {
        await pullTable('restaurant_profile', userId);
        await pullTable('restaurant_settings', userId);
        activeOrdersPulled = await pullTable('active_orders', userId);
      } catch (e) {
        console.error('[DB] Priority sync failed:', e);
      }
      // Trigger pull for remaining tables in the background (skip already-pulled priority tables)
      pullFromSupabase(['restaurant_profile', 'restaurant_settings', 'active_orders']);
    }

  // Check if local Dexie data migration to Supabase is needed (user-scoped while honoring legacy flag)
  const scopedMigrationKey = `dexie_migrated_to_supabase_v3_${userId}`;
  const migrated = localStorage.getItem(scopedMigrationKey) || localStorage.getItem('dexie_migrated_to_supabase_v3');
  if (!migrated) {
    try {
      logger.log('[DB] Checking for local Dexie database to migrate...');
      const Dexie = (await import('dexie')).default;
      const dexieExists = await Dexie.exists('RestaurantPOS');
      if (dexieExists) {
        logger.log('[DB] Local Dexie database found! Initializing data migration...');
        const localDb = new Dexie('RestaurantPOS');
        localDb.version(1).stores({
          menuItems: 'id, name, category, isFavorite',
          categories: 'id, name',
          bills: 'id, tableId, timestamp, billNumber, customerPhone',
          settings: 'id',
          activeOrders: 'id, status',
          stockItems: 'id, name',
          stockTransactions: 'id, stockItemId, timestamp, relatedBillId',
          kdsOrders: 'id, tableOrType, timestamp, status, kotNumber',
        });
        await localDb.open();
        
        logger.log('[DB] Local database open. Migrating schemas to Supabase...');

        // 1. Settings (Migration mapping from old Dexie format to separated tables)
        const localSettings = await localDb.table('settings').toArray();
        if (localSettings.length > 0) {
          logger.log('[DB] Migrating settings:', localSettings.length);
          for (const s of localSettings) {
            await db.restaurantProfile.put({
              id: s.id,
              restaurantName: s.restaurantName,
              phone: s.phone,
              email: s.email,
              address: s.address,
              gstNumber: s.gstNumber || '',
              fssaiNumber: s.fssaiNumber || '',
              restaurantCode: s.restaurantCode,
              upiId: s.upiId,
              upiEnabled: s.upiEnabled,
              thankYouMessage: s.thankYouMessage,
              gstPercentage: s.gstPercentage || 0,
              subscriptionStatus: s.subscriptionStatus,
              subscriptionPlan: s.subscriptionPlan,
              subscriptionExpiry: s.subscriptionExpiry,
              licenseKey: s.licenseKey,
              activationDate: s.activationDate,
              referredByRewardGranted: s.referredByRewardGranted
            });
            await db.restaurantSettings.put({
              id: s.id,
              billSequence: s.billSequence || 1,
              kotSequence: s.kotSequence,
              lastKotDate: s.lastKotDate,
              printPhone: s.printPhone,
              printEmail: s.printEmail,
              printAddress: s.printAddress,
              printFssai: s.printFssai,
              printGst: s.printGst,
              printThankYou: s.printThankYou,
              printQrCode: s.printQrCode,
              baudRate: s.baudRate,
              printerWidth: s.printerWidth,
              printerMode: s.printerMode
            });
          }
        }

        // 2. Categories
        const localCategories = await localDb.table('categories').toArray();
        if (localCategories.length > 0) {
          logger.log('[DB] Migrating categories:', localCategories.length);
          await db.categories.bulkPut(localCategories);
        }

        // 3. Menu Items
        const localMenuItems = await localDb.table('menuItems').toArray();
        if (localMenuItems.length > 0) {
          logger.log('[DB] Migrating menu items:', localMenuItems.length);
          await db.menuItems.bulkPut(localMenuItems);
        }

        // 4. Bills
        const localBills = await localDb.table('bills').toArray();
        if (localBills.length > 0) {
          logger.log('[DB] Migrating bills:', localBills.length);
          await db.bills.bulkPut(localBills);
        }

        // 5. Stock Items
        const localStockItems = await localDb.table('stockItems').toArray();
        if (localStockItems.length > 0) {
          logger.log('[DB] Migrating stock items:', localStockItems.length);
          await db.stockItems.bulkPut(localStockItems);
        }

        // 6. Stock Transactions
        const localStockTransactions = await localDb.table('stockTransactions').toArray();
        if (localStockTransactions.length > 0) {
          logger.log('[DB] Migrating stock transactions:', localStockTransactions.length);
          await db.stockTransactions.bulkPut(localStockTransactions);
        }

        // 7. KDS Orders
        const localKdsOrders = await localDb.table('kdsOrders').toArray();
        if (localKdsOrders.length > 0) {
          logger.log('[DB] Migrating KDS orders:', localKdsOrders.length);
          await db.kdsOrders.bulkPut(localKdsOrders);
        }

        await localDb.close();
        logger.log('[DB] Local data successfully migrated to Supabase!');
      } else {
        logger.log('[DB] No local database found to migrate. Fresh install or already migrated.');
      }
      localStorage.setItem(scopedMigrationKey, 'true');
      localStorage.setItem('dexie_migrated_to_supabase_v3', 'true');
    } catch (err) {
      console.error('[DB] Migration failed:', err);
    }
  }

  // Create default records if not exists on Supabase
  const existingProfile = await db.restaurantProfile.get('global');
  if (!existingProfile || !existingProfile.restaurantCode) {
    let rName = existingProfile?.restaurantName || '';
    let rPhone = existingProfile?.phone || '';
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.user_metadata && !existingProfile) {
        rName = user.user_metadata.restaurant_name || '';
        rPhone = user.user_metadata.phone || '';
      }
    } catch (e) {}

    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = 'RES-';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    await db.restaurantProfile.put({ 
      ...(existingProfile || {}),
      id: 'global', 
      restaurantName: rName,
      phone: rPhone,
      gstNumber: existingProfile?.gstNumber || '', 
      fssaiNumber: existingProfile?.fssaiNumber || '', 
      restaurantCode: existingProfile?.restaurantCode || code, 
      gstPercentage: existingProfile?.gstPercentage || 0 
    });
  }

  const existingSettings = await db.restaurantSettings.get('global');
  if (!existingSettings) {
    await db.restaurantSettings.put({
      id: 'global',
      billSequence: 1,
      baudRate: 9600,
      printerWidth: 32,
      printerMode: 'single',
      categoryLayout: 'sidebar'
    });
  }

  // Create 20 tables ONLY after active_orders pull succeeded (when online) so transient failures never wipe live tables
  if (!navigator.onLine || activeOrdersPulled) {
    try {
      const tablesCount = await db.activeOrders.count();
      if (tablesCount < 20 && (activeOrdersPulled || tablesCount === 0)) {
        const existingTables = await db.activeOrders.toArray();
        const existingIds = new Set(existingTables.map(t => t.id));
        const newOrders = [];
        for (let i = 1; i <= 20; i++) {
          if (!existingIds.has(i)) newOrders.push({ id: i, status: 'available' as const, orders: [] });
        }
        if (newOrders.length > 0) await db.activeOrders.bulkPut(newOrders);
      }
    } catch (e) {
      logger.error('[DB] Failed to ensure default tables:', e);
    }
  } else {
    logger.warn('[DB] Skipping default table creation because active_orders pull did not succeed.');
  }

    logger.log('[DB] Supabase online database ready for:', userId);
    if (activeOrdersPulled || !navigator.onLine) {
      initializedUserId = userId;
    }
  } finally {
    initInFlightUserId = null;
  }
};
