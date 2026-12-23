import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { OrderItem, AppUser } from '../types';
import { supabase } from '../supabase';
import { localDb, cleanupRealtime, clearAllLocalTables } from '../db';
import { encryptText, decryptText } from '../utils/crypto';
import { logger } from '../utils/logger';

export interface ActiveStaffShift {
  staffId: string;
  name: string;
  role: 'manager' | 'cashier' | 'waiter' | 'chef' | 'helper' | string;
}

export function roleCanAccessTab(role: string | null | undefined, tab: string): boolean {
  if (!role || role === 'owner') return true;
  if (tab === 'help') return true;
  if (role === 'manager') {
    return !['staff', 'settings', 'profile', 'subscription'].includes(tab);
  }
  if (role === 'cashier') {
    return ['dashboard', 'tables', 'quick', 'kot', 'customers', 'khata'].includes(tab);
  }
  // waiter / chef / helper default to service screens only
  return ['tables', 'quick', 'kot'].includes(tab);
}

interface AppContextType {
  user: AppUser | null;
  setUser: (user: AppUser | null) => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  activeShift: ActiveStaffShift | null;
  setActiveShift: (shift: ActiveStaffShift | null) => void;
  canAccessTab: (tab: string) => boolean;
  cart: OrderItem[];
  setCart: React.Dispatch<React.SetStateAction<OrderItem[]>>;
  clearCart: () => void;
  logout: () => Promise<void>;
  loading: boolean;
  categoryLayout: 'top' | 'sidebar';
  setCategoryLayout: (layout: 'top' | 'sidebar') => void;
  isRecoveryMode: boolean;
  setIsRecoveryMode: (val: boolean) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

function clearUserPiiFromLocalStorage(): void {
  try {
    const exactKeys = [
      'activeUserId',
      'activeUserEmail',
      'quick_billing_customer_name',
      'quick_billing_customer_phone',
      'lastOnlineOrderId',
    ];
    for (const key of exactKeys) {
      localStorage.removeItem(key);
    }
    const prefixKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith('table_active_cart_') ||
          key.startsWith('table_discount_meta_') ||
          key.startsWith('loginAttempts_') ||
          key.startsWith('last_sync_'))
      ) {
        prefixKeys.push(key);
      }
    }
    for (const key of prefixKeys) {
      localStorage.removeItem(key);
    }
  } catch {}
}

// ── Cart Dexie helpers with AES-GCM Encryption ─────────────────────────────

async function loadCartFromDexie(userId: string): Promise<OrderItem[]> {
  try {
    const row = await localDb.table('carts').get(userId);
    if (!row) return [];
    
    // Support seamless migration from legacy unencrypted items
    if (row.items && !row.encryptedData) {
      return row.items;
    }
    
    if (row.encryptedData) {
      try {
        const decrypted = await decryptText(row.encryptedData);
        return JSON.parse(decrypted);
      } catch (decryptErr) {
        logger.error('[Cart] Decryption/Parsing failed:', decryptErr);
        window.dispatchEvent(new CustomEvent('cart-decryption-failed', { detail: { userId } }));
        throw decryptErr;
      }
    }
    return [];
  } catch (e) {
    logger.error('[Cart] Failed to load cart:', e);
    throw e;
  }
}

async function saveCartToDexie(userId: string, items: OrderItem[]): Promise<void> {
  try {
    const encryptedData = await encryptText(JSON.stringify(items));
    await localDb.table('carts').put({ userId, encryptedData });
  } catch (e) {
    logger.error('[Cart] Failed to save cart to Dexie:', e);
  }
}

// ── AppProvider ───────────────────────────────────────────────────────────────

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [activeShift, setActiveShift] = useState<ActiveStaffShift | null>(null);
  const canAccessTab = (tab: string) => roleCanAccessTab(activeShift?.role, tab);
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [categoryLayout, setCategoryLayoutState] = useState<'top' | 'sidebar'>(() => {
    try {
      const saved = localStorage.getItem('categoryLayout');
      return saved === 'top' || saved === 'sidebar' ? saved : 'sidebar';
    } catch {
      return 'sidebar';
    }
  });

  // Track the userId for whom the cart was last saved to avoid stale saves
  const cartUserIdRef = useRef<string | null>(null);

  const setCategoryLayout = (layout: 'top' | 'sidebar') => {
    try {
      localStorage.setItem('categoryLayout', layout);
    } catch {}
    setCategoryLayoutState(layout);
  };

  // ── Auth setup ────────────────────────────────────────────────────────────

  useEffect(() => {
    if (supabase) {
      supabase.auth.getSession().then(async ({ data: { session }, error }: any) => {
        if (error) {
          logger.warn('Error fetching Supabase session:', error.message);
          try {
            await supabase!.auth.signOut({ scope: 'local' });
          } catch (_) {
            Object.keys(localStorage)
              .filter(k => k.startsWith('sb-') && k.endsWith('-auth-token'))
              .forEach(k => localStorage.removeItem(k));
          }
          localStorage.removeItem('activeUserId');
          localStorage.removeItem('activeUserEmail');
          setUser(null);
          setLoading(false);
          return;
        }

        if (session) {
          let activeSession = session;
          if (navigator.onLine) {
            try {
              const { data: refreshed, error: refreshErr } = await supabase!.auth.refreshSession();
              if (!refreshErr && refreshed?.session) {
                activeSession = refreshed.session;
              }
            } catch (_) {
              // Keep existing session on transient network failure
            }
          }

          const emailConfirmed = activeSession.user.email_confirmed_at != null;
          if (!emailConfirmed) {
            localStorage.setItem('pendingVerificationEmail', activeSession.user.email || '');
            await supabase!.auth.signOut();
            setUser(null);
            setLoading(false);
            return;
          }
          localStorage.removeItem('pendingVerificationEmail');
          localStorage.setItem('activeUserId', activeSession.user.id);
          localStorage.setItem('activeUserEmail', activeSession.user.email || '');
          setUser(activeSession.user);

          // Check if URL hash indicates a password recovery
          if (window.location.hash.includes('type=recovery')) {
            setIsRecoveryMode(true);
          }
        } else {
          localStorage.removeItem('activeUserId');
          localStorage.removeItem('activeUserEmail');
          setUser(null);
        }
        setLoading(false);
      }).catch(async err => {
        logger.error('Error fetching Supabase session:', err);
        try {
          await supabase!.auth.signOut({ scope: 'local' });
        } catch (_) {
          Object.keys(localStorage)
            .filter(k => k.startsWith('sb-') && k.endsWith('-auth-token'))
            .forEach(k => localStorage.removeItem(k));
        }
        localStorage.removeItem('activeUserId');
        localStorage.removeItem('activeUserEmail');
        setUser(null);
        setLoading(false);
      });

      const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
        logger.log(`Auth event: ${event}`);
        if (event === 'PASSWORD_RECOVERY') {
          setIsRecoveryMode(true);
        }
        
        if ((event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED') && session) {
          const emailConfirmed = session.user.email_confirmed_at != null;
          if (!emailConfirmed) {
            localStorage.setItem('pendingVerificationEmail', session.user.email || '');
            setUser(null);
            if (supabase) supabase.auth.signOut();
            return;
          }
          localStorage.removeItem('pendingVerificationEmail');
          localStorage.setItem('activeUserId', session.user.id);
          localStorage.setItem('activeUserEmail', session.user.email || '');
          setUser(session.user);

          // Backup check in case the event PASSWORD_RECOVERY is bundled or missed
          if (window.location.hash.includes('type=recovery')) {
            setIsRecoveryMode(true);
          }
        } else if (event === 'SIGNED_OUT') {
          clearUserPiiFromLocalStorage();
          setActiveShift(null);
          setCartLoaded(false);
          setCart([]);
          setUser(null);
          setIsRecoveryMode(false);
          await cleanupRealtime();
          await clearAllLocalTables();
        }
      });

      return () => {
        authListener?.subscription?.unsubscribe();
      };
    } else {
      setLoading(false);
    }
  }, []);

  // ── Cart — Load from Dexie when user changes ──────────────────────────────

  useEffect(() => {
    const userId = user?.id;
    if (!userId) {
      setCart([]);
      setCartLoaded(false);
      cartUserIdRef.current = null;
      return;
    }
    cartUserIdRef.current = userId;
    setCartLoaded(false);
    loadCartFromDexie(userId)
      .then(items => {
        // Only apply if the user hasn't changed again while we were loading
        if (cartUserIdRef.current === userId) {
          setCart(items);
          setCartLoaded(true);
        }
      })
      .catch((err) => {
        logger.error('Failed to load encrypted cart from Dexie; preserving stored cart:', err);
        if (cartUserIdRef.current === userId) {
          setCart([]);
        }
      });
  }, [user]);

  // ── Cart — Save to Dexie whenever cart changes (debounced 250ms) ──────────

  useEffect(() => {
    const userId = user?.id;
    if (!userId || !cartLoaded) return;
    const timer = window.setTimeout(() => {
      saveCartToDexie(userId, cart);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [cart, user, cartLoaded]);

  // ── clearCart ─────────────────────────────────────────────────────────────

  const clearCart = () => setCart([]);

  // ── logout ────────────────────────────────────────────────────────────────

  const logout = async () => {
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
      await cleanupRealtime();
      clearUserPiiFromLocalStorage();

      // Clear all local database tables on logout to prevent cache leaks
      await clearAllLocalTables();
    } catch (err) {
      logger.error('Logout cleanup error:', err);
    } finally {
      setCartLoaded(false);
      setActiveShift(null);
      setUser(null);
      setActiveTab('dashboard');
      setCart([]);
    }
  };

  return (
    <AppContext.Provider value={{ 
      user, setUser, 
      activeTab, setActiveTab, 
      activeShift, setActiveShift,
      canAccessTab,
      cart, setCart, clearCart,
      logout,
      loading,
      categoryLayout,
      setCategoryLayout,
      isRecoveryMode,
      setIsRecoveryMode
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
