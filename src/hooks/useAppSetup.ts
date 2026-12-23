import { useState, useEffect, useRef } from 'react';
import { initDb, setupRealtime, addSyncStatusListener, getSyncStatus, processPrintQueue, pullTable, localDb, notifyGlobalChange } from '../db';
import { supabase } from '../supabase';
import { ThermalPrinter } from '../printer';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../components/Toast';
import { usePremium } from './usePremium';
import { parseAndValidateLicense } from '../utils/license';
import { logger } from '../utils/logger';
import { fetchFestivalDiscountFromServer } from '../utils/festivalCloudSync';

// Module-level reusable AudioContext to avoid resource leaks (H-10)
let _sharedAudioCtx: AudioContext | null = null;
export function getSharedAudioContext(): AudioContext {
  if (!_sharedAudioCtx || _sharedAudioCtx.state === 'closed') {
    _sharedAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  return _sharedAudioCtx;
}

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';
export type PrinterToastType = 'connected' | 'disconnected' | 'error';
export interface PrinterToast {
  show: boolean;
  type: PrinterToastType;
  message: string;
}

export function useAppSetup() {
  const { user, activeTab, setActiveTab } = useApp();
  const { showToast } = useToast();
  const premiumState = usePremium();
  const isAppLocked = premiumState.isExpired;

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [announcement, setAnnouncement] = useState('');
  const [isUserBlocked, setIsUserBlocked] = useState(false);
  const [blockedUntilEpoch, setBlockedUntilEpoch] = useState(0);
  const [blockWarningCount, setBlockWarningCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(getSyncStatus());
  const [printerToast, setPrinterToast] = useState<PrinterToast>({ show: false, type: 'connected', message: '' });
  const printerToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trialPullDoneRef = useRef<string | null>(null);
  const invalidLicenseToastRef = useRef<string | null>(null);

  const writeLocalProfilePatch = async (patch: Record<string, any>) => {
    try {
      const table = localDb.table('restaurant_profile');
      const existing = await table.get('global');
      if (existing) {
        await table.put({ ...existing, ...patch });
        notifyGlobalChange('restaurant_profile');
      }
    } catch (err) {
      logger.error('[Subscription] Failed to update local profile cache:', err);
    }
  };

  // --- Online/Offline + lightweight cloud reconnect probe ---
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (isOnline && syncStatus !== 'error') return;
    if (!supabase || !user?.id) return;

    const probe = async () => {
      if (!navigator.onLine || !supabase) return;
      try {
        const { error } = await supabase.from('restaurant_profile').select('id').limit(1);
        if (!error) {
          setIsOnline(true);
        }
      } catch (_) {}
    };

    const timer = setInterval(probe, 15000);
    return () => clearInterval(timer);
  }, [isOnline, syncStatus, user?.id]);

  // --- Sync status listener ---
  useEffect(() => {
    const removeSyncListener = addSyncStatusListener((status) => {
      setSyncStatus(status);
    });
    return removeSyncListener;
  }, []);

  // --- Block status ---
  const checkBlockStatus = async (userId: string) => {
    if (!supabase) return;
    try {
      const { data } = await supabase
        .from('user_rate_violations')
        .select('blocked_until, warning_count')
        .eq('user_id', userId)
        .maybeSingle();
      if (data?.blocked_until) {
        const epoch = Math.floor(new Date(data.blocked_until).getTime() / 1000);
        if (epoch > Math.floor(Date.now() / 1000)) {
          setIsUserBlocked(true);
          setBlockedUntilEpoch(epoch);
          setBlockWarningCount(data.warning_count || 5);
          return;
        }
      }
      setIsUserBlocked(false);
      setBlockedUntilEpoch(0);
    } catch (_) {
      // No violations record = not blocked
    }
  };

  const handleRateLimitError = async () => {
    if (!supabase) return;
    try {
      const { data } = await supabase.rpc('record_rate_violation');
      if (data?.is_blocked) {
        setIsUserBlocked(true);
        setBlockedUntilEpoch(data.blocked_until_epoch || 0);
        setBlockWarningCount(data.warning_count || 5);
      } else if (data?.warning_count) {
        showToast(
          `Warning ${data.warning_count}/5: Bill rate limit exceeded. Your account will be temporarily paused for 2 hours after 5 violations.`,
          'error'
        );
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (user?.id) checkBlockStatus(user.id);
  }, [user?.id]);

  useEffect(() => {
    const handleRateLimit = () => { if (user?.id) handleRateLimitError(); };
    const handleBlocked = () => { if (user?.id) checkBlockStatus(user.id); };
    window.addEventListener('supabase-rate-limit-exceeded', handleRateLimit);
    window.addEventListener('supabase-account-blocked', handleBlocked);
    return () => {
      window.removeEventListener('supabase-rate-limit-exceeded', handleRateLimit);
      window.removeEventListener('supabase-account-blocked', handleBlocked);
    };
  }, [user?.id]);

  // --- Force subscription tab if locked ---
  useEffect(() => {
    if (isAppLocked && activeTab !== 'subscription') {
      setActiveTab('subscription');
    }
  }, [isAppLocked, activeTab, setActiveTab]);

  // --- New user trial setup (server handle_new_user initializes trial; pull instead of pushing protected cols) ---
  useEffect(() => {
    const checkSubscriptionOnLoad = async () => {
      if (!premiumState.loading && premiumState.settings && user?.id) {
        const settings = premiumState.settings;
        if (!settings.activationDate && trialPullDoneRef.current !== user.id) {
          trialPullDoneRef.current = user.id;
          if (supabase && isOnline) {
            await pullTable('restaurant_profile', user.id);
          } else {
            await writeLocalProfilePatch({
              subscriptionStatus: 'trial',
              subscriptionPlan: 'free-trial',
              subscriptionExpiry: Date.now() + 3 * 24 * 60 * 60 * 1000,
              activationDate: Date.now(),
              licenseKey: ''
            });
          }
          logger.log('🎁 Trial profile synced from server.');
        }
      }
    };
    checkSubscriptionOnLoad();
  }, [premiumState.loading, premiumState.settings, user?.id, isOnline]);

  // --- License verification (read-only against server; never pushes protected cols back to Supabase) ---
  useEffect(() => {
    const verifyLicenseOnLoad = async () => {
      if (!premiumState.loading && premiumState.settings) {
        const settings = premiumState.settings;
        if (settings.subscriptionStatus === 'premium') {
          const licenseKey = settings.licenseKey || '';
          const restaurantCode = settings.restaurantCode || '';

          if (!licenseKey) {
            const checkKey = `nolicense:${user?.id || 'anon'}`;
            if (invalidLicenseToastRef.current === checkKey) return;
            if (supabase && isOnline && user?.id) {
              try {
                const { data, error } = await supabase
                  .from('restaurant_profile')
                  .select('subscription_status, subscription_expiry, referral_claimed, referred_by')
                  .eq('app_user_id', user.id)
                  .maybeSingle();
                if (!error && data && data.subscription_status === 'premium' && Number(data.subscription_expiry) > Date.now()) {
                  if (settings.subscriptionStatus !== 'premium' || settings.subscriptionExpiry !== Number(data.subscription_expiry)) {
                    await writeLocalProfilePatch({
                      subscriptionStatus: 'premium',
                      subscriptionExpiry: Number(data.subscription_expiry),
                      referralClaimed: !!data.referral_claimed,
                      referredBy: data.referred_by || undefined
                    });
                  }
                  return;
                }
              } catch (err) {
                logger.error('[Subscription] Failed to verify premium status with cloud:', err);
              }
            }
            invalidLicenseToastRef.current = checkKey;
            logger.warn('[Subscription] No license key found and cloud verification failed.');
            await writeLocalProfilePatch({
              subscriptionStatus: 'trial',
              subscriptionExpiry: Date.now() - 1000,
              licenseKey: ''
            });
            showToast('Premium status could not be verified online. Please connect to the internet.', 'error');
            return;
          }

          const validation = await parseAndValidateLicense(licenseKey, restaurantCode);
          if (!validation.isValid) {
            const checkKey = `${licenseKey}:${validation.message}`;
            if (invalidLicenseToastRef.current === checkKey) return;

            // Verify authoritative status from server before downgrading local cache
            if (supabase && isOnline && user?.id) {
              try {
                const { data, error } = await supabase
                  .from('restaurant_profile')
                  .select('subscription_status, subscription_expiry')
                  .eq('app_user_id', user.id)
                  .maybeSingle();
                if (!error && data && data.subscription_status === 'premium' && Number(data.subscription_expiry) > Date.now()) {
                  if (settings.subscriptionExpiry !== Number(data.subscription_expiry)) {
                    await writeLocalProfilePatch({
                      subscriptionExpiry: Number(data.subscription_expiry)
                    });
                  }
                  return;
                }
              } catch (err) {
                logger.error('[Subscription] Failed to verify premium status with cloud:', err);
              }
            } else if (!isOnline && settings.subscriptionExpiry > Date.now()) {
              // Allow temporary offline grace only while locally stored subscriptionExpiry is still valid
              return;
            }

            invalidLicenseToastRef.current = checkKey;
            logger.warn('[Subscription] Premium license validation failed:', validation.message);
            await writeLocalProfilePatch({
              subscriptionStatus: 'trial',
              subscriptionExpiry: Date.now() - 1000,
              licenseKey: ''
            });
            showToast(`License Invalid: ${validation.message}`, 'error');
          }
        }
      }
    };
    verifyLicenseOnLoad();
  }, [premiumState.loading, premiumState.settings, isOnline, user?.id]);

  // --- Global announcement polling ---
  useEffect(() => {
    const fetchAnnouncement = async () => {
      if (!supabase || !navigator.onLine) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const { data, error } = await supabase
          .from('settings')
          .select('data')
          .eq('app_user_id', 'global')
          .eq('id', 'announcement')
          .maybeSingle();
        if (!error && data && data.data && data.data.message) {
          setAnnouncement(data.data.message);
        } else {
          setAnnouncement('');
        }
      } catch (err) {
        logger.error('Failed to load global announcement:', err);
      }
    };
    fetchAnnouncement();
    const interval = setInterval(fetchAnnouncement, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // --- DB init and realtime setup ---
  useEffect(() => {
    const userId = user?.id;
    if (userId) {
      const setup = async () => {
        await initDb();
        setupRealtime(userId);
        fetchFestivalDiscountFromServer().catch(() => {});
      };
      setup();
    }
  }, [user?.id]);

  // --- Live presence heartbeat (powers Admin Portal live network count) ---
  useEffect(() => {
    const userId = user?.id;
    if (!userId || !isOnline || !supabase) return;

    const PING_INTERVAL_MS = 2 * 60 * 1000;
    let lastPingMs = 0;
    let cancelled = false;

    const sendPresencePing = async (force = false) => {
      if (cancelled || !supabase || !navigator.onLine) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastPingMs < PING_INTERVAL_MS) return;
      lastPingMs = now;
      try {
        await supabase
          .from('presence_pings')
          .upsert(
            { app_user_id: userId, updated_at: new Date(now).toISOString() },
            { onConflict: 'app_user_id' }
          );
      } catch (_) {
        // Presence telemetry must never interrupt billing
      }
    };

    void sendPresencePing(true);
    const interval = setInterval(() => {
      void sendPresencePing(true);
    }, PING_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void sendPresencePing(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.id, isOnline]);

  // --- Printer toast helper ---
  const showPrinterToast = (type: PrinterToastType, message: string) => {
    if (printerToastTimerRef.current) clearTimeout(printerToastTimerRef.current);
    setPrinterToast({ show: true, type, message });
    printerToastTimerRef.current = setTimeout(() => {
      setPrinterToast(prev => ({ ...prev, show: false }));
    }, 4000);
  };

  // --- Printer auto-connect & events ---
  useEffect(() => {
    ThermalPrinter.autoConnect().then((ok) => {
      if (ok) showPrinterToast('connected', '🖨️ Printer auto-connected successfully!');
    });
    const handleConnect = () => {
      ThermalPrinter.autoConnect().then((ok) => {
        if (ok) {
          showPrinterToast('connected', '🖨️ Printer Connected! Ready to print.');
          processPrintQueue();
        } else {
          showPrinterToast('error', '⚠️ Printer detected but could not connect.');
        }
      });
    };
    const handleDisconnect = () => {
      showPrinterToast('disconnected', '🔌 Printer Disconnected! Please reconnect.');
    };
    if ('serial' in navigator) {
      (navigator as any).serial.addEventListener('connect', handleConnect);
      (navigator as any).serial.addEventListener('disconnect', handleDisconnect);
    }
    return () => {
      if ('serial' in navigator) {
        (navigator as any).serial.removeEventListener('connect', handleConnect);
        (navigator as any).serial.removeEventListener('disconnect', handleDisconnect);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isOnline,
    announcement,
    setAnnouncement,
    isUserBlocked,
    blockedUntilEpoch,
    blockWarningCount,
    setIsUserBlocked,
    setBlockedUntilEpoch,
    syncStatus,
    printerToast,
    setPrinterToast,
    showPrinterToast,
    premiumState,
    isAppLocked,
    handleRateLimitError,
    checkBlockStatus,
  };
}
