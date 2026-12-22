import { useState, useEffect, useRef, lazy, Suspense, useMemo } from 'react';
import { useApp } from './contexts/AppContext';
import { useTheme } from './contexts/ThemeContext';
import { useLiveQuery, db } from './db';
import { useAppSetup, getSharedAudioContext } from './hooks/useAppSetup';
import { AppLayout } from './components/AppLayout';
import { Table, OrderItem } from './types';
import { Unplug } from 'lucide-react';
import { logger } from './utils/logger';
import PageLoader from './components/PageLoader';
import { useToast } from './components/Toast';


// ── Eager imports (needed on first render) ───────────────────────────────────
import Dashboard from './components/Dashboard';
import OrderMenu from './components/OrderMenu';
import LoginScreen from './components/LoginScreen';
import ResetPasswordScreen from './components/ResetPasswordScreen';
import BlockedScreen from './components/BlockedScreen';
import PublicOrdering from './components/PublicOrdering';


// ── Lazy imports (loaded on first tab visit) ─────────────────────────────────
const QuickBilling       = lazy(() => import('./components/QuickBilling'));
const Menu               = lazy(() => import('./components/Menu'));
const RestaurantSettings = lazy(() => import('./components/RestaurantSettings'));
const Reports            = lazy(() => import('./components/Reports'));
const Customers          = lazy(() => import('./components/Customers'));
const StaffManagement    = lazy(() => import('./components/StaffManagement'));
const StockManagement    = lazy(() => import('./components/StockManagement'));
const KOTManagement      = lazy(() => import('./components/KOTManagement'));
const HelpSupport        = lazy(() => import('./components/HelpSupport'));

const Subscription       = lazy(() => import('./components/Subscription'));

export default function App() {
  const { user, activeTab, setActiveTab, loading, isRecoveryMode } = useApp();
  const { } = useTheme(); // keep ThemeProvider in context

  const setup = useAppSetup();
  const {
    isOnline, announcement, setAnnouncement,
    isUserBlocked, blockedUntilEpoch, blockWarningCount,
    setIsUserBlocked, setBlockedUntilEpoch,
    syncStatus, printerToast, setPrinterToast, showPrinterToast,
    premiumState, isAppLocked,
    handleRateLimitError, checkBlockStatus,
  } = setup;

  const { showToast } = useToast();
  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);

  // Listen to local cart decryption failure or encryption warning
  useEffect(() => {
    const handleCartDecryptionFailed = () => {
      showToast('⚠️ Local Cart security check failed. Cart data could not be decrypted.', 'error');
    };
    const handleCartEncryptionWarning = () => {
      showToast('⚠️ Cart storage encryption failed. Saving in compatibility mode.', 'error');
    };
    window.addEventListener('cart-decryption-failed', handleCartDecryptionFailed);
    window.addEventListener('cart-encryption-warning', handleCartEncryptionWarning);
    return () => {
      window.removeEventListener('cart-decryption-failed', handleCartDecryptionFailed);
      window.removeEventListener('cart-encryption-warning', handleCartEncryptionWarning);
    };
  }, [showToast]);


  const rawTables = useLiveQuery(() => (user ? db.activeOrders.toArray() : Promise.resolve([])), [user?.id], 'active_orders') || [];
  const tables = useMemo(() => {
    const map = new Map<number, Table>();
    for (const t of rawTables) {
      const numId = Number(t.id);
      if (isNaN(numId)) continue;
      let discAmount = t.discountAmount;
      let discType = t.discountType;
      let discReason = t.discountReason;
      if (!discAmount) {
        try {
          const saved = localStorage.getItem(`table_discount_meta_${numId}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            discAmount = parsed.discountAmount;
            discType = parsed.discountType;
            discReason = parsed.discountReason;
          }
        } catch (_) {}
      }

      // Check for persistent active cart ONLY if table is already occupied (prevents resurrecting cleared/merged tables!)
      let tableOrders: OrderItem[] = Array.isArray(t.orders) ? [...t.orders] : [];
      if (tableOrders.length === 0 && t.status === 'occupied') {
        try {
          const savedCart = localStorage.getItem(`table_active_cart_${numId}`);
          if (savedCart) {
            const parsed = JSON.parse(savedCart);
            if (Array.isArray(parsed) && parsed.length > 0) {
              tableOrders = parsed;
            }
          }
        } catch (_) {}
      } else if (tableOrders.length === 0 && t.status === 'available') {
        try {
          localStorage.removeItem(`table_active_cart_${numId}`);
          localStorage.removeItem(`table_discount_meta_${numId}`);
          localStorage.removeItem(`table_merged_meta_${numId}`);
        } catch (_) {}
      }

      const itemWithDisc: Table = { 
        ...t, 
        id: numId, 
        orders: tableOrders, 
        discountAmount: discAmount, 
        discountType: discType, 
        discountReason: discReason 
      };

      const existing = map.get(numId);
      if (!existing) {
        map.set(numId, itemWithDisc);
      } else {
        const existingOrderCount = existing.orders?.length || 0;
        const currentOrderCount = itemWithDisc.orders?.length || 0;
        // Never let an empty/0-order table overwrite a table that has orders
        if (currentOrderCount > existingOrderCount) {
          map.set(numId, itemWithDisc);
        } else if (currentOrderCount === existingOrderCount && (itemWithDisc.status === 'occupied' || !existing.status)) {
          map.set(numId, itemWithDisc);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.id - b.id);
  }, [rawTables]);

  const pinUpdateInFlightRef = useRef<Set<number>>(new Set());

  // Automatically assign a random 3-digit PIN to any table that doesn't have one (authenticated only)
  useEffect(() => {
    if (!user?.id) return;
    tables.forEach(async (t) => {
      if (!t.tablePin && !pinUpdateInFlightRef.current.has(t.id)) {
        pinUpdateInFlightRef.current.add(t.id);
        try {
          await db.activeOrders.update(t.id, {
            tablePin: Math.floor(100 + Math.random() * 900).toString()
          });
        } catch (e) {
          logger.error('Failed to set table pin:', e);
        } finally {
          pinUpdateInFlightRef.current.delete(t.id);
        }
      }
    });
  }, [tables, user?.id]);

  const stockItemsList = useLiveQuery(() => (user ? db.stockItems.toArray() : Promise.resolve([])), [user?.id], 'stock_items') || [];
  const hasLowStock = stockItemsList.some(item => item.quantity < item.minThreshold);

  // ── Order handlers ───────────────────────────────────────────────────────

  const handleUpdateOrder = async (tableId: number, newOrders: OrderItem[]) => {
    try {
      await db.activeOrders.update(tableId, { orders: newOrders });
    } catch (err: any) {
      console.error('Failed to update order:', err);
      showToast(err?.message || '⚠️ Order update failed. Please try again.', 'error');
    }
  };

  const handlePlaceOrder = async (tableId: number, orders?: OrderItem[]) => {
    try {
      const updates: any = { status: 'occupied' };
      if (orders && orders.length > 0) {
        updates.orders = orders;
      }
      await db.activeOrders.update(tableId, updates);
      setActiveTab('tables');
    } catch (err: any) {
      console.error('Failed to place order:', err);
      throw err;
    }
  };

  const handleSettleBill = async (tableId: number, _paymentMethod: string) => {
    // Beep sound on settle — reuses shared AudioContext (H-10)
    try {
      const audioContext = getSharedAudioContext();
      if (audioContext.state === 'suspended') await audioContext.resume();
      const oscillator = audioContext.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(800, audioContext.currentTime);
      oscillator.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 0.1);
    } catch (e) {
      logger.warn('Beep sound failed:', e);
    }

    try {
      localStorage.removeItem(`table_discount_meta_${tableId}`);
      localStorage.removeItem(`table_merged_meta_${tableId}`);
      localStorage.removeItem(`table_active_cart_${tableId}`);
    } catch (_) {}

    try {
      const result = await db.activeOrders.update(tableId, {
        status: 'available',
        orders: [],
        tablePin: Math.floor(100 + Math.random() * 900).toString(),
        mergedTableIds: [],
        mergedSnapshots: [],
        customerName: undefined,
        customerPhone: undefined,
        discountAmount: undefined,
        discountType: undefined,
        discountReason: undefined
      });
      if (!result) {
        throw new Error('Bill settlement failed. Table status could not be updated.');
      }
    } catch (err: any) {
      console.error('Failed to settle bill:', err);
      if (err?.message?.includes('RATE_LIMIT_EXCEEDED') && user?.id) {
        await handleRateLimitError();
        throw err;
      }
      if (err?.message?.includes('ACCOUNT_BLOCKED') && user?.id) {
        await checkBlockStatus(user.id);
      }
      throw err;
    }
  };

  // ── Early returns ────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#FAFBFC] dark:bg-[#0B0F19] transition-colors">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          <div className="text-gray-500 dark:text-slate-400 font-bold text-lg">Loading Siya Bill...</div>
        </div>
      </div>
    );
  }

  // Check if we are on a customer ordering route using query params safely
  const getQueryParam = (key: string): string => {
    if (typeof window === 'undefined' || !window.location) return '';
    return new URLSearchParams(window.location.search).get(key) || '';
  };

  const qRestaurantCode = getQueryParam('r');
  const qTableId = getQueryParam('t');

  if (qRestaurantCode) {
    if (!qTableId) {
      return (
        <div className="h-screen w-screen bg-[#0F172A] flex flex-col items-center justify-center p-6 text-center select-none">
          <div className="max-w-sm flex flex-col items-center gap-6">
            <div className="w-20 h-20 bg-orange-500/10 text-orange-500 rounded-3xl flex items-center justify-center border border-orange-500/20 shadow-lg">
              <Unplug size={38} />
            </div>
            <div>
              <h1 className="text-xl font-black text-white leading-tight">Online Delivery Disabled</h1>
              <p className="text-xs text-slate-400 font-bold mt-3 leading-relaxed">
                Public online delivery &amp; takeaway has been disabled. Please scan the QR code placed on your dining table to order.
              </p>
            </div>
          </div>
        </div>
      );
    }
    return (
      <PublicOrdering 
        restaurantCode={qRestaurantCode} 
        tableId={qTableId} 
        isOnline={isOnline}
      />
    );
  }

  if (!isOnline) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#FAFBFC] dark:bg-[#0B0F19] p-6 text-center select-none transition-colors duration-300">
        <div className="max-w-md flex flex-col items-center gap-6 animate-fadeInUp">
          <div className="relative">
            <div className="w-24 h-24 bg-red-50 dark:bg-red-950/30 text-red-500 rounded-3xl flex items-center justify-center border border-red-100 dark:border-red-900/30 shadow-lg shadow-red-100 dark:shadow-none animate-pulse">
              <Unplug size={48} />
            </div>
            <span className="absolute -top-1 -right-1 flex h-4 w-4">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-4 w-4 bg-red-500" />
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-black tracking-tight text-gray-800 dark:text-slate-100 uppercase">No Internet Connection</h1>
            <p className="text-sm font-semibold text-gray-500 dark:text-slate-400 leading-relaxed">
              Siya Bill system operates strictly in **Online-Only** mode. Active billing, cloud sync, and local POS services are currently suspended.
            </p>
          </div>
          <div className="w-full bg-gray-50 dark:bg-slate-900/40 border border-gray-100 dark:border-slate-800/60 p-4 rounded-2xl flex items-center justify-center gap-3">
            <div className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping" />
            <span className="text-xs font-bold text-gray-600 dark:text-slate-400">Waiting for internet connection to restore...</span>
          </div>
        </div>
      </div>
    );
  }

  if (isRecoveryMode) return <ResetPasswordScreen />;
  if (!user) return <LoginScreen onLoginSuccess={() => {}} />;

  // ── Main App ─────────────────────────────────────────────────────────────

  return (
    <AppLayout
      isAppLocked={isAppLocked}
      isOnline={isOnline}
      announcement={announcement}
      setAnnouncement={setAnnouncement}
      syncStatus={syncStatus}
      printerToast={printerToast}
      setPrinterToast={setPrinterToast}
      showPrinterToast={showPrinterToast}
      premiumState={premiumState}
      hasLowStock={hasLowStock}
    >
      {/* BlockedScreen overlay — eager (critical) */}
      {isUserBlocked && blockedUntilEpoch > 0 && (
        <BlockedScreen
          blockedUntilEpoch={blockedUntilEpoch}
          warningCount={blockWarningCount}
          userId={user?.id || ''}
          onUnblocked={() => { setIsUserBlocked(false); setBlockedUntilEpoch(0); }}
        />
      )}

      {/* Eager tabs — always in initial bundle */}
      {activeTab === 'dashboard' && <Dashboard />}
      {activeTab === 'tables' && (
        <OrderMenu
          tables={tables}
          selectedTableId={selectedTableId}
          onSelectTable={setSelectedTableId}
          onUpdateOrder={handleUpdateOrder}
          onPlaceOrder={handlePlaceOrder}
          onSettleBill={handleSettleBill}
        />
      )}

      {/* Lazy tabs — loaded on first visit */}
      <Suspense fallback={<PageLoader />}>
        {activeTab === 'quick'        && <QuickBilling />}
        {activeTab === 'menu'         && <Menu />}
        {(activeTab === 'settings' || activeTab === 'profile') && <RestaurantSettings />}
        {activeTab === 'reports'      && <Reports />}
        {(activeTab === 'customers' || activeTab === 'khata') && (
          <Customers initialSubTab={activeTab === 'khata' ? 'khata' : 'crm'} />
        )}
        {activeTab === 'staff'        && <StaffManagement />}
        {activeTab === 'stock'        && <StockManagement />}
        {activeTab === 'kot'          && <KOTManagement />}
        {activeTab === 'help'         && <HelpSupport />}

        {activeTab === 'subscription' && (
          <Subscription
            subscriptionState={premiumState}
            onActivationSuccess={() => setActiveTab('dashboard')}
          />
        )}
      </Suspense>
    </AppLayout>
  );
}

