import Dexie from 'dexie';
import { supabase } from '../supabase';
import { localDb, notifyGlobalChange, getUserId, locallyCreatedIds } from './client';
import { Table } from '../types';
import {
  BaseDBRecord,
  DBMenuItem,
  DBCategory,
  DBBill,
  DBRestaurantProfile,
  DBRestaurantSettings,
  DBStockTransaction,
  DBStockItem,
  DBKdsOrder,
  DBCustomer,
  DBCustomerTransaction,
  DBPosCustomer,
  DBExpense,
  DBSelfOrder,
  DBStaff,
  DBStaffAttendance,
  DBStaffAdvance,
  DBCounterCash
} from './types';

let refreshSessionInFlight: Promise<boolean> | null = null;

export const isJwtExpiredError = (error: any): boolean => {
  if (!error) return false;
  const msg = String(error.message || error.error_description || '').toLowerCase();
  const code = String(error.code || '').toUpperCase();
  return (
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    code === 'PGRST301' ||
    code === 'PGRST303' ||
    error.status === 401
  );
};

export const tryRefreshSupabaseSession = async (): Promise<boolean> => {
  if (!supabase || !navigator.onLine) return false;
  if (refreshSessionInFlight) return refreshSessionInFlight;

  refreshSessionInFlight = (async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      return !error && Boolean(data?.session);
    } catch {
      return false;
    } finally {
      refreshSessionInFlight = null;
    }
  })();

  return refreshSessionInFlight;
};

export async function runWithJwtRefresh<TResult extends { error: any }>(
  operation: () => PromiseLike<TResult>
): Promise<TResult> {
  const first = await operation();
  if (first.error && isJwtExpiredError(first.error)) {
    const refreshed = await tryRefreshSupabaseSession();
    if (refreshed) {
      return await operation();
    }
  }
  return first;
}

export class HybridTable<T extends BaseDBRecord> {
  public dexieTable: Dexie.Table<T, string | number>;

  constructor(
    private tableName: string,
    public toRow: (record: T, userId: string) => Record<string, any>,
    public fromRow: (row: Record<string, any>) => T,
    public onlineOnly: boolean = false
  ) {
    this.dexieTable = localDb.table(tableName);
  }

  async toArray(): Promise<T[]> {
    if (this.onlineOnly) {
      if (!supabase || !navigator.onLine) {
        try {
          return await this.dexieTable.toArray();
        } catch (_) {
          return [];
        }
      }
      const userId = getUserId();
      if (!userId) return [];

      let allRows: Record<string, any>[] = [];
      let from = 0;
      const limit = 1000;
      let hasError = false;

      while (true) {
        const { data, error } = await runWithJwtRefresh(() =>
          supabase!
            .from(this.tableName)
            .select('*')
            .eq('app_user_id', userId)
            .range(from, from + limit - 1)
        );

        if (error) {
          console.error(`[HybridTable.toArray] Error fetching ${this.tableName}:`, error);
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
        try {
          return await this.dexieTable.toArray();
        } catch (_) {
          return [];
        }
      }

      if (allRows.length === 0) {
        try {
          await this.dexieTable.clear();
        } catch (_) {}
        return [];
      }

      const records = allRows.map(r => this.fromRow(r));
      try {
        await this.dexieTable.clear();
        await this.dexieTable.bulkPut(records);
      } catch (_) {}
      return records;
    }
    const raw = await this.dexieTable.toArray();
    if (this.tableName === 'active_orders') {
      const tableMap = new Map<number, T>();
      const stringKeysToDelete: string[] = [];

      for (const item of raw) {
        const numId = Number(item.id);
        if (typeof (item as any).id === 'string') {
          stringKeysToDelete.push((item as any).id);
        }
        const existing = tableMap.get(numId);
        const discMeta = getSavedDiscountMeta(numId);
        const itemWithDiscount = {
          ...item,
          id: numId,
          discountAmount: (item as any).discountAmount || discMeta.discountAmount,
          discountType: (item as any).discountType || discMeta.discountType,
        };
        if (!existing) {
          tableMap.set(numId, itemWithDiscount);
        } else {
          // If one is occupied or has orders, prefer it
          const existingOrders = (existing as any).orders?.length || 0;
          const currentOrders = (item as any).orders?.length || 0;
          if (currentOrders > existingOrders || (item as any).status === 'occupied') {
            tableMap.set(numId, itemWithDiscount);
          }
        }
      }

      if (stringKeysToDelete.length > 0) {
        const recordsToEnsure = Array.from(tableMap.values());
        Promise.all([
          ...recordsToEnsure.map(rec => this.dexieTable.put(rec)),
          ...stringKeysToDelete.map(k => this.dexieTable.delete(k)),
        ]).catch(() => {});
      }

      return Array.from(tableMap.values());
    }
    return raw;
  }

  async queryDateRange(startMs: number, endMs: number): Promise<T[]> {
    if (this.onlineOnly) {
      if (!supabase || !navigator.onLine) {
        try {
          return await this.dexieTable.where('timestamp').between(startMs, endMs, true, true).toArray();
        } catch {
          return [];
        }
      }
      const userId = getUserId();
      if (!userId) return [];

      let allRows: Record<string, any>[] = [];
      let from = 0;
      const limit = 1000;
      while (true) {
        const { data, error } = await runWithJwtRefresh(() =>
          supabase!
            .from(this.tableName)
            .select('*')
            .eq('app_user_id', userId)
            .gte('timestamp', startMs)
            .lte('timestamp', endMs)
            .order('timestamp', { ascending: false })
            .range(from, from + limit - 1)
        );

        if (error) {
          console.error(`[HybridTable.queryDateRange] Error:`, error);
          return [];
        }
        if (data && data.length > 0) {
          allRows = allRows.concat(data);
          if (data.length < limit) break;
          from += limit;
        } else {
          break;
        }
      }

      return allRows.map(r => this.fromRow(r));
    }

    return await this.dexieTable
      .where('timestamp')
      .between(startMs, endMs, true, true)
      .toArray();
  }

  async get(id: string | number): Promise<T | null> {
    if (this.onlineOnly) {
      if (!supabase || !navigator.onLine) {
        return (await this.dexieTable.get(id).catch(() => undefined)) || null;
      }
      const userId = getUserId();
      if (!userId) return null;
      const { data, error } = await runWithJwtRefresh(() =>
        supabase!
          .from(this.tableName)
          .select('*')
          .eq('app_user_id', userId)
          .eq('id', String(id))
          .maybeSingle()
      );
      if (error) {
        console.error(`[HybridTable.get] Error fetching ${this.tableName} ${id}:`, error);
        return null;
      }
      return data ? this.fromRow(data) : null;
    }
    const record = await this.dexieTable.get(id);
    return record || null;
  }

  private validateRecord(record: Partial<T>) {
    if (this.tableName === 'bills') {
      const b = record as unknown as DBBill;
      if (b.items && Array.isArray(b.items)) {
        for (const item of b.items) {
          const qty = Number(item.quantity ?? 0);
          if (!Number.isFinite(qty) || qty < 0 || qty > 10000) {
            const name = item.menuItem?.name || item.name || 'Item';
            throw new Error(`${name} quantity ${qty} is invalid or exceeds the allowed limit`);
          }
        }
      }
      for (const field of ['subtotal', 'tax', 'total', 'discount'] as const) {
        if ((b as any)[field] !== undefined) {
          const val = Number((b as any)[field]);
          if (!Number.isFinite(val) || val < 0) {
            throw new Error(`Invalid bill ${field}: ${val}`);
          }
        }
      }
    }
  }

  async add(record: T): Promise<string | number> {
    this.validateRecord(record);

    if (!supabase || !navigator.onLine) {
      throw new Error("Internet is disconnected or the server is unavailable.");
    }
    const userId = getUserId();
    if (!userId) {
      throw new Error("No user is logged in. Cannot write to server.");
    }

    const isNumericId = this.tableName === 'active_orders' || typeof record.id === 'number';
    const id = record.id !== undefined && record.id !== null
      ? (isNumericId ? Number(record.id) : String(record.id))
      : (isNumericId ? 1 : crypto.randomUUID());
    locallyCreatedIds.add(String(id));
    const finalRecord = { ...record, id } as T;

    if (this.onlineOnly) {
      const row = this.toRow(finalRecord, userId);
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
      );
      if (error) {
        throw error;
      }
      try {
        if (this.tableName === 'active_orders') {
          await this.dexieTable.delete(String(id));
        }
        await this.dexieTable.put(finalRecord);
      } catch (_) {}
      notifyGlobalChange(this.tableName);
      return id;
    }

    // 1. Save locally in Dexie first (to prevent double printing on Supabase Realtime echo)
    if (this.tableName === 'active_orders') {
      await this.dexieTable.delete(String(id));
    }
    await this.dexieTable.put(finalRecord);
    notifyGlobalChange(this.tableName);

    // 2. Write to Supabase synchronously
    const row = this.toRow(finalRecord, userId);
    const { error } = await runWithJwtRefresh(() =>
      supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
    );
    if (error) {
      // Rollback local Dexie write on server failure
      await this.dexieTable.delete(id);
      notifyGlobalChange(this.tableName);

      const errMsg = error.message || '';
      if (errMsg.includes('RATE_LIMIT_EXCEEDED')) {
        window.dispatchEvent(new CustomEvent('supabase-rate-limit-exceeded', { detail: { userId } }));
      }
      if (errMsg.includes('ACCOUNT_BLOCKED')) {
        window.dispatchEvent(new CustomEvent('supabase-account-blocked', { detail: { userId } }));
      }
      throw new Error("Server sync failed: " + errMsg);
    }

    return id;
  }

  async put(record: T): Promise<string | number> {
    let id = record.id;
    if (id === undefined || id === null) throw new Error('Cannot put a record without id');
    if (this.tableName === 'active_orders') {
      id = Number(id);
      (record as any).id = id;
      await this.dexieTable.delete(String(id));
    }
    locallyCreatedIds.add(String(id));
    this.validateRecord(record);

    // Lock restaurantCode for profile table to make it immutable (treat like User ID)
    if (this.tableName === 'restaurant_profile') {
      const existing = await this.dexieTable.get(id);
      if (existing && existing.restaurantCode) {
        record.restaurantCode = existing.restaurantCode;
      }
    }

    if (!supabase || !navigator.onLine) {
      throw new Error("Internet is disconnected or the server is unavailable.");
    }
    const userId = getUserId();
    if (!userId) {
      throw new Error("No user is logged in. Cannot write to server.");
    }

    if (this.onlineOnly) {
      const row = this.toRow(record, userId);
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
      );
      if (error) {
        throw error;
      }
      try {
        await this.dexieTable.put(record);
      } catch (_) {}
      notifyGlobalChange(this.tableName);
      return id;
    }

    const previousRecord = await this.dexieTable.get(id);

    // 1. Save locally in Dexie first (to prevent double printing on Supabase Realtime echo)
    await this.dexieTable.put(record);
    notifyGlobalChange(this.tableName);

    // 2. Write to Supabase synchronously
    const row = this.toRow(record, userId);
    let { error } = await runWithJwtRefresh(() =>
      supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
    );
    if (error && this.tableName === 'restaurant_profile' && (error.message?.includes('festival_discount') || (error as any).code === 'PGRST204')) {
      const fallbackRow = { ...row };
      delete (fallbackRow as any).festival_discount_enabled;
      delete (fallbackRow as any).festival_discount_name;
      delete (fallbackRow as any).festival_discount_type;
      delete (fallbackRow as any).festival_discount_value;
      delete (fallbackRow as any).festival_discount_min_order;
      const res = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(fallbackRow, { onConflict: 'app_user_id,id' })
      );
      error = res.error;
    }
    if (error) {
      // Rollback local Dexie write on server failure
      if (previousRecord) {
        await this.dexieTable.put(previousRecord);
      } else {
        await this.dexieTable.delete(id);
      }
      notifyGlobalChange(this.tableName);

      const errMsg = error.message || '';
      if (errMsg.includes('RATE_LIMIT_EXCEEDED')) {
        window.dispatchEvent(new CustomEvent('supabase-rate-limit-exceeded', { detail: { userId } }));
      }
      if (errMsg.includes('ACCOUNT_BLOCKED')) {
        window.dispatchEvent(new CustomEvent('supabase-account-blocked', { detail: { userId } }));
      }
      throw new Error("Server sync failed: " + errMsg);
    }

    return id;
  }

  async update(id: string | number, changes: Partial<T>, skipSync: boolean = false): Promise<string | number> {
    let migratedFromStringKey = false;
    let stringRecord: T | undefined;
    if (this.tableName === 'active_orders') {
      id = Number(id);
      stringRecord = await this.dexieTable.get(String(id)).catch(() => undefined);
      if (stringRecord) {
        migratedFromStringKey = true;
        await this.dexieTable.delete(String(id)).catch(() => {});
      }
      // Preserve manualOverride & discountReason in table_discount_meta_${id}
      if ((changes as any).discountAmount !== undefined) {
        try {
          const existingMeta = getSavedDiscountMeta(id);
          if ((changes as any).discountAmount) {
            localStorage.setItem(`table_discount_meta_${id}`, JSON.stringify({
              ...existingMeta,
              discountAmount: (changes as any).discountAmount,
              discountType: (changes as any).discountType || existingMeta.discountType || 'amount',
              ...((changes as any).discountReason !== undefined ? { discountReason: (changes as any).discountReason } : {})
            }));
          } else if (existingMeta.manualOverride) {
            localStorage.setItem(`table_discount_meta_${id}`, JSON.stringify({
              ...existingMeta,
              discountAmount: '',
              discountReason: '',
              isFestival: false
            }));
          } else {
            localStorage.removeItem(`table_discount_meta_${id}`);
          }
        } catch (_) {}
      }
    }
    locallyCreatedIds.add(String(id));
    // Lock restaurantCode for profile table to make it immutable (treat like User ID)
    if (this.tableName === 'restaurant_profile') {
      const existing = await this.dexieTable.get(id);
      if (existing && existing.restaurantCode) {
        delete changes.restaurantCode;
      }
    }

    if (this.onlineOnly) {
      if (!supabase || !navigator.onLine) {
        throw new Error("Internet disconnect hai ya server unavailable hai.");
      }
      const userId = getUserId();
      if (!userId) {
        throw new Error("No user is logged in. Cannot write to server.");
      }

      const existing = await this.get(id);
      if (!existing) throw new Error('Record not found');
      const updatedRecord = { ...existing, ...changes };

      const row = this.toRow(updatedRecord, userId);
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
      );
      if (error) {
        throw error;
      }
      try {
        await this.dexieTable.put(updatedRecord);
      } catch (_) {}
      notifyGlobalChange(this.tableName);
      return 1;
    }

    let previousRecord = await this.dexieTable.get(id);
    if (!previousRecord && migratedFromStringKey && stringRecord) {
      previousRecord = { ...stringRecord, id } as T;
    }
    let hadLocalRecord = Boolean(previousRecord);

    // Recover missing active_orders record from server or safe default instead of failing locally
    if (!previousRecord && this.tableName === 'active_orders') {
      const uid = getUserId();
      if (supabase && navigator.onLine && uid) {
        try {
          const { data } = await supabase
            .from('active_orders')
            .select('*')
            .eq('app_user_id', uid)
            .eq('id', Number(id))
            .maybeSingle();
          if (data) {
            previousRecord = this.fromRow(data);
          }
        } catch (_) {}
      }
      if (!previousRecord) {
        previousRecord = { id: Number(id), status: 'available', orders: [] } as unknown as T;
      }
    }

    if (!previousRecord) throw new Error('Record not found locally');
    const updatedRecord = { ...previousRecord, ...changes, id } as T;

    // 1. Save locally in Dexie first (to prevent double printing on Supabase Realtime echo)
    await this.dexieTable.put(updatedRecord);
    notifyGlobalChange(this.tableName);

    if (!skipSync) {
      if (!supabase || !navigator.onLine) {
        // Rollback local update
        if (hadLocalRecord) {
          await this.dexieTable.put(previousRecord);
        } else {
          await this.dexieTable.delete(id);
        }
        notifyGlobalChange(this.tableName);
        throw new Error("Internet disconnect hai ya server unavailable hai.");
      }
      const userId = getUserId();
      if (!userId) {
        // Rollback local update
        if (hadLocalRecord) {
          await this.dexieTable.put(previousRecord);
        } else {
          await this.dexieTable.delete(id);
        }
        notifyGlobalChange(this.tableName);
        throw new Error("No user is logged in. Cannot write to server.");
      }

      // 2. Write to Supabase synchronously
      const row = this.toRow(updatedRecord, userId);
      let { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(row, { onConflict: 'app_user_id,id' })
      );
      if (error && this.tableName === 'restaurant_profile' && (error.message?.includes('festival_discount') || (error as any).code === 'PGRST204')) {
        const fallbackRow = { ...row };
        delete (fallbackRow as any).festival_discount_enabled;
        delete (fallbackRow as any).festival_discount_name;
        delete (fallbackRow as any).festival_discount_type;
        delete (fallbackRow as any).festival_discount_value;
        delete (fallbackRow as any).festival_discount_min_order;
        const res = await runWithJwtRefresh(() =>
          supabase!.from(this.tableName).upsert(fallbackRow, { onConflict: 'app_user_id,id' })
        );
        error = res.error;
      }
      if (error) {
        // Rollback local update on failure
        if (hadLocalRecord) {
          await this.dexieTable.put(previousRecord);
        } else {
          await this.dexieTable.delete(id);
        }
        notifyGlobalChange(this.tableName);

        const errMsg = error.message || '';
        if (errMsg.includes('RATE_LIMIT_EXCEEDED')) {
          window.dispatchEvent(new CustomEvent('supabase-rate-limit-exceeded', { detail: { userId } }));
        }
        if (errMsg.includes('ACCOUNT_BLOCKED')) {
          window.dispatchEvent(new CustomEvent('supabase-account-blocked', { detail: { userId } }));
        }
        throw new Error("Server sync failed: " + errMsg);
      }
    }

    return 1;
  }

  async delete(id: string | number): Promise<void> {
    if (!supabase || !navigator.onLine) {
      throw new Error("Internet disconnect hai ya server unavailable hai.");
    }
    const userId = getUserId();
    if (!userId) {
      throw new Error("No user is logged in. Cannot write to server.");
    }

    if (this.onlineOnly) {
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).delete().eq('app_user_id', userId).eq('id', String(id))
      );
      if (error) {
        throw error;
      }
      try {
        if (this.tableName === 'active_orders') {
          await this.dexieTable.delete(Number(id));
          await this.dexieTable.delete(String(id));
        } else {
          await this.dexieTable.delete(id);
        }
      } catch (_) {}
      notifyGlobalChange(this.tableName);
      return;
    }

    // 1. Delete on Supabase synchronously first
    const { error } = await runWithJwtRefresh(() =>
      supabase!.from(this.tableName).delete().eq('app_user_id', userId).eq('id', String(id))
    );
    if (error) {
      throw new Error("Server delete failed: " + error.message);
    }

    // 2. Delete locally in Dexie only on success
    if (this.tableName === 'active_orders') {
      await this.dexieTable.delete(Number(id));
      await this.dexieTable.delete(String(id));
    } else {
      await this.dexieTable.delete(id);
    }
    notifyGlobalChange(this.tableName);
  }

  async bulkPut(records: T[]): Promise<void> {
    if (records.length === 0) return;
    for (const r of records) {
      this.validateRecord(r);
    }

    if (!supabase || !navigator.onLine) {
      throw new Error("Internet disconnect hai ya server unavailable hai.");
    }
    const userId = getUserId();
    if (!userId) {
      throw new Error("No user is logged in. Cannot write to server.");
    }

    records.forEach(r => {
      if (r.id) locallyCreatedIds.add(String(r.id));
    });

    if (this.onlineOnly) {
      const rows = records.map(record => this.toRow(record, userId));
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error } = await runWithJwtRefresh(() =>
          supabase!.from(this.tableName).upsert(chunk, { onConflict: 'app_user_id,id' })
        );
        if (error) {
          throw new Error("Server bulk sync failed: " + error.message);
        }
      }
      try {
        await this.dexieTable.bulkPut(records);
      } catch (_) {}
      notifyGlobalChange(this.tableName);
      return;
    }

    // Snapshot previous local records for atomic rollback if Supabase fails
    const prevSnapshots = await Promise.all(
      records.map(async (rec) => ({
        id: rec.id,
        prev: rec.id !== undefined ? await this.dexieTable.get(rec.id).catch(() => undefined) : undefined
      }))
    );

    await this.dexieTable.bulkPut(records);
    notifyGlobalChange(this.tableName);

    const rows = records.map(record => this.toRow(record, userId));
    let syncError: any = null;
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const { error } = await runWithJwtRefresh(() =>
        supabase!.from(this.tableName).upsert(chunk, { onConflict: 'app_user_id,id' })
      );
      if (error) {
        syncError = error;
        break;
      }
    }

    if (syncError) {
      for (const snap of prevSnapshots) {
        if (snap.prev !== undefined) {
          await this.dexieTable.put(snap.prev).catch(() => {});
        } else if (snap.id !== undefined) {
          await this.dexieTable.delete(snap.id).catch(() => {});
        }
      }
      notifyGlobalChange(this.tableName);

      const errMsg = syncError.message || '';
      if (errMsg.includes('RATE_LIMIT_EXCEEDED')) {
        window.dispatchEvent(new CustomEvent('supabase-rate-limit-exceeded', { detail: { userId } }));
      }
      if (errMsg.includes('ACCOUNT_BLOCKED')) {
        window.dispatchEvent(new CustomEvent('supabase-account-blocked', { detail: { userId } }));
      }
      throw syncError;
    }
  }

  async count(): Promise<number> {
    if (this.onlineOnly) {
      if (!supabase || !navigator.onLine) {
        return await this.dexieTable.count().catch(() => 0);
      }
      const userId = getUserId();
      if (!userId) return 0;
      const { count, error } = await runWithJwtRefresh(() =>
        supabase!
          .from(this.tableName)
          .select('*', { count: 'exact', head: true })
          .eq('app_user_id', userId)
      );
      if (error) {
        console.error(`[HybridTable.count] Error:`, error);
        return 0;
      }
      return count || 0;
    }
    return await this.dexieTable.count();
  }

  where(field: string) {
    const self = this;
    return {
      equals(value: any) {
        return {
          toArray: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return [];
              const userId = getUserId();
              if (!userId) return [];
              let allRows: Record<string, any>[] = [];
              let from = 0;
              const limit = 1000;
              while (true) {
                const { data, error } = await runWithJwtRefresh(() =>
                  supabase!
                    .from(self.tableName)
                    .select('*')
                    .eq('app_user_id', userId)
                    .eq(field, value)
                    .range(from, from + limit - 1)
                );
                if (error) {
                  console.error(`[HybridTable.where.equals.toArray] Error:`, error);
                  return [];
                }
                if (data && data.length > 0) {
                  allRows = allRows.concat(data);
                  if (data.length < limit) break;
                  from += limit;
                } else {
                  break;
                }
              }
              return allRows.map(r => self.fromRow(r));
            }
            return await self.dexieTable.where(field).equals(value).toArray();
          },
          count: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return 0;
              const userId = getUserId();
              if (!userId) return 0;
              const { count, error } = await runWithJwtRefresh(() =>
                supabase!
                  .from(self.tableName)
                  .select('*', { count: 'exact', head: true })
                  .eq('app_user_id', userId)
                  .eq(field, value)
              );
              if (error) {
                console.error(`[HybridTable.where.equals.count] Error:`, error);
                return 0;
              }
              return count || 0;
            }
            return await self.dexieTable.where(field).equals(value).count();
          },
          first: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return null;
              const userId = getUserId();
              if (!userId) return null;
              const { data, error } = await runWithJwtRefresh(() =>
                supabase!
                  .from(self.tableName)
                  .select('*')
                  .eq('app_user_id', userId)
                  .eq(field, value)
                  .limit(1)
                  .maybeSingle()
              );
              if (error) {
                console.error(`[HybridTable.where.equals.first] Error:`, error);
                return null;
              }
              return data ? self.fromRow(data) : null;
            }
            return (await self.dexieTable.where(field).equals(value).first()) || null;
          },
          delete: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return;
              const userId = getUserId();
              if (!userId) return;
              const { error } = await runWithJwtRefresh(() =>
                supabase!
                  .from(self.tableName)
                  .delete()
                  .eq('app_user_id', userId)
                  .eq(field, value)
              );
              if (error) throw error;
              notifyGlobalChange(self.tableName);
              return;
            }
            const items = await self.dexieTable.where(field).equals(value).toArray();
            for (const item of items) await self.delete((item as any).id);
          },
        };
      },
      above(value: any) {
        return {
          toArray: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return [];
              const userId = getUserId();
              if (!userId) return [];
              let allRows: Record<string, any>[] = [];
              let from = 0;
              const limit = 1000;
              while (true) {
                const { data, error } = await runWithJwtRefresh(() =>
                  supabase!
                    .from(self.tableName)
                    .select('*')
                    .eq('app_user_id', userId)
                    .gt(field, value)
                    .range(from, from + limit - 1)
                );
                if (error) {
                  console.error(`[HybridTable.where.above.toArray] Error:`, error);
                  return [];
                }
                if (data && data.length > 0) {
                  allRows = allRows.concat(data);
                  if (data.length < limit) break;
                  from += limit;
                } else {
                  break;
                }
              }
              return allRows.map(r => self.fromRow(r));
            }
            return await self.dexieTable.where(field).above(value).toArray();
          }
        };
      },
      between(lower: any, upper: any, includeLower?: boolean, includeUpper?: boolean) {
        return {
          toArray: async () => {
            if (self.onlineOnly) {
              if (!supabase || !navigator.onLine) return [];
              const userId = getUserId();
              if (!userId) return [];
              let allRows: Record<string, any>[] = [];
              let from = 0;
              const limit = 1000;
              while (true) {
                const { data, error } = await runWithJwtRefresh(() => {
                  let query = supabase!
                    .from(self.tableName)
                    .select('*')
                    .eq('app_user_id', userId);
                  if (includeLower !== false) query = query.gte(field, lower);
                  else query = query.gt(field, lower);
                  if (includeUpper !== false) query = query.lte(field, upper);
                  else query = query.lt(field, upper);
                  return query.range(from, from + limit - 1);
                });
                if (error) {
                  console.error(`[HybridTable.where.between.toArray] Error:`, error);
                  return [];
                }
                if (data && data.length > 0) {
                  allRows = allRows.concat(data);
                  if (data.length < limit) break;
                  from += limit;
                } else {
                  break;
                }
              }
              return allRows.map(r => self.fromRow(r));
            }
            return await self.dexieTable.where(field).between(lower, upper, includeLower, includeUpper).toArray();
          }
        };
      }
    };
  }

  filter(fn: (item: T) => boolean) {
    const self = this;
    return { toArray: async () => (await self.toArray()).filter(fn) };
  }

  orderBy(field: string) {
    const self = this;
    return {
      toArray: async () => (await self.toArray()).sort((a: any, b: any) => a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0)
    };
  }
}

// ── Compact JSONB Serializers (Free-Tier Storage Optimization) ───────────────

const TRANSIENT_BILL_DATA_KEYS = new Set(['shouldPrint', 'isEditing', 'tempId', 'localOnly', 'items']);

export const compactBillItem = (item: any): any[] => {
  if (Array.isArray(item)) {
    const name = String(item[0] ?? 'Item').slice(0, 120);
    const price = Number(item[1] ?? 0);
    const qty = Number(item[2] ?? 0);
    const cat = item[3] ? String(item[3]).slice(0, 80) : '';
    const stockId = item[5] ? String(item[5]).slice(0, 100) : '';
    if (stockId) {
      const parsedU = Number(item[6] ?? 1);
      return [
        name,
        Number.isFinite(price) ? price : 0,
        Number.isFinite(qty) ? qty : 0,
        cat,
        item[4] ? String(item[4]).slice(0, 100) : '',
        stockId,
        Number.isFinite(parsedU) && parsedU > 0 ? parsedU : 1,
      ];
    }
    return cat
      ? [name, Number.isFinite(price) ? price : 0, Number.isFinite(qty) ? qty : 0, cat]
      : [name, Number.isFinite(price) ? price : 0, Number.isFinite(qty) ? qty : 0];
  }

  const menu = item?.menuItem ?? item ?? {};
  const id = menu.id ?? item?.id;
  const name = String(item?.n ?? menu.name ?? item?.name ?? 'Item').slice(0, 120);
  const price = Number(item?.p ?? menu.price ?? item?.price ?? 0);
  const qty = Number(item?.q ?? item?.quantity ?? 0);
  const category = item?.c ?? menu.category ?? item?.category;
  const stockItemId = item?.s ?? menu.stockItemId;
  const stockQtyPerUnit = item?.u ?? menu.stockQtyPerUnit;

  const safePrice = Number.isFinite(price) ? price : 0;
  const safeQty = Number.isFinite(qty) ? qty : 0;
  const safeCat = category !== undefined && category !== null ? String(category).slice(0, 80) : '';

  if (stockItemId) {
    const parsedU = Number(stockQtyPerUnit ?? 1);
    return [
      name,
      safePrice,
      safeQty,
      safeCat,
      id !== undefined && id !== null ? String(id).slice(0, 100) : '',
      String(stockItemId).slice(0, 100),
      Number.isFinite(parsedU) && parsedU > 0 ? parsedU : 1,
    ];
  }
  return safeCat ? [name, safePrice, safeQty, safeCat] : [name, safePrice, safeQty];
};

export const expandBillItem = (raw: any): any => {
  if (!raw || typeof raw !== 'object') return raw;
  // Ultra-compact tuple array: [name, price, qty, category?, id?, stockItemId?, stockQtyPerUnit?]
  if (Array.isArray(raw)) {
    const menuItem: Record<string, any> = {
      id: raw[4] ? String(raw[4]) : '',
      name: raw[0] ?? 'Item',
      price: Number(raw[1] ?? 0),
      category: raw[3] ?? '',
    };
    if (raw[5]) {
      menuItem.stockItemId = String(raw[5]);
      menuItem.stockQtyPerUnit = raw[6] !== undefined && raw[6] !== null ? Number(raw[6]) : 1;
    }
    return {
      menuItem,
      quantity: Number(raw[2] ?? 0),
    };
  }
  // Already in legacy OrderItem shape
  if (raw.menuItem && typeof raw.menuItem === 'object') {
    return {
      ...raw,
      menuItem: {
        id: raw.menuItem.id,
        name: raw.menuItem.name,
        price: Number(raw.menuItem.price ?? 0),
        category: raw.menuItem.category ?? '',
        ...(raw.menuItem.stockItemId ? { stockItemId: raw.menuItem.stockItemId } : {}),
        ...(raw.menuItem.stockQtyPerUnit !== undefined ? { stockQtyPerUnit: Number(raw.menuItem.stockQtyPerUnit) } : {}),
      },
      quantity: Number(raw.quantity ?? 0),
    };
  }
  // Compact object shape: { id?, n, p, q, c?, s?, u? }
  const menuItem: Record<string, any> = {
    id: raw.id ?? '',
    name: raw.n ?? raw.name ?? 'Item',
    price: Number(raw.p ?? raw.price ?? 0),
    category: raw.c ?? raw.category ?? '',
  };
  if (raw.s) menuItem.stockItemId = raw.s;
  if (raw.u !== undefined && raw.u !== null) menuItem.stockQtyPerUnit = Number(raw.u);
  return {
    menuItem,
    quantity: Number(raw.q ?? raw.quantity ?? 0),
  };
};

export const compactBillData = (
  rawData?: Record<string, any>,
  bill?: Partial<DBBill>
): Record<string, any> => {
  const merged: Record<string, any> = {
    ...(rawData ?? {}),
    ...(bill?.discountType !== undefined ? { discountType: bill.discountType } : {}),
    ...(bill?.discountRate !== undefined ? { discountRate: bill.discountRate } : {}),
    ...(bill?.discountReason !== undefined ? { discountReason: bill.discountReason } : {}),
  };
  const clean: Record<string, any> = {};
  for (const [key, val] of Object.entries(merged)) {
    if (TRANSIENT_BILL_DATA_KEYS.has(key)) continue;
    if (val === undefined || val === null || val === '') continue;
    if (Array.isArray(val) && val.length === 0) continue;
    if (typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0) continue;
    clean[key] = val;
  }
  return clean;
};

export const compactKdsItem = (item: any): Record<string, any> => {
  const menu = item?.menuItem ?? item ?? {};
  const qty = Number(item?.q ?? item?.quantity ?? 0);
  const compact: Record<string, any> = {
    n: String(item?.n ?? menu.name ?? item?.name ?? 'Item').slice(0, 120),
    q: Number.isFinite(qty) ? qty : 0,
  };
  const id = menu.id ?? item?.id;
  if (id !== undefined && id !== null && String(id) !== '') compact.id = String(id).slice(0, 100);
  const price = menu.price ?? item?.p ?? item?.price;
  if (price !== undefined && price !== null && Number.isFinite(Number(price))) compact.p = Number(price);
  const pt = item?.pt ?? menu.printerTarget ?? item?.printerTarget;
  if (pt === 'bar' || pt === 'kitchen') compact.pt = pt;
  return compact;
};

export const expandKdsItem = (raw: any): any => {
  if (!raw || typeof raw !== 'object') return raw;
  if (raw.menuItem && typeof raw.menuItem === 'object') return raw;
  return {
    menuItem: {
      id: raw.id ?? '',
      name: raw.n ?? raw.name ?? 'Item',
      price: Number(raw.p ?? raw.price ?? 0),
      category: raw.c ?? '',
      printerTarget: raw.pt === 'bar' ? 'bar' : 'kitchen',
    },
    quantity: Number(raw.q ?? raw.quantity ?? 0),
  };
};

// ── Table Definitions ─────────────────────────────────────────────────────────

const billsTable = new HybridTable<DBBill>(
  'bills',
  (b, uid) => ({
    app_user_id: uid,
    id: b.id,
    table_id: String(b.tableId),
    items: (b.items ?? []).map(compactBillItem),
    subtotal: b.subtotal,
    tax: b.tax,
    total: b.total,
    discount: b.discount ?? 0,
    customer_name: b.customerName ?? null,
    customer_phone: b.customerPhone ?? null,
    payment_method: b.paymentMethod,
    timestamp: b.timestamp,
    bill_number: b.billNumber ?? null,
    data: compactBillData(b.data, b),
    updated_at: new Date().toISOString()
  }),
  (r) => ({
    id: r.id,
    tableId: /^\d+$/.test(r.table_id) ? Number(r.table_id) : r.table_id,
    items: Array.isArray(r.items) ? r.items.map(expandBillItem) : [],
    subtotal: Number(r.subtotal),
    tax: Number(r.tax),
    total: Number(r.total),
    discount: Number(r.discount ?? 0),
    discountType: r.discount_type ?? r.data?.discountType ?? undefined,
    discountRate: r.discount_rate ?? r.data?.discountRate ?? undefined,
    discountReason: r.discount_reason ?? r.data?.discountReason ?? undefined,
    customerName: r.customer_name ?? undefined,
    customerPhone: r.customer_phone ?? undefined,
    paymentMethod: r.payment_method,
    timestamp: Number(r.timestamp),
    billNumber: r.bill_number ? Number(r.bill_number) : undefined,
    data: r.data ?? {}
  })
);

const menuItemsTable = new HybridTable<DBMenuItem>(
  'menu_items',
  (m, uid) => ({ app_user_id: uid, id: m.id, name: m.name, price: m.price, category: m.category, is_active: m.isActive, is_favorite: m.isFavorite ?? false, variants: m.variants ?? [], printer_target: m.printerTarget ?? 'kitchen', data: { stockItemId: m.stockItemId, stockQtyPerUnit: m.stockQtyPerUnit, dietary: m.dietary }, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, name: r.name, price: Number(r.price), category: r.category, isActive: r.is_active, isFavorite: r.is_favorite, variants: r.variants ?? [], stockItemId: r.data?.stockItemId, stockQtyPerUnit: r.data?.stockQtyPerUnit, dietary: r.data?.dietary, printerTarget: (r.printer_target ?? 'kitchen') as 'kitchen' | 'bar' })
);

const categoriesTable = new HybridTable<DBCategory>(
  'categories',
  (c, uid) => ({ app_user_id: uid, id: c.id, name: c.name, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, name: r.name })
);

const restaurantProfileTable = new HybridTable<DBRestaurantProfile>(
  'restaurant_profile',
  // Omit server-managed subscription/referral columns so client upserts never trip
  // trg_protect_restaurant_profile or overwrite authoritative server state.
  (r, uid) => ({
    app_user_id: uid,
    id: r.id,
    restaurant_name: r.restaurantName,
    phone: r.phone,
    email: r.email,
    address: r.address,
    gst_number: r.gstNumber,
    fssai_number: r.fssaiNumber,
    restaurant_code: r.restaurantCode,
    upi_id: r.upiId,
    upi_enabled: r.upiEnabled,
    thank_you_message: r.thankYouMessage,
    gst_percentage: r.gstPercentage,
    festival_discount_enabled: r.festivalDiscountEnabled !== undefined ? Boolean(r.festivalDiscountEnabled) : (localStorage.getItem('festivalDiscountEnabled') === 'true'),
    festival_discount_name: r.festivalDiscountName || localStorage.getItem('festivalDiscountName') || 'Festival Offer',
    festival_discount_type: r.festivalDiscountType || localStorage.getItem('festivalDiscountType') || 'percentage',
    festival_discount_value: r.festivalDiscountValue !== undefined ? Number(r.festivalDiscountValue) : Number(localStorage.getItem('festivalDiscountValue') || 10),
    festival_discount_min_order: r.festivalDiscountMinOrder !== undefined ? Number(r.festivalDiscountMinOrder) : Number(localStorage.getItem('festivalDiscountMinOrder') || 0),
    updated_at: new Date().toISOString()
  }),
  (r) => ({ 
    id: r.id, 
    restaurantName: r.restaurant_name ?? undefined, 
    phone: r.phone ?? undefined, 
    email: r.email ?? undefined, 
    address: r.address ?? undefined, 
    gstNumber: r.gst_number || '', 
    fssaiNumber: r.fssai_number || '', 
    restaurantCode: r.restaurant_code ?? undefined, 
    upiId: r.upi_id ?? undefined, 
    upiEnabled: r.upi_enabled ?? false, 
    thankYouMessage: r.thank_you_message ?? undefined, 
    gstPercentage: r.gst_percentage ? Number(r.gst_percentage) : 0, 
    subscriptionStatus: r.subscription_status ?? undefined, 
    subscriptionPlan: r.subscription_plan ?? undefined, 
    subscriptionExpiry: r.subscription_expiry ? Number(r.subscription_expiry) : undefined, 
    licenseKey: r.license_key ?? undefined, 
    activationDate: r.activation_date ? Number(r.activation_date) : undefined, 
    referredByRewardGranted: r.referred_by_reward_granted ?? false, 
    referredBy: r.referred_by ?? undefined, 
    referralClaimed: r.referral_claimed ?? false,
    festivalDiscountEnabled: r.festival_discount_enabled !== undefined ? Boolean(r.festival_discount_enabled) : (r.festivalDiscountEnabled !== undefined ? Boolean(r.festivalDiscountEnabled) : (localStorage.getItem('festivalDiscountEnabled') === 'true')),
    festivalDiscountName: r.festival_discount_name || r.festivalDiscountName || localStorage.getItem('festivalDiscountName') || 'Festival Offer',
    festivalDiscountType: (r.festival_discount_type || r.festivalDiscountType || localStorage.getItem('festivalDiscountType') || 'percentage') as 'percentage' | 'amount',
    festivalDiscountValue: r.festival_discount_value !== undefined ? Number(r.festival_discount_value) : (r.festivalDiscountValue !== undefined ? Number(r.festivalDiscountValue) : Number(localStorage.getItem('festivalDiscountValue') || 10)),
    festivalDiscountMinOrder: r.festival_discount_min_order !== undefined ? Number(r.festival_discount_min_order) : (r.festivalDiscountMinOrder !== undefined ? Number(r.festivalDiscountMinOrder) : Number(localStorage.getItem('festivalDiscountMinOrder') || 0)),
  })
);

const restaurantSettingsTable = new HybridTable<DBRestaurantSettings>(
  'restaurant_settings',
  (s, uid) => ({ 
    app_user_id: uid, 
    id: s.id, 
    bill_sequence: s.billSequence, 
    kot_sequence: s.kotSequence, 
    last_kot_date: s.lastKotDate, 
    print_phone: s.printPhone, 
    print_email: s.printEmail, 
    print_address: s.printAddress, 
    print_fssai: s.printFssai, 
    print_gst: s.printGst, 
    print_thank_you: s.printThankYou, 
    print_qr_code: s.printQrCode, 
    baud_rate: s.baudRate, 
    printer_width: s.printerWidth, 
    printer_mode: s.printerMode, 
    updated_at: new Date().toISOString() 
  }),
  (r) => ({ 
    id: r.id, 
    billSequence: r.bill_sequence ? Number(r.bill_sequence) : 1, 
    kotSequence: r.kot_sequence ? Number(r.kot_sequence) : undefined, 
    lastKotDate: r.last_kot_date ?? undefined, 
    printPhone: r.print_phone ?? true, 
    printEmail: r.print_email ?? false, 
    printAddress: r.print_address ?? true, 
    printFssai: r.print_fssai ?? true, 
    printGst: r.print_gst ?? true, 
    printThankYou: r.print_thank_you ?? true, 
    printQrCode: r.print_qr_code ?? false, 
    baudRate: r.baud_rate ? Number(r.baud_rate) : undefined, 
    printerWidth: r.printer_width ? Number(r.printer_width) : undefined, 
    printerMode: r.printer_mode ?? undefined, 
    categoryLayout: r.category_layout ?? (typeof localStorage !== 'undefined' ? (localStorage.getItem('categoryLayout') as 'top' | 'sidebar' | null) : null) ?? undefined,
    billLanguage: r.bill_language ?? (typeof localStorage !== 'undefined' ? (localStorage.getItem('billLanguage') as 'en' | 'hi' | null) : null) ?? undefined,
  })
);

export const getSavedDiscountMeta = (tableId: number | string): { discountAmount?: string; discountType?: 'amount' | 'percentage'; discountReason?: string; manualOverride?: boolean } => {
  try {
    const saved = localStorage.getItem(`table_discount_meta_${tableId}`);
    if (saved) return JSON.parse(saved);
  } catch (_) {}
  return {};
};

const getSavedMergedMeta = (tableId: number | string) => {
  try {
    const saved = localStorage.getItem(`table_merged_meta_${tableId}`);
    if (saved) return JSON.parse(saved);
  } catch (_) {}
  return {};
};

const activeOrdersTable = new HybridTable<Table>(
  'active_orders',
  (o, uid) => ({ app_user_id: uid, id: Number(o.id), status: o.status || 'available', orders: o.orders ?? [], table_pin: o.tablePin ?? null, customer_name: o.customerName ?? null, customer_phone: o.customerPhone ?? null, updated_at: new Date().toISOString() }),
  (r) => {
    const meta = getSavedMergedMeta(r.id);
    const discMeta = getSavedDiscountMeta(r.id);
    return {
      id: Number(r.id),
      status: r.status as Table['status'],
      orders: (r.orders as Table['orders']) ?? [],
      tablePin: (r.table_pin as string) ?? undefined,
      customerName: (r.customer_name as string) ?? undefined,
      customerPhone: (r.customer_phone as string) ?? undefined,
      discountAmount: (r.discount_amount as string) ?? discMeta.discountAmount ?? undefined,
      discountType: (r.discount_type as 'amount' | 'percentage') ?? discMeta.discountType ?? undefined,
      discountReason: (r.discount_reason as string) ?? discMeta.discountReason ?? undefined,
      mergedTableIds: (r.merged_table_ids as number[]) ?? meta.mergedTableIds ?? undefined,
      mergedSnapshots: (r.merged_snapshots as any[]) ?? meta.mergedSnapshots ?? undefined
    };
  }
);

const selfOrdersTable = new HybridTable<DBSelfOrder>(
  'self_orders',
  (s, uid) => ({ app_user_id: uid, id: s.id, table_id: s.tableId, customer_name: s.customerName, customer_phone: s.customerPhone, items: s.items, status: s.status, timestamp: s.timestamp, updated_at: new Date().toISOString() }),
  (r) => ({ id: String(r.id), tableId: String(r.table_id), customerName: (r.customer_name as string) ?? '', customerPhone: (r.customer_phone as string) ?? '', items: (r.items as DBSelfOrder['items']) ?? [], status: r.status as DBSelfOrder['status'], timestamp: Number(r.timestamp) }),
  true // onlineOnly: true
);



const stockItemsTable = new HybridTable<DBStockItem>(
  'stock_items',
  (s, uid) => ({ app_user_id: uid, id: s.id, name: s.name, quantity: s.quantity, unit: s.unit, min_threshold: s.minThreshold, cost_per_unit: s.costPerUnit ?? 0, last_updated: s.lastUpdated, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, name: r.name, quantity: Number(r.quantity), unit: r.unit, minThreshold: Number(r.min_threshold), costPerUnit: Number(r.cost_per_unit ?? 0), lastUpdated: Number(r.last_updated) }),
  true
);

const stockTransactionsTable = new HybridTable<DBStockTransaction>(
  'stock_transactions',
  (t, uid) => ({ app_user_id: uid, id: t.id, stock_item_id: t.stockItemId, type: t.type, quantity: t.quantity, reason: t.reason ?? null, timestamp: t.timestamp, related_bill_id: t.relatedBillId ?? null, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, stockItemId: r.stock_item_id, type: r.type, quantity: Number(r.quantity), reason: r.reason ?? undefined, timestamp: Number(r.timestamp), relatedBillId: r.related_bill_id ?? undefined }),
  true
);

const kdsOrdersTable = new HybridTable<DBKdsOrder>(
  'kds_orders',
  (k, uid) => ({
    app_user_id: uid,
    id: k.id,
    table_or_type: k.tableOrType,
    items: Array.isArray(k.items) ? k.items.map(compactKdsItem) : [],
    status: k.status,
    timestamp: k.timestamp,
    kot_number: k.kotNumber,
    completed_at: k.completedAt ?? null,
    updated_at: new Date().toISOString()
  }),
  (r) => ({
    id: r.id,
    tableOrType: r.table_or_type,
    items: Array.isArray(r.items) ? r.items.map(expandKdsItem) : [],
    status: r.status,
    timestamp: Number(r.timestamp),
    kotNumber: r.kot_number,
    completedAt: r.completed_at ? Number(r.completed_at) : undefined
  })
);

const customersTable = new HybridTable<DBCustomer>(
  'customers',
  (c, uid) => ({ app_user_id: uid, id: c.id, name: c.name, phone: c.phone, credit_limit: c.creditLimit, balance: c.balance, timestamp: c.timestamp, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, name: r.name, phone: r.phone, creditLimit: (r.credit_limit !== null && r.credit_limit !== undefined) ? Number(r.credit_limit) : 10000, balance: Number(r.balance || 0), timestamp: Number(r.timestamp) })
);

const customerTransactionsTable = new HybridTable<DBCustomerTransaction>(
  'customer_transactions',
  (t, uid) => ({ app_user_id: uid, id: t.id, customer_id: t.customerId, type: t.type, amount: t.amount, related_bill_id: t.relatedBillId || null, timestamp: t.timestamp, note: t.note || null, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, customerId: r.customer_id, type: r.type, amount: Number(r.amount), relatedBillId: r.related_bill_id || undefined, timestamp: Number(r.timestamp), note: r.note || undefined })
);

const expensesTable = new HybridTable<DBExpense>(
  'expenses',
  (e, uid) => ({ app_user_id: uid, id: e.id, amount: e.amount, category: e.category, payment_method: e.paymentMethod, note: e.note || null, timestamp: e.timestamp, updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, amount: Number(r.amount), category: r.category, paymentMethod: r.payment_method, note: r.note || undefined, timestamp: Number(r.timestamp) })
);

const posCustomersTable = new HybridTable<DBPosCustomer>(
  'pos_customers',
  (c, uid) => ({
    app_user_id: uid,
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email ?? null,
    address: c.address ?? null,
    birthday: c.birthday ?? null,
    visit_count: c.visitCount ?? 0,
    total_spent: c.totalSpent ?? 0,
    last_visit: c.lastVisit ?? null,
    created_at: c.createdAt ?? null,
    tags: c.tags ?? [],
    notes: c.notes ?? null,
    updated_at: new Date().toISOString()
  }),
  (r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    email: r.email ?? undefined,
    address: r.address ?? undefined,
    birthday: r.birthday ?? undefined,
    visitCount: Number(r.visit_count ?? 0),
    totalSpent: Number(r.total_spent ?? 0),
    lastVisit: Number(r.last_visit ?? 0),
    createdAt: Number(r.created_at ?? 0),
    tags: r.tags ?? [],
    notes: r.notes ?? undefined
  })
);

const staffTable = new HybridTable<DBStaff>(
  'staff',
  (s, uid) => ({ app_user_id: uid, id: s.id, name: s.name, role: s.role, phone: s.phone || null, salary: Number(s.salary || 0), salary_type: s.salaryType || 'monthly', allowed_leaves: Number(s.allowedLeaves ?? 4), status: s.status || 'active', joining_date: s.joiningDate || null, timestamp: s.timestamp || Date.now(), updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, name: r.name, role: r.role, phone: r.phone || '', salary: Number(r.salary || 0), salaryType: r.salary_type || 'monthly', allowedLeaves: Number(r.allowed_leaves ?? 4), status: r.status || 'active', joiningDate: r.joining_date || undefined, timestamp: Number(r.timestamp) }),
  true // onlineOnly: true
);

const staffAttendanceTable = new HybridTable<DBStaffAttendance>(
  'staff_attendance',
  (a, uid) => ({ app_user_id: uid, id: a.id, staff_id: a.staffId, date: a.date, status: a.status || 'present', check_in_time: a.checkInTime || null, check_out_time: a.checkOutTime || null, note: a.note || null, timestamp: a.timestamp || Date.now(), updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, staffId: r.staff_id, date: r.date, status: r.status || 'present', checkInTime: r.check_in_time || undefined, checkOutTime: r.check_out_time || undefined, note: r.note || undefined, timestamp: Number(r.timestamp) }),
  true // onlineOnly: true
);

const staffAdvancesTable = new HybridTable<DBStaffAdvance>(
  'staff_advances',
  (v, uid) => ({ app_user_id: uid, id: v.id, staff_id: v.staffId, amount: Number(v.amount || 0), date: v.date, type: v.type || 'advance', payment_method: v.paymentMethod || 'cash', note: v.note || null, timestamp: v.timestamp || Date.now(), updated_at: new Date().toISOString() }),
  (r) => ({ id: r.id, staffId: r.staff_id, amount: Number(r.amount || 0), date: r.date, type: r.type || 'advance', paymentMethod: r.payment_method || 'cash', note: r.note || undefined, timestamp: Number(r.timestamp) }),
  true // onlineOnly: true
);

const counterCashTable = new HybridTable<DBCounterCash>(
  'counter_cash',
  (c, uid) => ({
    app_user_id: uid,
    id: c.id,
    date: c.date,
    timestamp: c.timestamp,
    cashier_name: c.cashierName || null,
    notes_500: c.notes500 || 0,
    notes_200: c.notes200 || 0,
    notes_100: c.notes100 || 0,
    notes_50: c.notes50 || 0,
    notes_20: c.notes20 || 0,
    notes_10: c.notes10 || 0,
    notes_5: c.notes5 || 0,
    coins_20: c.coins20 || 0,
    coins_10: c.coins10 || 0,
    coins_5: c.coins5 || 0,
    coins_2: c.coins2 || 0,
    coins_1: c.coins1 || 0,
    total_cash: c.totalCash || 0,
    big_notes_total: c.bigNotesTotal || 0,
    small_notes_coins_total: c.smallNotesCoinsTotal || 0,
    owner_withdrawal: c.ownerWithdrawal || 0,
    counter_closing_float: c.counterClosingFloat || 0,
    expected_cash: c.expectedCash ?? null,
    discrepancy: c.discrepancy ?? null,
    notes: c.notes || null,
    updated_at: new Date().toISOString()
  }),
  (r) => ({
    id: r.id,
    date: r.date,
    timestamp: Number(r.timestamp),
    cashierName: r.cashier_name || undefined,
    notes500: Number(r.notes_500 || 0),
    notes200: Number(r.notes_200 || 0),
    notes100: Number(r.notes_100 || 0),
    notes50: Number(r.notes_50 || 0),
    notes20: Number(r.notes_20 || 0),
    notes10: Number(r.notes_10 || 0),
    notes5: Number(r.notes_5 || 0),
    coins20: Number(r.coins_20 || 0),
    coins10: Number(r.coins_10 || 0),
    coins5: Number(r.coins_5 || 0),
    coins2: Number(r.coins_2 || 0),
    coins1: Number(r.coins_1 || 0),
    totalCash: Number(r.total_cash || 0),
    bigNotesTotal: Number(r.big_notes_total || 0),
    smallNotesCoinsTotal: Number(r.small_notes_coins_total || 0),
    ownerWithdrawal: Number(r.owner_withdrawal || 0),
    counterClosingFloat: Number(r.counter_closing_float || 0),
    expectedCash: r.expected_cash !== null && r.expected_cash !== undefined ? Number(r.expected_cash) : undefined,
    discrepancy: r.discrepancy !== null && r.discrepancy !== undefined ? Number(r.discrepancy) : undefined,
    notes: r.notes || undefined
  }),
  true // onlineOnly: true
);


export const db = {
  bills: billsTable,
  menuItems: menuItemsTable,
  categories: categoriesTable,
  restaurantProfile: restaurantProfileTable,
  restaurantSettings: restaurantSettingsTable,
  activeOrders: activeOrdersTable,
  stockItems: stockItemsTable,
  stockTransactions: stockTransactionsTable,
  kdsOrders: kdsOrdersTable,
  customers: customersTable,
  customerTransactions: customerTransactionsTable,
  expenses: expensesTable,
  posCustomers: posCustomersTable,
  selfOrders: selfOrdersTable,
  staff: staffTable,
  staffAttendance: staffAttendanceTable,
  staffAdvances: staffAdvancesTable,
  counterCash: counterCashTable,
  deletedRecords: { add: async () => {}, toArray: async () => [] } as unknown as HybridTable<BaseDBRecord>,
};

export const getDatabase = () => db;

export const getTable = (tableName: string): HybridTable<BaseDBRecord> | undefined => {
  switch (tableName) {
    case 'bills': return db.bills as unknown as HybridTable<BaseDBRecord>;
    case 'menu_items': return db.menuItems as unknown as HybridTable<BaseDBRecord>;
    case 'categories': return db.categories as unknown as HybridTable<BaseDBRecord>;
    case 'restaurant_profile': return db.restaurantProfile as unknown as HybridTable<BaseDBRecord>;
    case 'restaurant_settings': return db.restaurantSettings as unknown as HybridTable<BaseDBRecord>;
    case 'active_orders': return db.activeOrders as unknown as HybridTable<BaseDBRecord>;
    case 'stock_items': return db.stockItems as unknown as HybridTable<BaseDBRecord>;
    case 'stock_transactions': return db.stockTransactions as unknown as HybridTable<BaseDBRecord>;
    case 'kds_orders': return db.kdsOrders as unknown as HybridTable<BaseDBRecord>;
    case 'customers': return db.customers as unknown as HybridTable<BaseDBRecord>;
    case 'customer_transactions': return db.customerTransactions as unknown as HybridTable<BaseDBRecord>;
    case 'expenses': return db.expenses as unknown as HybridTable<BaseDBRecord>;
    case 'pos_customers': return db.posCustomers as unknown as HybridTable<BaseDBRecord>;
    case 'self_orders': return db.selfOrders as unknown as HybridTable<BaseDBRecord>;
    case 'staff': return db.staff as unknown as HybridTable<BaseDBRecord>;
    case 'staff_attendance': return db.staffAttendance as unknown as HybridTable<BaseDBRecord>;
    case 'staff_advances': return db.staffAdvances as unknown as HybridTable<BaseDBRecord>;
    case 'counter_cash': return db.counterCash as unknown as HybridTable<BaseDBRecord>;
    default: return undefined;
  }
};


