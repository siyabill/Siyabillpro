import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutGrid, BookOpen, HelpCircle, Crown, Sun, Moon,
  Zap, LayoutDashboard, BarChart3, Printer, Package, ChefHat, Eye,
  Settings, Store, LogOut, CheckCircle2, XCircle,
  Unplug, AlertTriangle, Megaphone, Users, Bell, UserCheck
} from 'lucide-react';
import { db, useLiveQuery, notifyGlobalChange, getNextKotNumber, supabase, triggerPull } from '../db';
import StaffPinModal from './StaffPinModal';
// ThermalPrinter loaded dynamically on button click to keep printer.ts out of initial bundle
import { useApp } from '../contexts/AppContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from './Toast';
import { SyncStatus, PrinterToast } from '../hooks/useAppSetup';
import type { PremiumState } from '../hooks/usePremium';

interface AppLayoutProps {
  isAppLocked: boolean;
  isOnline: boolean;
  announcement: string;
  setAnnouncement: (v: string) => void;
  syncStatus: SyncStatus;
  printerToast: PrinterToast;
  setPrinterToast: React.Dispatch<React.SetStateAction<PrinterToast>>;
  showPrinterToast: (type: 'connected' | 'disconnected' | 'error', message: string) => void;
  premiumState: PremiumState;
  hasLowStock: boolean;
  children: React.ReactNode;
}

export function AppLayout({
  isAppLocked,
  isOnline,
  announcement,
  setAnnouncement,
  syncStatus,
  printerToast,
  setPrinterToast,
  showPrinterToast,
  premiumState,
  hasLowStock,
  children,
}: AppLayoutProps) {
  const { user, activeTab, setActiveTab, logout, activeShift, canAccessTab } = useApp();
  const { toggleTheme, isDark } = useTheme();
  const { showToast } = useToast();
  const [showProfileMenu, setShowProfileMenu] = React.useState(false);
  const [showMobileMenu, setShowMobileMenu] = React.useState(false);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const handleRetryReconnect = async () => {
    if (!supabase || reconnecting) return;
    setReconnecting(true);
    try {
      const { error } = await supabase.from('restaurant_profile').select('id').limit(1);
      if (error) throw error;
      triggerPull(false);
      showToast('Cloud connection restored!', 'success');
    } catch {
      showToast('Still unable to reach server. Check your internet connection.', 'error');
    } finally {
      setReconnecting(false);
    }
  };

  const [showPendingOrdersModal, setShowPendingOrdersModal] = useState(false);
  const selfOrders = useLiveQuery(() => db.selfOrders.toArray(), [], 'self_orders') || [];
  const pendingOrders = selfOrders.filter(o => o.status === 'pending');

  const lastPendingCountRef = useRef<number | null>(null);
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);
  const approvingOrdersRef = useRef<Set<string>>(new Set());

  const getSharedAudioContext = (): AudioContext | null => {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtxRef.current || sharedAudioCtxRef.current.state === 'closed') {
      sharedAudioCtxRef.current = new AudioCtx();
    }
    if (sharedAudioCtxRef.current.state === 'suspended') {
      sharedAudioCtxRef.current.resume().catch(() => {});
    }
    return sharedAudioCtxRef.current;
  };

  useEffect(() => {
    return () => {
      if (sharedAudioCtxRef.current && sharedAudioCtxRef.current.state !== 'closed') {
        sharedAudioCtxRef.current.close().catch(() => {});
      }
      sharedAudioCtxRef.current = null;
    };
  }, []);

  useEffect(() => {
    const totalNewOrders = pendingOrders.length;
    if (lastPendingCountRef.current === null) {
      lastPendingCountRef.current = totalNewOrders;
      return;
    }
    const lastTotalCount = lastPendingCountRef.current;

    if (totalNewOrders > lastTotalCount) {
      try {
        const audioContext = getSharedAudioContext();
        if (audioContext) {
          const playBeep = (freq: number, duration: number, delay: number) => {
            setTimeout(() => {
              const osc = audioContext.createOscillator();
              const gain = audioContext.createGain();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(freq, audioContext.currentTime);
              gain.gain.setValueAtTime(0.3, audioContext.currentTime);
              osc.connect(gain);
              gain.connect(audioContext.destination);
              osc.start();
              osc.stop(audioContext.currentTime + duration);
            }, delay * 1000);
          };

          // Single beep for Table Dine-in self order
          playBeep(600, 0.15, 0);
        }
      } catch (e) {
        console.warn('Alert sound failed:', e);
      }
    }
    lastPendingCountRef.current = pendingOrders.length;
  }, [pendingOrders.length]);

  const handleApproveOrder = async (order: any) => {
    if (isAppLocked) {
      showToast('App is locked. Please activate a subscription first.', 'error');
      return;
    }
    if (approvingOrdersRef.current.has(order.id)) return;
    approvingOrdersRef.current.add(order.id);
    try {
      const freshSelf = await db.selfOrders.get(order.id);
      if (freshSelf && freshSelf.status !== 'pending') {
        showToast('This self-order has already been processed.', 'info');
        return;
      }

      // 1. Get the current active table orders
      const tableNum = Number(order.tableId);
      const activeTable = await db.activeOrders.get(tableNum);
      const existingOrders = activeTable?.orders || [];
      const mergedOrders = existingOrders.map((item: any) => ({ ...item }));

      for (const selfItem of order.items) {
        const selfVariant = selfItem.selectedVariant?.name || '';
        const existingItem = mergedOrders.find(
          (o: any) =>
            o.menuItem?.id === selfItem.menuItem?.id &&
            (o.selectedVariant?.name || '') === selfVariant
        );
        if (existingItem) {
          existingItem.quantity += selfItem.quantity;
        } else {
          mergedOrders.push({ ...selfItem });
        }
      }

      // 2. Update table active orders & status while preserving existing table metadata
      const nextPayload = {
        status: 'occupied' as const,
        orders: mergedOrders,
        tablePin: activeTable?.tablePin || Math.floor(100 + Math.random() * 900).toString(),
        customerName: activeTable?.customerName || order.customerName || undefined,
        customerPhone: activeTable?.customerPhone || order.customerPhone || undefined,
        discount: (activeTable as any)?.discount,
        discountType: (activeTable as any)?.discountType,
        discountReason: (activeTable as any)?.discountReason,
      };
      if (activeTable) {
        await db.activeOrders.update(tableNum, nextPayload as any);
      } else {
        await db.activeOrders.put({
          id: tableNum,
          ...nextPayload
        } as any);
      }

      // 3. Mark the self order as approved
      await db.selfOrders.update(order.id, { status: 'approved' });

      // 4. Create KDS order and trigger KOT printing
      const kotNum = await getNextKotNumber();
      await db.kdsOrders.add({
        id: crypto.randomUUID(),
        kotNumber: kotNum,
        tableOrType: `Table ${tableNum}`,
        items: order.items,
        status: 'pending',
        timestamp: Date.now()
      });

      try {
        const { ThermalPrinter } = await import('../printer');
        await ThermalPrinter.printKOT(tableNum, order.items, kotNum);
      } catch (printErr) {
        console.error('KOT auto-print failed:', printErr);
      }

      notifyGlobalChange('active_orders');
      showToast(`Table ${tableNum} self-order approved (KOT #${kotNum}).`, 'success');
    } catch (err: any) {
      console.error('Failed to approve order:', err);
      showToast(err?.message || 'Failed to approve self-order. Please try again.', 'error');
    } finally {
      approvingOrdersRef.current.delete(order.id);
    }
  };

  const handleRejectOrder = async (orderId: string) => {
    try {
      await db.selfOrders.update(orderId, { status: 'rejected' });
    } catch (err) {
      console.error('Failed to reject order:', err);
    }
  };


  const profileMenuRef = React.useRef<HTMLDivElement>(null);

  // Close profile dropdown on outside click
  React.useEffect(() => {
    if (!showProfileMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showProfileMenu]);

  const handleLogout = async () => { await logout(); };

  const profile = useLiveQuery(() => db.restaurantProfile.get('global'), [], 'restaurant_profile');
  const restaurantName = profile?.restaurantName || 'SIYA BILL';

  return (
    <div className="flex h-screen bg-[#FAFBFC] dark:bg-[#0B0F19] font-sans text-gray-900 dark:text-slate-100 overflow-hidden transition-colors duration-300">
      {/* Desktop Sidebar */}
      <div className="hidden md:flex w-[88px] glass-sidebar flex-col items-center py-4 z-10 transition-colors duration-300">
        <div className="w-10 h-10 rounded-xl overflow-hidden mb-3 shadow-lg shadow-orange-200/50 dark:shadow-orange-900/30 shrink-0 border border-orange-200/40 dark:border-orange-800/40 bg-white dark:bg-slate-900 flex items-center justify-center p-0.5">
          <img src="/icon.png" alt="Siya Bill" className="w-full h-full object-contain rounded-lg" />
        </div>
        <nav className="flex flex-col gap-1 w-full px-2 overflow-y-auto scrollbar-hide pb-2">
          {isAppLocked ? (
            <NavItem icon={<Crown size={14} className="text-red-500 animate-pulse" />} label="Premium" active={activeTab === 'subscription'} onClick={() => setActiveTab('subscription')} />
          ) : (
            <>
              {canAccessTab('dashboard') && <NavItem icon={<LayoutDashboard size={14} />} label="Dashboard" active={activeTab === 'dashboard'} onClick={() => setActiveTab('dashboard')} />}
              {canAccessTab('tables') && <NavItem icon={<LayoutGrid size={14} />} label="Dine-In" active={activeTab === 'tables'} onClick={() => setActiveTab('tables')} />}
              {canAccessTab('quick') && <NavItem icon={<Zap size={14} />} label="Quick" active={activeTab === 'quick'} onClick={() => setActiveTab('quick')} />}
              {canAccessTab('kot') && <NavItem icon={<ChefHat size={14} />} label="Kitchen" active={activeTab === 'kot'} onClick={() => setActiveTab('kot')} />}
              {canAccessTab('menu') && <NavItem icon={<BookOpen size={14} />} label="Menu" active={activeTab === 'menu'} onClick={() => setActiveTab('menu')} />}
              {canAccessTab('stock') && <NavItem
                icon={
                  <div className="relative">
                    <Package size={14} />
                    {hasLowStock && (
                      <span className="absolute -top-1 -right-1 flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                      </span>
                    )}
                  </div>
                }
                label="Stock" active={activeTab === 'stock'} onClick={() => setActiveTab('stock')}
              />}
              {canAccessTab('reports') && <NavItem icon={<BarChart3 size={14} />} label="Reports" active={activeTab === 'reports'} onClick={() => setActiveTab('reports')} />}
              {canAccessTab('customers') && <NavItem icon={<Users size={14} />} label="Customers" active={activeTab === 'customers' || activeTab === 'khata'} onClick={() => setActiveTab('customers')} />}
              {canAccessTab('staff') && <NavItem icon={<UserCheck size={14} />} label="Staff" active={activeTab === 'staff'} onClick={() => setActiveTab('staff')} />}
              {canAccessTab('settings') && <NavItem icon={<Settings size={14} />} label="Settings" active={activeTab === 'settings' || activeTab === 'profile'} onClick={() => setActiveTab('settings')} />}
              <NavItem icon={<HelpCircle size={14} />} label="Help" active={activeTab === 'help'} onClick={() => setActiveTab('help')} />
              {canAccessTab('subscription') && <NavItem icon={<Crown size={14} className="text-amber-500" />} label="Premium" active={activeTab === 'subscription'} onClick={() => setActiveTab('subscription')} />}
            </>
          )}
        </nav>
        <div className="mt-auto pt-4 border-t border-gray-100 dark:border-slate-800 w-full flex justify-center">
          <span className="text-xs font-black text-gray-300 dark:text-slate-600 tracking-tighter">V{import.meta.env.VITE_APP_VERSION || '0.0.1'}</span>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden relative pb-[64px] md:pb-0">
        {/* Online-Only Fast Reconnect Banner */}
        {(!isOnline || syncStatus === 'error') && (
          <div className="bg-amber-600 text-white px-5 py-2 flex items-center justify-between gap-3 text-xs font-bold shrink-0 shadow-md">
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0 animate-pulse" />
              {!isOnline
                ? 'Internet disconnected — online billing paused until connection returns.'
                : 'Cloud sync interrupted — please check your internet connection.'}
            </span>
            <button
              onClick={handleRetryReconnect}
              disabled={reconnecting}
              className="px-3 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-[10px] font-black uppercase tracking-wider shrink-0 disabled:opacity-50"
            >
              {reconnecting ? 'Checking...' : 'Retry Now'}
            </button>
          </div>
        )}

        {/* Global Announcement Banner */}
        {announcement && (
          <div className="bg-gradient-to-r from-orange-500 via-pink-500 to-purple-600 text-white px-6 py-3 flex items-center justify-between shadow-lg text-xs md:text-sm font-bold tracking-wide border-b border-orange-500/20 shrink-0 relative overflow-hidden group">
            <div className="absolute inset-0 bg-white/10 opacity-20 group-hover:opacity-30 transition-opacity pointer-events-none" />
            <div className="flex items-center gap-3 relative z-10">
              <div className="bg-white/20 p-1.5 rounded-xl animate-bounce shadow-sm shrink-0">
                <Megaphone size={16} className="text-white" />
              </div>
              <span className="flex items-center gap-2 flex-1 min-w-0">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                </span>
                <span className="font-sans tracking-normal leading-relaxed text-slate-50 line-clamp-2 flex-1 min-w-0">{announcement}</span>
              </span>
            </div>
            <button onClick={() => setAnnouncement('')} className="hover:bg-white/25 bg-white/10 text-white text-xs font-black rounded-xl transition-all font-sans border border-white/20 px-3 py-1 relative z-10 active:scale-95 shrink-0 cursor-pointer shadow-sm hover:shadow">
              Dismiss
            </button>
          </div>
        )}

        {/* Header */}
        <header className="glass-header px-4 md:px-8 py-2.5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 sm:gap-0 relative z-50 transition-colors duration-300">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg md:text-xl font-black text-gray-800 dark:text-slate-100 tracking-tight transition-colors truncate max-w-[240px] sm:max-w-[450px] lg:max-w-[600px]">
              {restaurantName.toUpperCase()}
            </h1>
            <div className="flex items-center gap-3 mt-0.5">
              <p className="text-xs font-bold text-orange-500 tracking-widest uppercase">SIYA BILL SYSTEM</p>
              {syncStatus === 'synced' && (
                <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-green-50 dark:bg-green-950/30 text-green-600 dark:text-green-400 border-green-100 dark:border-green-900/40 transition-colors" title="Online: All data is backed up and synced to the cloud.">
                  <div className="w-1.5 h-1.5 rounded-full bg-green-500" />Online
                </div>
              )}
              {syncStatus === 'syncing' && (
                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 border-blue-100 dark:border-blue-900/40 animate-pulse transition-colors" title="Syncing: Syncing local edits to the cloud...">
                  <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />Syncing to Cloud
                </div>
              )}
              {syncStatus === 'error' && (
                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 border-red-100 dark:border-red-900/40 transition-colors" title="Sync Error: Could not sync local edits.">
                  <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-bounce" />Sync Error
                </div>
              )}
              {(syncStatus === 'offline' || !isOnline) && (
                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-900/40 transition-colors" title="Offline: Using local cached data.">
                  <div className="w-1.5 h-1.5 rounded-full bg-amber-500" />Offline
                </div>
              )}
              {premiumState.isTrial && !premiumState.isExpired && (
                <button onClick={() => setActiveTab('subscription')} className="flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200 transition-colors cursor-pointer active:scale-95" title="Click to activate premium">
                  <Crown size={10} className="text-amber-500 fill-amber-500 animate-bounce" />
                  {premiumState.daysLeft} {premiumState.daysLeft === 1 ? 'Day' : 'Days'} Trial Left
                </button>
              )}
              {premiumState.isPremium && !premiumState.isTrial && (
                <button onClick={() => setActiveTab('subscription')} className="flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-tighter border shadow-sm bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/30 dark:hover:bg-indigo-900/40 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-900/40 transition-all cursor-pointer active:scale-95" title="Click to view subscription details">
                  <Crown size={10} className="text-indigo-500 fill-indigo-500 animate-pulse" />Premium Active
                </button>
              )}
            </div>
          </div>

          {/* Quick Billing shortcut */}
          {!isAppLocked && (
          <div className="hidden md:flex flex-1 justify-center">
            <button
              onClick={() => setActiveTab('quick')}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-full font-black text-xs uppercase tracking-wider transition-all duration-300 shadow-md border active:scale-95 ${
                activeTab === 'quick'
                  ? 'bg-gradient-to-r from-orange-500 to-orange-600 text-white border-orange-500 shadow-orange-200/50'
                  : 'bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-700/50'
              }`}
            >
              <Zap size={14} className={activeTab === 'quick' ? 'animate-bounce' : ''} />
              Quick Billing
            </button>
          </div>
          )}

          <div className="flex items-center gap-2 md:gap-4 w-full sm:w-auto justify-end">
            {!isAppLocked && (
            <>
            <button
              onClick={async () => { const { ThermalPrinter } = await import('../printer'); ThermalPrinter.connect(true).then(() => showPrinterToast('connected', '🖨️ Printer switched successfully!')).catch(() => showPrinterToast('error', '⚠️ Printer switch failed!')); }}
              className="hidden md:flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 dark:bg-purple-950/30 text-purple-600 dark:text-purple-400 hover:bg-purple-100 dark:hover:bg-purple-900/40 rounded-full font-bold border border-purple-100 dark:border-purple-900/30 transition-colors text-xs shadow-sm"
              title="View & Switch Printers"
            >
              <Eye size={14} /><span className="hidden lg:inline">View Printers</span>
            </button>
            <button
              onClick={async () => { const { ThermalPrinter } = await import('../printer'); ThermalPrinter.connect().then(() => showPrinterToast('connected', '🖨️ Printer Connected Successfully!')).catch(() => showPrinterToast('error', '⚠️ Printer connect failed! Check connection.')); }}
              className="flex items-center gap-1.5 px-2 md:px-3 py-1.5 bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-full font-bold border border-blue-100 dark:border-blue-900/30 transition-colors text-xs shadow-sm"
            >
              <Printer size={14} /><span className="hidden md:inline">Connect Printer</span>
            </button>

            {/* Self-Orders Notification Bell */}
            <button
              onClick={() => setShowPendingOrdersModal(true)}
              className="relative p-2 rounded-xl bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 transition-all duration-300 text-gray-600 dark:text-slate-300 hover:text-indigo-500 dark:hover:text-indigo-400 border border-gray-200/50 dark:border-slate-700/50 shadow-sm cursor-pointer"
              title="Dine-in Self Orders"
            >
              <Bell size={16} className={pendingOrders.length > 0 ? 'animate-bounce text-indigo-650 dark:text-indigo-400' : ''} />
              {pendingOrders.length > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 w-4">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-4 w-4 bg-red-500 text-[9px] font-black text-white items-center justify-center">
                    {pendingOrders.length}
                  </span>
                </span>
              )}
            </button>

            {/* Help & Support Header Shortcut */}
            <button
              onClick={() => setActiveTab('help')}
              className={`p-2 rounded-xl transition-all duration-300 border shadow-sm cursor-pointer ${
                activeTab === 'help'
                  ? 'bg-orange-500 text-white border-orange-500 shadow-orange-500/20 scale-105'
                  : 'bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-600 dark:text-slate-300 hover:text-orange-500 dark:hover:text-orange-400 border-gray-200/50 dark:border-slate-700/50'
              }`}
              title="Help & Support"
            >
              <HelpCircle size={16} />
            </button>

            {/* Settings Header Shortcut */}
            {canAccessTab('settings') && (
            <button
              onClick={() => setActiveTab('settings')}
              className={`p-2 rounded-xl transition-all duration-300 border shadow-sm cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-indigo-600/20 scale-105'
                  : 'bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-600 dark:text-slate-300 hover:text-indigo-500 dark:hover:text-indigo-400 border-gray-200/50 dark:border-slate-700/50'
              }`}
              title="System Settings"
            >
              <Settings size={16} />
            </button>
            )}
            </>
            )}

            {/* Shift / Role PIN Switcher */}
            <button
              onClick={() => setShowShiftModal(true)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full font-bold border transition-colors text-xs shadow-sm cursor-pointer ${
                activeShift
                  ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-500'
                  : 'bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 border-indigo-100 dark:border-indigo-900/30 hover:bg-indigo-100'
              }`}
              title="Switch Staff Shift (4-digit PIN)"
            >
              <UserCheck size={14} />
              <span className="hidden lg:inline">{activeShift ? `${activeShift.name} (${activeShift.role})` : 'Owner'}</span>
            </button>

            {/* Theme Toggle */}
            <button onClick={toggleTheme} className="p-2 rounded-xl bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 transition-all duration-300 text-gray-600 dark:text-slate-300 hover:text-orange-500 dark:hover:text-orange-400 border border-gray-200/50 dark:border-slate-700/50 shadow-sm cursor-pointer" title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}>
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            {/* Profile Dropdown */}
            <div className="relative z-50" ref={profileMenuRef}>
              <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-950/50 flex items-center justify-center border border-indigo-200 dark:border-indigo-800/60 cursor-pointer hover:bg-indigo-200 dark:hover:bg-indigo-900/50 transition-colors shadow-sm" title={user?.email || 'User'} onClick={() => setShowProfileMenu(!showProfileMenu)}>
                <span className="font-bold text-indigo-700 dark:text-indigo-300 text-sm">{user?.email ? user.email.charAt(0).toUpperCase() : 'U'}</span>
              </div>
              {showProfileMenu && (
                <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-[#0f172a] rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-800 overflow-hidden z-[100] transition-colors animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-slate-800 bg-gray-50/80 dark:bg-slate-800/40">
                    <p className="text-[10px] text-gray-400 dark:text-slate-400 font-black uppercase tracking-wider">Signed in as</p>
                    <p className="text-xs font-bold text-gray-800 dark:text-slate-100 truncate mt-0.5">{user?.email}</p>
                  </div>
                  <div className="p-1.5 space-y-0.5">
                    <button onClick={() => { setActiveTab('settings'); setShowProfileMenu(false); }} className="w-full text-left px-3 py-2 text-xs font-bold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-xl transition-colors flex items-center gap-2 cursor-pointer">
                      <Settings size={14} className="text-indigo-500" /> Settings & Profile
                    </button>
                    <button onClick={() => { setActiveTab('subscription'); setShowProfileMenu(false); }} className="w-full text-left px-3 py-2 text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/20 rounded-xl transition-colors flex items-center gap-2 cursor-pointer">
                      <Crown size={14} className="text-amber-500" /> Premium Plan
                    </button>
                    <button onClick={() => { setActiveTab('help'); setShowProfileMenu(false); }} className="w-full text-left px-3 py-2 text-xs font-bold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-xl transition-colors flex items-center gap-2 cursor-pointer">
                      <HelpCircle size={14} className="text-orange-500" /> Help &amp; Support
                    </button>
                    <div className="my-1 border-t border-gray-100 dark:border-slate-800" />
                    <button onClick={handleLogout} className="w-full text-left px-3 py-2 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-xl transition-colors flex items-center gap-2 cursor-pointer">
                      <LogOut size={14} /> Log out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 px-6 pt-6 pb-0 md:pb-6 overflow-y-auto h-full min-h-0 bg-[#FAFBFC] dark:bg-[#0B0F19] transition-colors duration-300">
          {children}
        </main>

        {/* Printer Toast */}
        <div className={`fixed bottom-8 left-1/2 -translate-x-1/2 z-[200] transition-all duration-500 ease-out ${printerToast.show ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-8 scale-95 pointer-events-none'}`}>
          <div className={`flex items-center gap-4 px-6 py-4 rounded-2xl shadow-2xl border-2 min-w-[280px] w-[90vw] max-w-[420px] backdrop-blur-xl transition-colors ${
            printerToast.type === 'connected' ? 'bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-950/60 dark:to-emerald-950/60 border-green-200 dark:border-green-800/50'
            : printerToast.type === 'disconnected' ? 'bg-gradient-to-r from-red-50 to-orange-50 dark:from-red-950/60 dark:to-orange-950/60 border-red-200 dark:border-red-800/50'
            : 'bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-950/60 dark:to-yellow-950/60 border-amber-200 dark:border-amber-800/50'
          }`}>
            <div className={`p-3 rounded-xl transition-colors ${
              printerToast.type === 'connected' ? 'bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400'
              : printerToast.type === 'disconnected' ? 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400'
              : 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400'
            }`}>
              {printerToast.type === 'connected' ? <CheckCircle2 size={28} /> : printerToast.type === 'disconnected' ? <Unplug size={28} /> : <AlertTriangle size={28} />}
            </div>
            <div className="flex-1">
              <p className={`font-black text-sm transition-colors ${
                printerToast.type === 'connected' ? 'text-green-800 dark:text-green-300'
                : printerToast.type === 'disconnected' ? 'text-red-800 dark:text-red-300'
                : 'text-amber-800 dark:text-amber-300'
              }`}>
                {printerToast.type === 'connected' ? 'Printer Connected' : printerToast.type === 'disconnected' ? 'Printer Disconnected' : 'Printer Error'}
              </p>
              <p className="text-xs text-gray-600 dark:text-slate-400 font-medium mt-0.5 transition-colors">{printerToast.message}</p>
            </div>
            <button onClick={() => setPrinterToast(prev => ({ ...prev, show: false }))} className="text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 transition-colors p-1" title="Close" aria-label="Close">
              <XCircle size={20} />
            </button>
          </div>
          {printerToast.show && (
            <div className="mt-1 h-1 rounded-full overflow-hidden bg-gray-200/50 dark:bg-slate-700/50 mx-4">
              <div className={`h-full rounded-full animate-shrink ${printerToast.type === 'connected' ? 'bg-green-400' : printerToast.type === 'disconnected' ? 'bg-red-400' : 'bg-amber-400'}`} />
            </div>
          )}
        </div>

        {/* Mobile Bottom Nav */}
        <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border-t border-gray-200/60 dark:border-slate-800/60 flex items-center justify-around py-2 px-1 z-50 shadow-[0_-4px_24px_rgba(0,0,0,0.05)] dark:shadow-[0_-4px_24px_rgba(0,0,0,0.3)] transition-colors duration-300">
          {isAppLocked ? (
            <MobileNavItem icon={<Crown size={20} className="text-red-500 animate-pulse" />} label="Premium" active={activeTab === 'subscription'} onClick={() => { setActiveTab('subscription'); setShowMobileMenu(false); }} />
          ) : (
            <>
              <MobileNavItem icon={<LayoutDashboard size={20} />} label="Dash" active={activeTab === 'dashboard'} onClick={() => { setActiveTab('dashboard'); setShowMobileMenu(false); }} />
              <MobileNavItem icon={<Zap size={20} />} label="Quick" active={activeTab === 'quick'} onClick={() => { setActiveTab('quick'); setShowMobileMenu(false); }} />
              <MobileNavItem icon={<LayoutGrid size={20} />} label="Dine-In" active={activeTab === 'tables'} onClick={() => { setActiveTab('tables'); setShowMobileMenu(false); }} />
              <MobileNavItem icon={<ChefHat size={20} />} label="KOT" active={activeTab === 'kot'} onClick={() => { setActiveTab('kot'); setShowMobileMenu(false); }} />
              <MobileNavItem icon={<Store size={20} />} label="More" active={showMobileMenu} onClick={() => setShowMobileMenu(!showMobileMenu)} />
            </>
          )}
        </div>

        {/* Mobile "More" modal */}
        {showMobileMenu && !isAppLocked && (
          <div className="md:hidden fixed inset-0 z-40 flex flex-col justify-end">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowMobileMenu(false)} />
            <div className="bg-white dark:bg-[#0f172a] rounded-t-3xl pb-[80px] pt-4 px-4 w-full relative animate-in slide-in-from-bottom-10 shadow-2xl transition-colors border-t border-gray-100 dark:border-slate-800">
              <div className="w-12 h-1.5 bg-gray-200 dark:bg-slate-800 rounded-full mx-auto mb-4" />
              <h3 className="font-bold text-gray-800 dark:text-slate-100 px-2 mb-2">More Options</h3>
              <div className="grid grid-cols-4 gap-2">

                <MobileMenuButton icon={<BarChart3 size={20} />} label="Reports" active={activeTab === 'reports'} onClick={() => { setActiveTab('reports'); setShowMobileMenu(false); }} />
                <MobileMenuButton icon={<Users size={20} />} label="Customers" active={activeTab === 'customers' || activeTab === 'khata'} onClick={() => { setActiveTab('customers'); setShowMobileMenu(false); }} />
                <MobileMenuButton icon={<UserCheck size={20} />} label="Staff" active={activeTab === 'staff'} onClick={() => { setActiveTab('staff'); setShowMobileMenu(false); }} />
                <MobileMenuButton icon={<BookOpen size={20} />} label="Menu" active={activeTab === 'menu'} onClick={() => { setActiveTab('menu'); setShowMobileMenu(false); }} />
                <MobileMenuButton
                  icon={<div className="relative"><Package size={20} />{hasLowStock && (<span className="absolute -top-1 -right-1 flex h-2 w-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" /><span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" /></span>)}</div>}
                  label="Stock" active={activeTab === 'stock'} onClick={() => { setActiveTab('stock'); setShowMobileMenu(false); }}
                />
                <MobileMenuButton icon={<Settings size={20} />} label="Settings" active={activeTab === 'settings' || activeTab === 'profile'} onClick={() => { setActiveTab('settings'); setShowMobileMenu(false); }} />
                <MobileMenuButton icon={<HelpCircle size={20} />} label="Help" active={activeTab === 'help'} onClick={() => { setActiveTab('help'); setShowMobileMenu(false); }} />
                <MobileMenuButton icon={<Crown size={20} className="text-amber-500" />} label="Premium" active={activeTab === 'subscription'} onClick={() => { setActiveTab('subscription'); setShowMobileMenu(false); }} />
              </div>
            </div>
          </div>
        )}

        {/* Dine-in Self Orders Approval Modal */}
        {showPendingOrdersModal && (
          <div className="fixed inset-0 bg-black/45 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white dark:bg-slate-900 border border-gray-150 dark:border-slate-800 rounded-3xl w-full max-w-lg overflow-hidden flex flex-col shadow-2xl animate-fade-in text-gray-800 dark:text-slate-100">
              
              {/* Modal Header */}
              <div className="px-6 py-4.5 border-b border-gray-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-950/20">
                <div className="flex items-center gap-2">
                  <div className="p-2 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-650 dark:text-indigo-400 rounded-xl">
                    <Bell size={16} className="animate-bounce" />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-gray-850 dark:text-slate-200">Dine-in Self Orders</h2>
                    <p className="text-[9px] text-gray-400 font-bold uppercase mt-0.5 tracking-wider">Pending Cashier Approval</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowPendingOrdersModal(false)}
                  className="text-xs font-bold text-gray-400 hover:text-gray-650 dark:hover:text-slate-350 cursor-pointer"
                >
                  Close
                </button>
              </div>

              {/* Modal Content */}
              <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4 max-h-[30rem] scrollbar-hide">
                {pendingOrders.length === 0 ? (
                  <div className="text-center py-12 flex flex-col items-center gap-2">
                    <CheckCircle2 size={32} className="text-green-500" />
                    <p className="text-xs font-bold text-gray-400 dark:text-slate-500">All caught up! No pending self orders.</p>
                  </div>
                ) : (
                  pendingOrders.map((ord) => (
                    <div key={ord.id} className="p-4 bg-slate-50 dark:bg-slate-950/20 border border-gray-150 dark:border-slate-800/80 rounded-2xl flex flex-col gap-3">
                      <div className="flex justify-between items-center border-b border-gray-100 dark:border-slate-800 pb-2.5">
                        <div>
                          <span className="font-extrabold text-xs text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/30 px-2.5 py-0.5 rounded-full border border-orange-200/20">
                            Table {ord.tableId}
                          </span>
                          <span className="text-[10px] text-gray-400 font-bold ml-2">
                            {new Date(ord.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div className="text-[10px] font-black text-gray-500 dark:text-slate-400">
                          {ord.customerName} ({ord.customerPhone})
                        </div>
                      </div>

                      {/* Items List */}
                      <div className="flex flex-col gap-1.5 pl-1.5">
                        {ord.items.map((item: any, idx: number) => (
                          <div key={idx} className="flex justify-between items-center text-[11px] font-bold text-gray-650 dark:text-slate-300">
                            <span>{item.menuItem?.name || item.name} <span className="text-indigo-650 dark:text-indigo-400 font-black">x{item.quantity}</span></span>
                            <span>₹{((item.menuItem?.price || item.price || 0) * item.quantity).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>

                      {/* Action Buttons */}
                      <div className="flex gap-2.5 mt-2 pt-2.5 border-t border-gray-100 dark:border-slate-800">
                        <button
                          onClick={() => handleRejectOrder(ord.id)}
                          className="flex-1 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/10 dark:hover:bg-red-900/20 text-red-600 dark:text-red-400 font-extrabold text-[10px] rounded-xl transition-all cursor-pointer flex justify-center items-center gap-1 border border-red-200/10"
                        >
                          <XCircle size={12} />
                          Reject
                        </button>
                        <button
                          onClick={() => handleApproveOrder(ord)}
                          className="flex-1 py-2 bg-green-600 hover:bg-green-700 text-white font-extrabold text-[10px] rounded-xl transition-all cursor-pointer flex justify-center items-center gap-1 shadow-md shadow-green-500/10"
                        >
                          <CheckCircle2 size={12} />
                          Approve &amp; KOT
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

            </div>

          </div>
        )}
      </div>
      {/* Staff Role 4-Digit PIN Switcher Modal */}
      <StaffPinModal isOpen={showShiftModal} onClose={() => setShowShiftModal(false)} />
    </div>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

function NavItem({ icon, label, active, onClick, disabled = false }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <div
      onClick={() => { if (!disabled) onClick(); }}
      className={`relative flex flex-col items-center justify-center w-full py-2 rounded-xl transition-all duration-300 shrink-0 group ${disabled
        ? 'opacity-40 cursor-not-allowed grayscale'
        : 'cursor-pointer ' + (active
          ? 'bg-gradient-to-r from-orange-500/10 to-orange-600/5 dark:from-orange-500/20 dark:to-orange-600/10 text-orange-600 dark:text-orange-400 shadow-sm'
          : 'text-gray-400 dark:text-slate-500 hover:bg-gray-50 dark:hover:bg-slate-800/50 hover:text-gray-600 dark:hover:text-slate-200')
      }`}
      title={disabled ? 'Available only when online' : ''}
    >
      {active && <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-gradient-to-b from-orange-500 to-orange-600 shadow-sm shadow-orange-500/30" />}
      <div className={`transition-all duration-300 ${active ? 'scale-110 -translate-y-0.5' : 'group-hover:scale-110 group-hover:-translate-y-0.5'}`}>{icon}</div>
      <span className={`text-[9px] mt-1 font-bold uppercase tracking-wider transition-all duration-300 ${active ? 'opacity-100' : 'opacity-70 group-hover:opacity-100'}`}>{label}</span>
    </div>
  );
}

function MobileNavItem({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <div onClick={onClick} className={`relative flex flex-col items-center justify-center w-14 sm:w-16 py-1 rounded-xl transition-all duration-300 cursor-pointer ${active ? 'text-orange-600 dark:text-orange-400' : 'text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300'}`}>
      <div className={`transition-all duration-300 ${active ? '-translate-y-1 scale-110 drop-shadow-md' : ''}`}>{icon}</div>
      <span className="text-xs mt-0.5 font-bold tracking-tight transition-all duration-300 opacity-90">{label}</span>
      {active && <div className="w-1 h-1 bg-orange-600 rounded-full mt-0.5 absolute bottom-1.5" />}
    </div>
  );
}

function MobileMenuButton({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <div onClick={onClick} className={`flex flex-col items-center justify-center p-3 rounded-2xl transition-all duration-200 cursor-pointer ${active ? 'bg-orange-50 dark:bg-orange-950/20 text-orange-600 dark:text-orange-400 border border-orange-100 dark:border-orange-900/30' : 'bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 border border-transparent dark:border-slate-800'}`}>
      {icon}
      <span className="text-xs mt-1.5 font-bold text-center">{label}</span>
    </div>
  );
}
