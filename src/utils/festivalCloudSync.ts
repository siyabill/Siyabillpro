import { supabase } from '../supabase';
import { localDb, notifyGlobalChange } from '../db';
import { logger } from './logger';

export interface FestivalDiscountConfig {
  festivalDiscountEnabled: boolean;
  festivalDiscountName: string;
  festivalDiscountType: 'percentage' | 'amount';
  festivalDiscountValue: number | string;
  festivalDiscountMinOrder: number | string;
}

const sanitizeFestivalValues = (config: FestivalDiscountConfig) => {
  const enabled = Boolean(config.festivalDiscountEnabled);
  const name = (config.festivalDiscountName || 'Festival Offer').trim().slice(0, 80) || 'Festival Offer';
  const type = (config.festivalDiscountType === 'amount' ? 'amount' : 'percentage') as 'percentage' | 'amount';
  const rawVal = Number(config.festivalDiscountValue);
  const numVal = Number.isFinite(rawVal)
    ? (type === 'percentage' ? Math.min(100, Math.max(0, rawVal)) : Math.max(0, rawVal))
    : 0;
  const rawMin = Number(config.festivalDiscountMinOrder);
  const numMin = Number.isFinite(rawMin) ? Math.max(0, rawMin) : 0;
  return { enabled, name, type, numVal, numMin };
};

/**
 * Persists Festival & Auto Discount Offer settings locally and to Supabase DB
 * (`settings` + `restaurant_profile`) without bloating auth JWT `user_metadata`.
 */
export const syncFestivalDiscountToServer = async (config: FestivalDiscountConfig): Promise<{
  success: boolean;
  serverSaved: boolean;
  message?: string;
}> => {
  const { enabled, name, type, numVal, numMin } = sanitizeFestivalValues(config);

  try {
    localStorage.setItem('festivalDiscountEnabled', String(enabled));
    localStorage.setItem('festivalDiscountName', name);
    localStorage.setItem('festivalDiscountType', type);
    localStorage.setItem('festivalDiscountValue', String(numVal));
    localStorage.setItem('festivalDiscountMinOrder', String(numMin));
    localStorage.setItem('festivalDiscountLastSyncedAt', new Date().toISOString());
  } catch (_) {}

  try {
    const profileTable = localDb.table('restaurant_profile');
    const existing = (await profileTable.get('global')) || { id: 'global' };
    await profileTable.put({
      ...existing,
      id: 'global',
      festivalDiscountEnabled: enabled,
      festivalDiscountName: name,
      festivalDiscountType: type,
      festivalDiscountValue: numVal,
      festivalDiscountMinOrder: numMin
    });
    notifyGlobalChange('restaurant_profile');
  } catch (err) {
    logger.warn('[Festival] Local Dexie put note:', err);
  }

  window.dispatchEvent(new CustomEvent('festival-discount-changed', {
    detail: {
      enabled,
      name,
      type,
      value: numVal,
      minOrder: numMin
    }
  }));

  if (!supabase || !navigator.onLine) {
    try { localStorage.setItem('festivalDiscountServerSynced', 'false'); } catch (_) {}
    return { success: true, serverSaved: false, message: 'Saved locally (Offline)' };
  }

  try {
    const { data: { user } } = await supabase.auth.getUser();
    const userId = user?.id || '';

    if (!userId) {
      try { localStorage.setItem('festivalDiscountServerSynced', 'false'); } catch (_) {}
      return { success: true, serverSaved: false, message: 'Saved locally (Not logged in)' };
    }

    const payload = {
      enabled,
      name,
      type,
      value: numVal,
      minOrder: numMin,
      updated_at: new Date().toISOString()
    };

    let serverSaved = false;

    try {
      const { error: settingsErr } = await supabase
        .from('settings')
        .upsert({
          app_user_id: userId,
          id: 'festival_discount',
          data: payload,
          updated_at: new Date().toISOString()
        }, { onConflict: 'app_user_id,id' });
      if (!settingsErr) serverSaved = true;
    } catch (e) {
      logger.warn('[Festival] Cloud settings table sync note:', e);
    }

    try {
      const { error: profileErr } = await supabase
        .from('restaurant_profile')
        .update({
          festival_discount_enabled: enabled,
          festival_discount_name: name,
          festival_discount_type: type,
          festival_discount_value: numVal,
          festival_discount_min_order: numMin,
          updated_at: new Date().toISOString()
        })
        .eq('app_user_id', userId);
      if (!profileErr) serverSaved = true;
    } catch (e) {
      logger.warn('[Festival] Cloud restaurant_profile table sync note:', e);
    }

    try { localStorage.setItem('festivalDiscountServerSynced', serverSaved ? 'true' : 'false'); } catch (_) {}

    return {
      success: true,
      serverSaved,
      message: serverSaved ? 'Saved to Cloud Server' : 'Saved locally'
    };
  } catch (err: any) {
    logger.error('[Festival] Cloud sync error:', err);
    return { success: true, serverSaved: false, message: err.message };
  }
};

/**
 * Fetches the active Festival & Auto Discount Offer configuration from Supabase.
 */
export const fetchFestivalDiscountFromServer = async (): Promise<FestivalDiscountConfig | null> => {
  if (!supabase || !navigator.onLine) return null;

  try {
    const { data: { user } } = await supabase.auth.getUser();
    const userId = user?.id || '';
    if (!userId) return null;

    let remoteData: any = null;

    try {
      const { data, error } = await supabase
        .from('settings')
        .select('data')
        .eq('app_user_id', userId)
        .eq('id', 'festival_discount')
        .maybeSingle();
      if (!error && data && data.data) {
        remoteData = data.data;
      }
    } catch (_) {}

    if (!remoteData) {
      try {
        const { data, error } = await supabase
          .from('restaurant_profile')
          .select('festival_discount_enabled, festival_discount_name, festival_discount_type, festival_discount_value, festival_discount_min_order')
          .eq('app_user_id', userId)
          .maybeSingle();
        if (!error && data && data.festival_discount_enabled !== undefined && data.festival_discount_enabled !== null) {
          remoteData = {
            enabled: Boolean(data.festival_discount_enabled),
            name: data.festival_discount_name,
            type: data.festival_discount_type,
            value: data.festival_discount_value,
            minOrder: data.festival_discount_min_order
          };
        }
      } catch (_) {}
    }

    // Legacy read-only fallback for accounts that previously stored festival_discount in user_metadata
    if (!remoteData && user?.user_metadata?.festival_discount) {
      remoteData = user.user_metadata.festival_discount;
    }

    if (!remoteData) return null;

    const sanitized = sanitizeFestivalValues({
      festivalDiscountEnabled: Boolean(remoteData.enabled),
      festivalDiscountName: remoteData.name || 'Festival Offer',
      festivalDiscountType: (remoteData.type || 'percentage') as 'percentage' | 'amount',
      festivalDiscountValue: remoteData.value !== undefined ? remoteData.value : '10',
      festivalDiscountMinOrder: remoteData.minOrder !== undefined ? remoteData.minOrder : '0'
    });

    const config: FestivalDiscountConfig = {
      festivalDiscountEnabled: sanitized.enabled,
      festivalDiscountName: sanitized.name,
      festivalDiscountType: sanitized.type,
      festivalDiscountValue: String(sanitized.numVal),
      festivalDiscountMinOrder: String(sanitized.numMin)
    };

    try {
      localStorage.setItem('festivalDiscountEnabled', String(config.festivalDiscountEnabled));
      localStorage.setItem('festivalDiscountName', config.festivalDiscountName);
      localStorage.setItem('festivalDiscountType', config.festivalDiscountType);
      localStorage.setItem('festivalDiscountValue', String(config.festivalDiscountValue));
      localStorage.setItem('festivalDiscountMinOrder', String(config.festivalDiscountMinOrder));
      localStorage.setItem('festivalDiscountServerSynced', 'true');
    } catch (_) {}

    const profileTable = localDb.table('restaurant_profile');
    const existing = (await profileTable.get('global')) || { id: 'global' };
    await profileTable.put({
      ...existing,
      id: 'global',
      festivalDiscountEnabled: config.festivalDiscountEnabled,
      festivalDiscountName: config.festivalDiscountName,
      festivalDiscountType: config.festivalDiscountType,
      festivalDiscountValue: sanitized.numVal,
      festivalDiscountMinOrder: sanitized.numMin
    });
    notifyGlobalChange('restaurant_profile');

    window.dispatchEvent(new CustomEvent('festival-discount-changed', {
      detail: {
        enabled: config.festivalDiscountEnabled,
        name: config.festivalDiscountName,
        type: config.festivalDiscountType,
        value: sanitized.numVal,
        minOrder: sanitized.numMin
      }
    }));

    return config;
  } catch (err) {
    logger.error('[Festival] Error fetching from server:', err);
    return null;
  }
};
