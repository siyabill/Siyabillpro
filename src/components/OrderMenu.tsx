import { useState, useEffect, useRef, useMemo } from 'react';
import { Table, OrderItem, MenuItem, mergeOrderItems, MergedTableSnapshot } from '../types';
import { DBMenuItem, DBCategory, db, getNextKotNumber, settleBillAtomic, checkCustomerCreditLimit, normalizePhone, findCustomerByPhone } from '../db';
import { calculateBillTotals } from '../utils/billingMath';
import { useLiveQuery } from '../db';
import { Plus, Minus, Star, UserPlus, Tag, Printer, ArrowLeft, Trash2, ChevronLeft, ChevronRight, X, CheckCircle, GitMerge, Undo2, MessageCircle } from 'lucide-react';
import { shareBillOnWhatsApp } from '../utils/whatsappBillShare';
import { trackEvent } from '../utils/analytics';
import { ThermalPrinter } from '../printer';
import { useToast } from './Toast';
import { useApp } from '../contexts/AppContext';
import TableGrid from './TableGrid';
import CustomerModal from './CustomerModal';
import DiscountModal from './DiscountModal';
import CustomItemModal from './CustomItemModal';
import ConfirmModal from './ConfirmModal';
import TableMergeModal from './TableMergeModal';

interface Props {
  tables: Table[];
  selectedTableId: number | null;
  onSelectTable: (id: number | null) => void;
  onUpdateOrder: (tableId: number, orders: OrderItem[]) => void;
  onPlaceOrder: (tableId: number, orders?: OrderItem[]) => void | Promise<void>;
  onSettleBill: (tableId: number, paymentMethod: string) => void | Promise<void>;
}

export default function OrderMenu({ tables, selectedTableId, onSelectTable, onUpdateOrder, onPlaceOrder, onSettleBill }: Props) {
  const { showToast } = useToast();
  const { categoryLayout, setActiveTab } = useApp();
  const table = selectedTableId ? tables.find(t => t.id === selectedTableId) || null : null;
  const categories = useLiveQuery(() => db.categories.toArray(), [], 'categories');
  const menuItems = useLiveQuery(() => db.menuItems.toArray(), [], 'menu_items');
  const stockItems = useLiveQuery(() => db.stockItems.toArray(), [], 'stock_items');

  const [activeCategory, setActiveCategory] = useState<string>('');
  const [variantModalItem, setVariantModalItem] = useState<DBMenuItem | null>(null);
  const [showMobileCart, setShowMobileCart] = useState<boolean>(false);

  const [discountAmount, setDiscountAmount] = useState<string>('');
  const [discountType, setDiscountType] = useState<'amount' | 'percentage'>('amount');
  const [discountReason, setDiscountReason] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [showCustomer, setShowCustomer] = useState<boolean>(false);
  const [showDiscount, setShowDiscount] = useState<boolean>(false);
  const [showCustomItem, setShowCustomItem] = useState<boolean>(false);
  const [showClearConfirm, setShowClearConfirm] = useState<boolean>(false);
  const [showMergeModal, setShowMergeModal] = useState<boolean>(false);
  const [mergeTargetTableId, setMergeTargetTableId] = useState<number | null>(null);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'UPI' | 'Card' | 'Credit' | 'Unpaid'>('Cash');

  useEffect(() => {
    const autofillStandard = async () => {
      if (customerName.trim()) return;
      const clean = normalizePhone(customerPhone);
      if (clean.length === 10) {
        const match = await findCustomerByPhone(clean);
        if (match && match.name) {
          setCustomerName(match.name);
        }
      }
    };
    autofillStandard();
  }, [customerPhone]);
  const [showKdsConfirm, setShowKdsConfirm] = useState<boolean>(false);
  const [pendingKdsData, setPendingKdsData] = useState<{ newItemsToPrint: OrderItem[], kotNum: string } | null>(null);
  const [localOrders, setLocalOrders] = useState<OrderItem[]>([]);
  const [pendingKotNum, setPendingKotNum] = useState<string | null>(null);
  const [settledBillData, setSettledBillData] = useState<{ total: number; billNumber: number; tableLabel?: string; billRecord?: any } | null>(null);

  useEffect(() => {
    if (localOrders.length === 0) {
      setShowMobileCart(false);
      setPendingKotNum(null);
    }
  }, [localOrders.length]);

  const lastTableIdRef = useRef<number | null>(null);
  const isPrintingRef = useRef(false);
  const categoryContainerRef = useRef<HTMLDivElement>(null);

  const pendingUpdateRef = useRef<{ tableId: number; orders: OrderItem[] } | null>(null);
  const debouncedUpdateRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isUnmergingRef = useRef(false);
  const lastSavedOrdersStrRef = useRef<string>('');

  const syncActiveCartToStorage = (tableId: number, orders: OrderItem[]) => {
    try {
      if (orders && orders.length > 0) {
        localStorage.setItem(`table_active_cart_${tableId}`, JSON.stringify(orders));
      } else {
        localStorage.removeItem(`table_active_cart_${tableId}`);
      }
    } catch (_) { }
  };

  const cancelPendingUpdate = () => {
    if (debouncedUpdateRef.current) {
      clearTimeout(debouncedUpdateRef.current);
      debouncedUpdateRef.current = null;
    }
    pendingUpdateRef.current = null;
  };

  const flushPendingUpdate = () => {
    if (debouncedUpdateRef.current) {
      clearTimeout(debouncedUpdateRef.current);
      debouncedUpdateRef.current = null;
    }
    if (pendingUpdateRef.current) {
      const { tableId, orders } = pendingUpdateRef.current;
      lastSavedOrdersStrRef.current = JSON.stringify(orders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));
      syncActiveCartToStorage(tableId, orders);
      onUpdateOrder(tableId, orders);
      pendingUpdateRef.current = null;
    }
  };

  const queueUpdateOrder = (tableId: number, newOrders: OrderItem[]) => {
    pendingUpdateRef.current = { tableId, orders: newOrders };
    syncActiveCartToStorage(tableId, newOrders);
    lastSavedOrdersStrRef.current = JSON.stringify(newOrders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));

    if (debouncedUpdateRef.current) {
      clearTimeout(debouncedUpdateRef.current);
    }
    debouncedUpdateRef.current = setTimeout(async () => {
      if (pendingUpdateRef.current && pendingUpdateRef.current.tableId === tableId) {
        const ordersToSave = pendingUpdateRef.current.orders;
        try {
          await onUpdateOrder(tableId, ordersToSave);
        } finally {
          if (pendingUpdateRef.current?.orders === ordersToSave) {
            pendingUpdateRef.current = null;
          }
        }
      }
    }, 400); // Responsive 400ms debounce
  };

  // Flush on unmount
  useEffect(() => {
    return () => {
      if (debouncedUpdateRef.current) {
        clearTimeout(debouncedUpdateRef.current);
      }
      if (pendingUpdateRef.current) {
        const { tableId, orders } = pendingUpdateRef.current;
        syncActiveCartToStorage(tableId, orders);
        onUpdateOrder(tableId, orders);
      }
    };
  }, []);

  useEffect(() => {
    if (selectedTableId !== lastTableIdRef.current) {
      flushPendingUpdate();
      lastTableIdRef.current = selectedTableId;
      if (table) {
        let initialOrders: OrderItem[] = Array.isArray(table.orders) ? [...table.orders] : [];
        if (initialOrders.length === 0 && table.status === 'occupied') {
          try {
            const savedCart = localStorage.getItem(`table_active_cart_${table.id}`);
            if (savedCart) {
              const parsed = JSON.parse(savedCart);
              if (Array.isArray(parsed) && parsed.length > 0) {
                initialOrders = parsed;
                onUpdateOrder(table.id, initialOrders);
              }
            }
          } catch (_) { }
        } else if (initialOrders.length === 0 && table.status === 'available') {
          try {
            localStorage.removeItem(`table_active_cart_${table.id}`);
            localStorage.removeItem(`table_discount_meta_${table.id}`);
          } catch (_) { }
        }
        setLocalOrders(initialOrders);
        lastSavedOrdersStrRef.current = JSON.stringify(initialOrders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));
        setCustomerName(table.customerName || '');
        setCustomerPhone(table.customerPhone || '');
        let discAmount = table.discountAmount;
        let discType = table.discountType;
        let discReason = table.discountReason;
        if (!discAmount) {
          try {
            const saved = localStorage.getItem(`table_discount_meta_${table.id}`);
            if (saved) {
              const p = JSON.parse(saved);
              discAmount = p.discountAmount;
              discType = p.discountType;
              discReason = p.discountReason;
            }
          } catch (_) { }
        }
        setDiscountAmount(discAmount || '');
        setDiscountType(discType || 'amount');
        setDiscountReason(discReason || '');
      }
    } else if (table) {
      if (isUnmergingRef.current || pendingUpdateRef.current || isSettleInProgress.current) return;

      const remoteOrders: OrderItem[] = Array.isArray(table.orders) ? table.orders : [];
      const localStr = JSON.stringify(localOrders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));
      const remoteStr = JSON.stringify(remoteOrders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));

      // Already in sync
      if (localStr === remoteStr) return;

      // Echo of our own local save coming back from DB — do not re-trigger
      if (remoteStr === lastSavedOrdersStrRef.current) return;

      // CRITICAL: Protect against background sync lag or race conditions wiping out active cart
      if (localOrders.length > 0 && remoteOrders.length === 0) return;

      // Remote update from external source (e.g. self-order approval or another terminal)
      setLocalOrders(remoteOrders);
      syncActiveCartToStorage(table.id, remoteOrders);
      lastSavedOrdersStrRef.current = remoteStr;

      if (table.customerName !== undefined && table.customerName !== customerName) {
        setCustomerName(table.customerName);
      }
      if (table.customerPhone !== undefined && table.customerPhone !== customerPhone) {
        setCustomerPhone(table.customerPhone);
      }
    }
  }, [selectedTableId, table, localOrders, customerName, customerPhone]);

  // Reset all billing parameters and modal controls on table switch
  useEffect(() => {
    setPaymentMethod('Cash');
    setPendingKotNum(null);
    setShowCustomer(false);
    setShowDiscount(false);
    setShowCustomItem(false);
    setShowClearConfirm(false);
    setShowKdsConfirm(false);
    setShowMergeModal(false);
    setVariantModalItem(null);
    setPendingKdsData(null);
    setIsPrinting(false);
    isPrintingRef.current = false;
    setShowMobileCart(false);
  }, [selectedTableId]);

  const isSettleInProgress = useRef(false);
  const pendingBillIdRef = useRef<{ fingerprint: string; billId: string; timestamp: number } | null>(null);

  const globalSettings = useLiveQuery(async () => {
    const profile = await db.restaurantProfile.get('global');
    const sys = await db.restaurantSettings.get('global');
    return { ...(profile || {}), ...(sys || {}) };
  }, [], ['restaurant_profile', 'restaurant_settings']);

  // Force re-evaluation when festival discount settings change
  const [festivalForceUpdate, setFestivalForceUpdate] = useState(0);
  useEffect(() => {
    const onFestivalChange = () => {
      setFestivalForceUpdate(n => n + 1);
    };
    window.addEventListener('festival-discount-changed', onFestivalChange);
    return () => window.removeEventListener('festival-discount-changed', onFestivalChange);
  }, []);

  const subtotal = localOrders.reduce((sum, item) => sum + ((item.menuItem?.price || 0) * (item.quantity || 0)), 0);

  // Auto-apply festival discount if active in restaurant profile and table has no manual override
  useEffect(() => {
    if (!table) return;

    const isFestivalActive = Boolean(
      globalSettings?.festivalDiscountEnabled ||
      localStorage.getItem('festivalDiscountEnabled') === 'true'
    );
    const festivalVal = String(localStorage.getItem('festivalDiscountValue') || globalSettings?.festivalDiscountValue || '10');
    const festivalType = (localStorage.getItem('festivalDiscountType') || globalSettings?.festivalDiscountType || 'percentage') as 'amount' | 'percentage';
    const festivalReason = localStorage.getItem('festivalDiscountName') || globalSettings?.festivalDiscountName || 'Festival Offer';
    const minOrder = Number(localStorage.getItem('festivalDiscountMinOrder') || globalSettings?.festivalDiscountMinOrder || 0);

    let isManual = false;
    let savedMeta: any = null;
    try {
      const saved = localStorage.getItem(`table_discount_meta_${table.id}`);
      if (saved) {
        savedMeta = JSON.parse(saved);
        if (savedMeta.manualOverride) isManual = true;
      }
    } catch (_) { }

    // Case 1: Festival is NOT active or value is 0
    if (!isFestivalActive || !(Number(festivalVal) > 0)) {
      if (!isManual && (discountReason === festivalReason || savedMeta?.isFestival)) {
        setDiscountAmount('');
        setDiscountReason('');
        try { localStorage.removeItem(`table_discount_meta_${table.id}`); } catch (_) { }
        db.activeOrders.update(table.id, {
          discountAmount: '',
          discountReason: undefined
        }).catch(() => { });
      }
      return;
    }

    // Case 2: Manual override was set by cashier -> Respect cashier's override
    if (isManual) return;

    // Case 3: Festival is active and table has qualifying order subtotal
    const isQualifying = subtotal >= minOrder && subtotal > 0;

    if (isQualifying) {
      if (discountAmount !== festivalVal || discountType !== festivalType || discountReason !== festivalReason) {
        setDiscountAmount(festivalVal);
        setDiscountType(festivalType);
        setDiscountReason(festivalReason);

        try {
          localStorage.setItem(`table_discount_meta_${table.id}`, JSON.stringify({
            discountAmount: festivalVal,
            discountType: festivalType,
            discountReason: festivalReason,
            manualOverride: false,
            isFestival: true
          }));
        } catch (_) { }

        db.activeOrders.update(table.id, {
          discountAmount: festivalVal,
          discountType: festivalType,
          discountReason: festivalReason
        }).catch(() => { });
      }
    } else if (!isQualifying && (discountReason === festivalReason || savedMeta?.isFestival)) {
      if (discountAmount) {
        setDiscountAmount('');
        setDiscountReason('');
        try {
          localStorage.setItem(`table_discount_meta_${table.id}`, JSON.stringify({
            discountAmount: '',
            discountType: festivalType,
            discountReason: '',
            manualOverride: false,
            isFestival: false
          }));
        } catch (_) { }

        db.activeOrders.update(table.id, {
          discountAmount: '',
          discountReason: undefined
        }).catch(() => { });
      }
    }
  }, [
    table?.id,
    globalSettings?.festivalDiscountEnabled,
    globalSettings?.festivalDiscountValue,
    globalSettings?.festivalDiscountType,
    globalSettings?.festivalDiscountName,
    globalSettings?.festivalDiscountMinOrder,
    subtotal,
    festivalForceUpdate
  ]);

  // Set initial category when loaded
  useEffect(() => {
    if (categories && categories.length > 0 && !activeCategory) {
      setActiveCategory('Favorites');
    }
  }, [categories, activeCategory]);

  useEffect(() => {
    const el = categoryContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const isSidebar = categoryLayout !== 'top';
      if (isSidebar && window.innerWidth >= 640) return; // Keep vertical scrolling on desktop sidebar
      if (e.deltaY === 0) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [categories, categoryLayout]);

  const toggleFavorite = async (item: DBMenuItem, e: React.MouseEvent) => {
    e.stopPropagation();
    await db.menuItems.update(item.id, { isFavorite: !item.isFavorite });
  };

  const handleAddTable = async () => {
    try {
      const maxId = tables.reduce((max, t) => Math.max(max, Number(t.id)), 0);
      const newId = maxId + 1;
      await db.activeOrders.put({
        id: newId,
        status: 'available',
        orders: [],
        tablePin: Math.floor(100 + Math.random() * 900).toString()
      });
      showToast(`Table ${newId} added`, 'success');
    } catch (err: any) {
      console.error('Failed to add table:', err);
      showToast(err?.message || 'Failed to add table.', 'error');
    }
  };

  // Ensure tables are sorted by ID numerically and deduplicated
  const sortedTables = useMemo(() => {
    const map = new Map<number, Table>();
    for (const t of tables) {
      const numId = Number(t.id);
      if (isNaN(numId)) continue;
      const existing = map.get(numId);
      if (!existing) {
        map.set(numId, { ...t, id: numId });
      } else {
        if ((t.orders?.length || 0) > (existing.orders?.length || 0) || t.status === 'occupied') {
          map.set(numId, { ...t, id: numId });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.id - b.id);
  }, [tables]);

  const getEffectiveMergedIds = (t: Table | null): number[] => {
    if (!t) return [];
    if (t.mergedTableIds && t.mergedTableIds.length > 0) return t.mergedTableIds;
    try {
      const saved = localStorage.getItem(`table_merged_meta_${t.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.mergedTableIds) && parsed.mergedTableIds.length > 0) {
          return parsed.mergedTableIds;
        }
      }
    } catch (_) { }
    return [];
  };

  const handleMergeTables = async (targetId: number, sourceIds: number[]) => {
    try {
      const target = tables.find(t => t.id === targetId);
      if (!target) return;

      let combinedOrders = (selectedTableId === targetId && localOrders.length > 0)
        ? [...localOrders]
        : [...(target.orders || [])];
      let snapshots: MergedTableSnapshot[] = [...(target.mergedSnapshots || [])];
      if (snapshots.length === 0) {
        try {
          const saved = localStorage.getItem(`table_merged_meta_${targetId}`);
          if (saved) snapshots = JSON.parse(saved).mergedSnapshots || [];
        } catch (_) { }
      }
      const newlyMergedIds: number[] = [];

      let customerNameToKeep = target.customerName || '';
      let customerPhoneToKeep = target.customerPhone || '';
      let discountAmountToKeep = target.discountAmount || '';
      let discountTypeToKeep = target.discountType || 'amount';

      // Preserve existing nested snapshots when merging a table that already contains merged sub-tables
      for (const sId of sourceIds) {
        const src = tables.find(t => t.id === sId);
        if (!src || !src.orders || src.orders.length === 0) continue;

        if (Array.isArray(src.mergedSnapshots) && src.mergedSnapshots.length > 0) {
          for (const subSnap of src.mergedSnapshots) {
            if (!snapshots.some(ex => ex.tableId === subSnap.tableId)) {
              snapshots.push(JSON.parse(JSON.stringify(subSnap)));
            }
          }
          // Remainder of src's own orders excluding already-captured sub-snapshots
          let ownOrders = JSON.parse(JSON.stringify(src.orders));
          for (const subSnap of src.mergedSnapshots) {
            for (const subItem of subSnap.orders || []) {
              const id = subItem.menuItem?.id || subItem.name;
              const idx = ownOrders.findIndex((o: OrderItem) => (o.menuItem?.id || o.name) === id);
              if (idx > -1) {
                const rem = (ownOrders[idx].quantity || 0) - (subItem.quantity || 0);
                if (rem <= 0) ownOrders.splice(idx, 1);
                else ownOrders[idx].quantity = rem;
              }
            }
          }
          if (ownOrders.length > 0 && !snapshots.some(ex => ex.tableId === sId)) {
            snapshots.push({
              tableId: sId,
              orders: ownOrders,
              customerName: src.customerName,
              customerPhone: src.customerPhone,
              discountAmount: src.discountAmount,
              discountType: src.discountType,
            });
          }
        } else {
          snapshots.push({
            tableId: sId,
            orders: JSON.parse(JSON.stringify(src.orders)),
            customerName: src.customerName,
            customerPhone: src.customerPhone,
            discountAmount: src.discountAmount,
            discountType: src.discountType,
          });
        }

        newlyMergedIds.push(sId);
        const srcMerged = getEffectiveMergedIds(src);
        if (srcMerged.length > 0) {
          newlyMergedIds.push(...srcMerged);
        }

        combinedOrders = mergeOrderItems(combinedOrders, src.orders);

        if (!customerNameToKeep && src.customerName) {
          customerNameToKeep = src.customerName;
        }
        if (!customerPhoneToKeep && src.customerPhone) {
          customerPhoneToKeep = src.customerPhone;
        }
        if (!discountAmountToKeep && src.discountAmount) {
          discountAmountToKeep = src.discountAmount;
          discountTypeToKeep = src.discountType || 'amount';
        }

        try {
          localStorage.removeItem(`table_merged_meta_${sId}`);
          localStorage.removeItem(`table_active_cart_${sId}`);
          localStorage.removeItem(`table_discount_meta_${sId}`);
        } catch (_) { }

        await db.activeOrders.update(sId, {
          status: 'available',
          orders: [],
          tablePin: Math.floor(100 + Math.random() * 900).toString(),
          customerName: undefined,
          customerPhone: undefined,
          discountAmount: undefined,
          discountType: undefined,
          mergedTableIds: [],
          mergedSnapshots: [],
        });
      }

      const currentTargetMerged = getEffectiveMergedIds(target);
      const allMergedIds = Array.from(
        new Set([...currentTargetMerged, ...newlyMergedIds])
      );

      try {
        localStorage.setItem(`table_merged_meta_${targetId}`, JSON.stringify({
          mergedTableIds: allMergedIds,
          mergedSnapshots: snapshots,
        }));
      } catch (_) { }

      await db.activeOrders.update(targetId, {
        status: 'occupied',
        orders: combinedOrders,
        mergedTableIds: allMergedIds,
        mergedSnapshots: snapshots,
        customerName: customerNameToKeep || undefined,
        customerPhone: customerPhoneToKeep || undefined,
        discountAmount: discountAmountToKeep || undefined,
        discountType: discountTypeToKeep || undefined,
      });

      if (selectedTableId === targetId) {
        setLocalOrders(combinedOrders);
        if (customerNameToKeep) setCustomerName(customerNameToKeep);
        if (customerPhoneToKeep) setCustomerPhone(customerPhoneToKeep);
        setDiscountAmount(discountAmountToKeep);
        setDiscountType(discountTypeToKeep);
      } else {
        onSelectTable(targetId);
      }

      showToast(`Table ${sourceIds.join(', ')} successfully merged into Table ${targetId}!`, 'success');
    } catch (err) {
      console.error('Failed to merge tables:', err);
      showToast('Failed to merge tables. Please try again.', 'error');
    }
  };

  const handleUnmergeTable = async (sourceIdToUnmerge: number) => {
    if (!table || isUnmergingRef.current) return;
    flushPendingUpdate();
    isUnmergingRef.current = true;
    try {
      let snapshots: MergedTableSnapshot[] = [...(table.mergedSnapshots || [])];
      if (snapshots.length === 0) {
        try {
          const saved = localStorage.getItem(`table_merged_meta_${table.id}`);
          if (saved) snapshots = JSON.parse(saved).mergedSnapshots || [];
        } catch (_) { }
      }

      const snapshotIndex = snapshots.findIndex(s => s.tableId === sourceIdToUnmerge);
      if (snapshotIndex === -1) {
        showToast(`Snapshot for Table ${sourceIdToUnmerge} not found.`, 'error');
        isUnmergingRef.current = false;
        return;
      }

      const snapshot = snapshots[snapshotIndex];

      // Calculate remaining orders synchronously from current cart (localOrders)
      let remainingOrders = [...localOrders];
      for (const itemToRemove of snapshot.orders) {
        const itemId = itemToRemove.menuItem?.id || itemToRemove.name;
        const idx = remainingOrders.findIndex(o => (o.menuItem?.id || o.name) === itemId);
        if (idx > -1) {
          const existing = remainingOrders[idx];
          const updatedQty = (existing.quantity || 0) - (itemToRemove.quantity || 0);
          if (updatedQty <= 0) {
            remainingOrders.splice(idx, 1);
          } else {
            remainingOrders[idx] = {
              ...existing,
              quantity: updatedQty,
              printedQuantity: Math.min(existing.printedQuantity || 0, updatedQty)
            };
          }
        }
      }

      const currentMergedIds = getEffectiveMergedIds(table);
      const updatedMergedIds = currentMergedIds.filter(id => id !== sourceIdToUnmerge);
      const updatedSnapshots = snapshots.filter((_, i) => i !== snapshotIndex);

      try {
        if (updatedMergedIds.length > 0) {
          localStorage.setItem(`table_merged_meta_${table.id}`, JSON.stringify({
            mergedTableIds: updatedMergedIds,
            mergedSnapshots: updatedSnapshots
          }));
        } else {
          localStorage.removeItem(`table_merged_meta_${table.id}`);
        }
        localStorage.removeItem(`table_merged_meta_${sourceIdToUnmerge}`);
      } catch (_) { }

      // Immediately update local state so UI updates without flicker
      setLocalOrders(remainingOrders);

      const targetUpdates: any = {
        orders: remainingOrders,
        mergedTableIds: updatedMergedIds,
        mergedSnapshots: updatedSnapshots,
      };
      if (remainingOrders.length === 0 && updatedMergedIds.length === 0) {
        targetUpdates.status = 'available';
        targetUpdates.tablePin = Math.floor(100 + Math.random() * 900).toString();
      }

      // Update source table and target table concurrently
      await Promise.all([
        db.activeOrders.update(sourceIdToUnmerge, {
          status: 'occupied',
          orders: snapshot.orders,
          customerName: snapshot.customerName,
          customerPhone: snapshot.customerPhone,
          discountAmount: snapshot.discountAmount,
          discountType: snapshot.discountType,
          tablePin: Math.floor(100 + Math.random() * 900).toString(),
          mergedTableIds: [],
          mergedSnapshots: [],
        }),
        db.activeOrders.update(table.id, targetUpdates)
      ]);

      showToast(`Table ${sourceIdToUnmerge} unmerged successfully. Purani state restore ho gayi!`, 'info');
    } catch (err) {
      console.error('Failed to unmerge table:', err);
      showToast('Failed to unmerge table.', 'error');
    } finally {
      isUnmergingRef.current = false;
    }
  };

  const tablesWithCurrentCart = sortedTables.map(t => {
    let effectiveOrders = t.orders || [];
    if (table && t.id === table.id && localOrders.length > 0) {
      effectiveOrders = localOrders;
    } else if (effectiveOrders.length === 0 && t.status === 'occupied') {
      try {
        const saved = localStorage.getItem(`table_active_cart_${t.id}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            effectiveOrders = parsed;
          }
        }
      } catch (_) { }
    }
    return {
      ...t,
      orders: effectiveOrders,
      status: t.status
    };
  });

  if (!table) {
    return (
      <>
        <TableGrid
          tables={tablesWithCurrentCart}
          onSelectTable={onSelectTable}
          onAddTable={handleAddTable}
          onOpenMergeModal={() => {
            setMergeTargetTableId(null);
            setShowMergeModal(true);
          }}
        />
        <TableMergeModal
          isOpen={showMergeModal}
          tables={tablesWithCurrentCart}
          initialTargetTableId={mergeTargetTableId}
          onClose={() => setShowMergeModal(false)}
          onMerge={handleMergeTables}
        />
      </>
    );
  }

  const gstPerc = globalSettings?.gstPercentage ?? 5;
  const { discountVal, tax, total: finalTotal } = calculateBillTotals(
    localOrders,
    discountAmount,
    discountType,
    gstPerc
  );

  const effectiveMergedIds = getEffectiveMergedIds(table);
  const isMerged = effectiveMergedIds.length > 0;

  const handlePrintAndSettle = async (shouldPrint: boolean = true) => {
    cancelPendingUpdate();
    if (paymentMethod === 'Credit' && (!customerName.trim() || !customerPhone.trim())) {
      showToast('Customer name and phone number are required for Credit (Udhar) bills!', 'error');
      setShowCustomer(true);
      return;
    }
    if (isSettleInProgress.current) return;
    isSettleInProgress.current = true;
    setIsPrinting(true);
    try {
      // Re-verify live table state to prevent duplicate billing across tabs/devices
      const freshTable = await db.activeOrders.get(table.id);
      if (table.status === 'occupied' && (!freshTable || freshTable.status !== 'occupied' || !freshTable.orders || freshTable.orders.length === 0)) {
        showToast('This table has already been settled or cleared!', 'error');
        return;
      }

      // Pre-check item quantity limit
      for (const item of localOrders) {
        const qty = item.quantity || 0;
        if (qty > 10000) {
          const name = item.menuItem?.name || item.name || 'Item';
          showToast(`${name} quantity ${qty} exceeds the allowed limit`, 'error');
          isSettleInProgress.current = false;
          setIsPrinting(false);
          return;
        }
      }

      // Pre-check credit limit before committing anything
      if (paymentMethod === 'Credit') {
        const creditPhone = normalizePhone(customerPhone);
        const creditName = (customerName || '').trim();
        if (!creditPhone || !creditName) {
          showToast('Customer name and phone number are required for Credit settlement', 'error');
          setShowCustomer(true);
          isSettleInProgress.current = false;
          setIsPrinting(false);
          return;
        }
        const limitCheck = await checkCustomerCreditLimit(creditPhone, finalTotal);
        if (!limitCheck.allowed) {
          showToast(limitCheck.errorMessage || 'Credit limit exceeded!', 'error');
          isSettleInProgress.current = false;
          setIsPrinting(false);
          return;
        }
      }

      const isCloudPrintSendingEnabled = shouldPrint && (localStorage.getItem('enableCloudPrintSending') !== 'false');
      const settleFingerprint = `${table.id}:${finalTotal}:${paymentMethod}:${localOrders.map(o => `${o.menuItem?.id}:${o.quantity}`).join(',')}`;
      const pendingKey = pendingBillIdRef.current;
      const billTimestamp = pendingKey && pendingKey.fingerprint === settleFingerprint
        ? pendingKey.timestamp
        : Date.now();
      const billId = pendingKey && pendingKey.fingerprint === settleFingerprint
        ? pendingKey.billId
        : billTimestamp.toString() + (isCloudPrintSendingEnabled ? '' : '-nocp');
      pendingBillIdRef.current = { fingerprint: settleFingerprint, billId, timestamp: billTimestamp };

      const mergedIds = getEffectiveMergedIds(table);
      const isMerged = mergedIds.length > 0;
      const billTableId = isMerged ? `${table.id}, ${mergedIds.join(', ')}` : table.id;

      // Single atomic Postgres transaction: sequence + bill + stock + POS customer + Khata credit
      const { billNumber: currentSeq, billRecord } = await settleBillAtomic({
        billId,
        tableId: billTableId,
        items: localOrders,
        subtotal,
        tax,
        total: finalTotal,
        paymentMethod,
        timestamp: billTimestamp,
        discount: discountVal,
        discountType,
        discountRate: discountAmount,
        discountReason: discountReason || undefined,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        data: {
          mergedTableIds: mergedIds,
          primaryTableId: table.id,
          shouldPrint: shouldPrint
        }
      });

      if (shouldPrint) {
        try {
          await ThermalPrinter.printReceipt(
            billTableId,
            localOrders,
            subtotal,
            tax,
            finalTotal,
            paymentMethod,
            currentSeq,
            globalSettings,
            discountVal,
            customerName,
            customerPhone,
            billTimestamp,
            {
              type: discountType,
              rate: discountAmount,
              reason: discountReason
            }
          );
          showToast(`Bill #${currentSeq} Settled & Printed`, 'success');
        } catch (printErr) {
          console.error('Printing failed, but saving/settling bill:', printErr);
          try {
            const { enqueuePrintJob } = await import('../db');
            await enqueuePrintJob('bills', billRecord);
          } catch (_) {}
          showToast('Bill saved, but thermal printing failed (queued for retry).', 'error');
        }
      } else {
        showToast(`Bill #${currentSeq} Saved Successfully`, 'success');
      }

      await onSettleBill(table.id, paymentMethod);
      pendingBillIdRef.current = null;
      setSettledBillData({ total: finalTotal, billNumber: currentSeq, tableLabel: String(billTableId), billRecord });
      try {
        localStorage.removeItem(`table_merged_meta_${table.id}`);
        localStorage.removeItem(`table_discount_meta_${table.id}`);
        localStorage.removeItem(`table_active_cart_${table.id}`);
      } catch (_) { }
      trackEvent('settle_bill', 'billing', paymentMethod, finalTotal);

      lastSavedOrdersStrRef.current = '[]';
      setLocalOrders([]);
      setDiscountAmount('');
      setCustomerName('');
      setCustomerPhone('');
      setPaymentMethod('Cash');
    } catch (error: any) {
      console.error('Print/Settle Error:', error);
      showToast(error?.message || 'Settlement failed. Please try again.', 'error');
    } finally {
      isSettleInProgress.current = false;
      setIsPrinting(false);
    }
  };

  const handleSaveToKdsOnly = async () => {
    cancelPendingUpdate();
    if (!pendingKdsData) return;
    if (isPrintingRef.current) return;
    isPrintingRef.current = true;
    const { newItemsToPrint, kotNum } = pendingKdsData;
    try {
      const isCloudPrintSendingEnabled = localStorage.getItem('enableCloudPrintSending') !== 'false';
      const isMergedTable = effectiveMergedIds.length > 0;
      const kdsTableLabel = isMergedTable ? `Table ${table.id} (+${effectiveMergedIds.join(', ')})` : `Table ${table.id}`;

      await db.kdsOrders.add({
        id: Date.now().toString() + (isCloudPrintSendingEnabled ? '' : '-nocp'),
        tableOrType: kdsTableLabel,
        items: newItemsToPrint,
        timestamp: Date.now(),
        status: 'pending',
        kotNumber: kotNum
      });

      const updatedOrders = localOrders.map(o => ({
        ...o,
        printedQuantity: o.quantity
      }));

      setLocalOrders(updatedOrders);

      const updates: any = { orders: updatedOrders };
      if (table.status !== 'occupied') {
        updates.status = 'occupied';
      }

      await db.activeOrders.update(table.id, updates);
      setPendingKotNum(null);
      showToast('Saved to Digital KDS');
    } catch (e) {
      console.error(e);
      showToast('Failed to save to KDS', 'error');
    } finally {
      setShowKdsConfirm(false);
      setPendingKdsData(null);
      isPrintingRef.current = false;
    }
  };

  const handlePrintKOT = async () => {
    cancelPendingUpdate();
    if (localOrders.length === 0 || isPrintingRef.current || isPrinting) return;
    isPrintingRef.current = true;

    try {
      // Pre-check item quantity limit
      for (const item of localOrders) {
        const qty = item.quantity || 0;
        if (qty > 10000) {
          const name = item.menuItem?.name || item.name || 'Item';
          showToast(`${name} ki quantity ${qty} limit se zyada`, 'error');
          return;
        }
      }

      // Pre-check if KOT printer is connected
      let printerConnected = await ThermalPrinter.isKOTPrinterConnected();
      if (!printerConnected) {
        await ThermalPrinter.autoConnect();
        printerConnected = await ThermalPrinter.isKOTPrinterConnected();
      }

      if (!printerConnected) {
        showToast('⚠️ Printer connect nahi hai! KOT print karne ke liye kripya pehle printer connect karein.', 'error');
        return;
      }

      setIsPrinting(true);
      // Only print items that haven't been printed yet
      const newItemsToPrint = localOrders.map(o => ({
        ...o,
        quantity: o.quantity - (o.printedQuantity || 0)
      })).filter(o => o.quantity > 0);

      if (newItemsToPrint.length === 0) {
        showToast('All items have already been printed. Use KDS to re-print.', 'info');
        return;
      }

      let kotNum = pendingKotNum;
      if (!kotNum) {
        kotNum = await getNextKotNumber();
        setPendingKotNum(kotNum);
      }
      const isMergedTable = effectiveMergedIds.length > 0;
      const kotTableLabel = isMergedTable ? `${table.id} (+${effectiveMergedIds.join(', ')})` : table.id;
      const printSuccess = await ThermalPrinter.printKOT(kotTableLabel, newItemsToPrint, kotNum);

      if (printSuccess) {
        setPendingKotNum(null);
        showToast(`KOT #${kotNum} Sent to Kitchen & Printed`, 'success');

        const isCloudPrintSendingEnabled = localStorage.getItem('enableCloudPrintSending') !== 'false';
        await db.kdsOrders.add({
          id: Date.now().toString() + (isCloudPrintSendingEnabled ? '' : '-nocp'),
          tableOrType: isMergedTable ? `Table ${table.id} (+${effectiveMergedIds.join(', ')})` : `Table ${table.id}`,
          items: newItemsToPrint,
          timestamp: Date.now(),
          status: 'pending',
          kotNumber: kotNum
        });

        const updatedOrders = localOrders.map(o => ({
          ...o,
          printedQuantity: o.quantity
        }));

        setLocalOrders(updatedOrders);

        const updates: any = { orders: updatedOrders };
        if (table.status !== 'occupied') {
          updates.status = 'occupied';
        }

        await db.activeOrders.update(table.id, updates);
      } else {
        showToast('⚠️ KOT print nahi ho saka. Kripya printer check karein.', 'error');
      }
    } catch (e: any) {
      console.error('KOT Error:', e);
      showToast(e?.message || '⚠️ Printer error! KOT print nahi ho saka.', 'error');
    } finally {
      setIsPrinting(false);
      isPrintingRef.current = false;
    }
  };

  const handleUpdateOrPlaceOrder = async () => {
    cancelPendingUpdate();
    if (localOrders.length === 0 || isPrinting) return;
    try {
      lastSavedOrdersStrRef.current = JSON.stringify(localOrders.map(o => ({ id: o.menuItem?.id || o.name, q: o.quantity })));
      syncActiveCartToStorage(table.id, localOrders);
      await onPlaceOrder(table.id, localOrders);
      showToast(table.status === 'occupied' ? 'Order updated successfully!' : 'Order placed successfully!', 'success');
    } catch (e: any) {
      console.error('Failed to place/update order:', e);
      showToast(e?.message || 'Failed to save order', 'error');
    }
  };

  const isOutOfStock = (item: MenuItem) => {
    if (!item.stockItemId) return false;
    const stockItem = stockItems?.find(s => s.id === item.stockItemId);
    if (!stockItem) return false;
    const qtyPerUnit = item.stockQtyPerUnit || 1;

    // M-8 Fix: Aggregate all items in cart that share the same stock item (e.g. variants)
    const totalQtyNeededInCart = localOrders
      .filter(o => o.menuItem.stockItemId === item.stockItemId)
      .reduce((sum, o) => sum + (o.quantity * (o.menuItem.stockQtyPerUnit || 1)), 0);

    const totalQtyNeeded = totalQtyNeededInCart + (1 * qtyPerUnit);
    return stockItem.quantity < totalQtyNeeded;
  };

  const isBaseOutOfStock = (item: MenuItem) => {
    if (!item.stockItemId) return false;
    const stockItem = stockItems?.find(s => s.id === item.stockItemId);
    if (!stockItem) return false;
    return stockItem.quantity < (item.stockQtyPerUnit || 1);
  };

  const isMenuItemFullyOutOfStock = (item: MenuItem) => {
    const activeVariants = (item.variants || []).filter((v: any) => v.isActive !== false);
    if (activeVariants.length > 0) {
      return activeVariants.every((v: any) => {
        const stockId = v.stockItemId !== undefined && v.stockItemId !== '' ? v.stockItemId : item.stockItemId;
        if (!stockId) return false;
        const stockItem = stockItems?.find(s => s.id === stockId);
        if (!stockItem) return false;
        const qtyPerUnit = v.stockQtyPerUnit !== undefined && v.stockQtyPerUnit !== null ? Number(v.stockQtyPerUnit) : (item.stockQtyPerUnit || 1);
        return stockItem.quantity < qtyPerUnit;
      });
    }
    return isBaseOutOfStock(item);
  };

  const handleAddItem = (menuItem: MenuItem) => {
    if (!menuItem) return;
    if (isOutOfStock(menuItem)) {
      showToast(`${menuItem.name} out of stock hai!`, 'error');
      return;
    }
    const targetId = menuItem.id;
    const existingItem = localOrders.find(o => (o.menuItem?.id || o.name) === targetId);
    let newOrders: OrderItem[];
    if (existingItem) {
      newOrders = localOrders.map(o =>
        (o.menuItem?.id || o.name) === targetId ? { ...o, quantity: o.quantity + 1 } : o
      );
    } else {
      newOrders = [...localOrders, { menuItem, quantity: 1 }];
    }
    setLocalOrders(newOrders);
    syncActiveCartToStorage(table.id, newOrders);
    queueUpdateOrder(table.id, newOrders);
  };

  const handleAddCustomItem = (name: string, price: number, quantity: number) => {
    const customItem: MenuItem = {
      id: `custom-${Date.now()}`,
      name: name,
      price: price,
      category: 'Custom'
    };
    const newOrders = [...localOrders, { menuItem: customItem, quantity }];
    setLocalOrders(newOrders);
    syncActiveCartToStorage(table.id, newOrders);
    queueUpdateOrder(table.id, newOrders);
    setShowCustomItem(false);
  };

  const handleRemoveItem = (menuItemId: string) => {
    const existingItem = localOrders.find(o => (o.menuItem?.id || o.name) === menuItemId);
    if (!existingItem) return;

    let newOrders: OrderItem[];
    if (existingItem.quantity <= 1) {
      newOrders = localOrders.filter(o => (o.menuItem?.id || o.name) !== menuItemId);
    } else {
      newOrders = localOrders.map(o => {
        if ((o.menuItem?.id || o.name) === menuItemId) {
          const newQty = o.quantity - 1;
          return {
            ...o,
            quantity: newQty,
            printedQuantity: o.printedQuantity ? Math.min(o.printedQuantity, newQty) : 0
          };
        }
        return o;
      });
    }
    setLocalOrders(newOrders);
    syncActiveCartToStorage(table.id, newOrders);
    queueUpdateOrder(table.id, newOrders);
  };

  const handleDeleteItem = (menuItemId: string) => {
    const newOrders = localOrders.filter(o => (o.menuItem?.id || o.name) !== menuItemId);
    setLocalOrders(newOrders);
    syncActiveCartToStorage(table.id, newOrders);
    queueUpdateOrder(table.id, newOrders);
  };

  if (!categories || !menuItems) return <div className="p-8 text-gray-500 dark:text-slate-400 font-bold">Loading Menu...</div>;

  const filteredItems = (activeCategory === 'Favorites'
    ? menuItems.filter((item: DBMenuItem) => item.isFavorite && item.isActive !== false)
    : menuItems.filter((item: DBMenuItem) => item.category === activeCategory && item.isActive !== false)).sort((a: DBMenuItem, b: DBMenuItem) => a.name.localeCompare(b.name));

  const sortedCategories = categories.slice().sort((a: DBCategory, b: DBCategory) => a.name.localeCompare(b.name));

  const handleItemClick = (item: DBMenuItem) => {
    if (isMenuItemFullyOutOfStock(item)) {
      showToast(`${item.name} out of stock hai!`, 'error');
      return;
    }
    if (item.variants && item.variants.length > 0) {
      setVariantModalItem(item);
    } else {
      handleAddItem(item);
    }
  };

  const handleVariantSelect = (variant: { name: string; price: number; stockItemId?: string; stockQtyPerUnit?: number }) => {
    if (!variantModalItem) return;
    const variantItem = {
      ...variantModalItem,
      id: `${variantModalItem.id}-${variant.name}`,
      name: `${variantModalItem.name} (${variant.name})`,
      price: variant.price,
      stockItemId: variant.stockItemId !== undefined && variant.stockItemId !== '' ? variant.stockItemId : variantModalItem.stockItemId,
      stockQtyPerUnit: variant.stockQtyPerUnit !== undefined && variant.stockQtyPerUnit !== null ? Number(variant.stockQtyPerUnit) : variantModalItem.stockQtyPerUnit
    };
    handleAddItem(variantItem);
    setVariantModalItem(null);
  };
  const isSidebarLayout = categoryLayout !== 'top';

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:gap-6 h-full relative overflow-y-auto lg:overflow-hidden pb-4 lg:pb-0">
      {/* Menu Section */}
      <div className={`flex-1 flex ${isSidebarLayout ? 'flex-col sm:flex-row' : 'flex-col'} bg-white rounded-2xl shadow-sm border border-gray-100 lg:overflow-hidden min-h-[60vh] lg:min-h-0 dark:bg-[#0f172a] dark:border-slate-800/80`}>
        {isSidebarLayout ? (
          /* Categories Sidebar Layout */
          <div
            ref={categoryContainerRef}
            className="w-full sm:w-32 md:w-40 flex sm:flex-col overflow-x-auto sm:overflow-y-auto p-2 sm:p-3 gap-2 border-b sm:border-b-0 sm:border-r border-gray-100 bg-gray-50 scrollbar-hide shrink-0 dark:bg-[#0f172a] dark:border-slate-900 scroll-smooth"
          >
            <button
              onClick={() => setActiveCategory('Favorites')}
              className={`w-28 sm:w-full h-10 sm:h-auto px-2 sm:px-5 py-2 sm:py-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 min-w-0
                ${activeCategory === 'Favorites'
                  ? 'bg-yellow-500 text-white shadow-md shadow-yellow-250 dark:bg-yellow-600 dark:shadow-none'
                  : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200 dark:bg-[#1e293b]/45 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800'}`}
            >
              <Star size={14} fill={activeCategory === 'Favorites' ? "currentColor" : "none"} className="shrink-0" />
              <span className="truncate">Favorites</span>
            </button>
            {sortedCategories.map((cat: DBCategory) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.name)}
                className={`w-28 sm:w-full h-10 sm:h-auto px-2 sm:px-5 py-2 sm:py-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center sm:justify-start transition-colors shrink-0 min-w-0
                  ${activeCategory === cat.name
                    ? 'bg-orange-500 text-white shadow-md shadow-orange-300 dark:bg-orange-600 dark:shadow-none'
                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200 dark:bg-[#1e293b]/45 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800'}`}
                title={cat.name}
              >
                <span className="truncate">{cat.name}</span>
              </button>
            ))}

            <div className="hidden sm:block flex-1"></div>

            <button
              onClick={() => setShowCustomItem(true)}
              className="w-28 sm:w-full h-10 sm:h-auto px-2 sm:px-5 py-2 sm:py-3.5 rounded-xl text-xs sm:text-sm font-bold text-center transition-colors bg-indigo-50 text-indigo-650 hover:bg-indigo-100 border border-indigo-200 sm:mt-2 flex items-center justify-center gap-1.5 sm:gap-2 shrink-0 min-w-0 dark:bg-indigo-950/40 dark:text-indigo-400 dark:hover:bg-indigo-900/40 dark:border-indigo-900/60"
            >
              <Plus size={14} className="shrink-0" />
              <span className="truncate">Custom Item</span>
            </button>
          </div>
        ) : (
          /* Categories Top Tabs Layout */
          <div className="relative group/cat shrink-0 flex items-center border-b border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/10 p-2.5">
            <button
              type="button"
              onClick={() => {
                categoryContainerRef.current?.scrollBy({ left: -200, behavior: 'smooth' });
              }}
              className="absolute left-0 z-10 p-2 bg-white/95 dark:bg-slate-900/95 border border-gray-200 dark:border-slate-800 rounded-full shadow-md text-gray-600 dark:text-slate-400 hover:text-orange-600 dark:hover:text-orange-400 opacity-0 group-hover/cat:opacity-100 transition-opacity duration-200 hidden md:flex items-center justify-center -translate-x-3 w-8 h-8 cursor-pointer hover:scale-105"
              title="Scroll Left"
            >
              <ChevronLeft size={16} />
            </button>

            <div
              ref={categoryContainerRef}
              className="flex-1 flex items-center gap-1.5 overflow-x-auto scrollbar-hide shrink-0 scroll-smooth"
            >
              <button
                onClick={() => setActiveCategory('Favorites')}
                className={`w-28 sm:w-32 h-10 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-1.5 shrink-0 min-w-0
                  ${activeCategory === 'Favorites'
                    ? 'bg-yellow-500 text-white shadow-md shadow-yellow-250 dark:bg-yellow-600 dark:shadow-none'
                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200 dark:bg-[#1e293b]/45 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800'}`}
              >
                <Star size={14} fill={activeCategory === 'Favorites' ? "currentColor" : "none"} className="shrink-0" />
                <span className="truncate">Favorites</span>
              </button>
              {sortedCategories.map((cat: DBCategory) => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.name)}
                  className={`w-28 sm:w-32 h-10 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center shrink-0 min-w-0
                    ${activeCategory === cat.name
                      ? 'bg-orange-500 text-white shadow-md shadow-orange-300 dark:bg-orange-600 dark:shadow-none'
                      : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200 dark:bg-[#1e293b]/45 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800'}`}
                  title={cat.name}
                >
                  <span className="truncate">{cat.name}</span>
                </button>
              ))}
              <button
                onClick={() => setShowCustomItem(true)}
                className="w-28 sm:w-32 h-10 rounded-xl text-xs font-bold transition-all duration-200 bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-200 hover:border-indigo-300 dark:bg-indigo-950/30 dark:text-indigo-400 dark:hover:bg-indigo-900/40 dark:border-indigo-800/60 flex items-center justify-center gap-1.5 shrink-0 min-w-0"
              >
                <Plus size={14} className="shrink-0" />
                <span className="truncate">Custom Item</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                categoryContainerRef.current?.scrollBy({ left: 200, behavior: 'smooth' });
              }}
              className="absolute right-0 z-10 p-2 bg-white/95 dark:bg-slate-900/95 border border-gray-200 dark:border-slate-800 rounded-full shadow-md text-gray-600 dark:text-slate-400 hover:text-orange-600 dark:hover:text-orange-400 opacity-0 group-hover/cat:opacity-100 transition-opacity duration-200 hidden md:flex items-center justify-center translate-x-3 w-8 h-8 cursor-pointer hover:scale-105"
              title="Scroll Right"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}

        {/* Menu Items Grid */}
        <div className={`flex-1 overflow-auto p-4 ${localOrders.length > 0 ? 'pb-24 lg:pb-4' : ''}`}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {filteredItems.map((item: DBMenuItem) => {
              const outOfStock = isMenuItemFullyOutOfStock(item);
              return (
                <div
                  key={item.id}
                  onClick={() => handleItemClick(item)}
                  className={`border border-gray-200 rounded-2xl p-4 transition-all flex flex-col justify-between min-h-[7rem] h-auto pb-4 bg-white group relative dark:bg-[#1e293b]/45 dark:border-slate-800/50 ${outOfStock ? 'opacity-50 cursor-not-allowed select-none bg-gray-50/50 dark:bg-slate-900/20' : 'cursor-pointer hover:border-orange-500 hover:shadow-md dark:hover:border-orange-500/60 dark:hover:bg-[#1e293b]/70'}`}
                >
                  {outOfStock && (
                    <span className="absolute top-2 left-2 bg-red-100 border border-red-200 text-red-600 text-xs font-black px-2 py-0.5 rounded-md uppercase tracking-wider animate-pulse z-10 dark:bg-red-950/40 dark:border-red-900/40 dark:text-red-400">
                      Out of Stock
                    </span>
                  )}
                  <button
                    onClick={(e) => toggleFavorite(item, e)}
                    title="Toggle Favorite"
                    className={`absolute top-2 right-2 p-1.5 rounded-full transition-colors ${item.isFavorite ? 'text-yellow-500 bg-yellow-50 hover:bg-yellow-100 dark:bg-yellow-500/10 dark:hover:bg-yellow-500/20' : 'text-gray-300 hover:text-yellow-500 hover:bg-gray-55 dark:text-slate-600 dark:hover:text-yellow-500 dark:hover:bg-slate-800'}`}
                  >
                    <Star size={16} fill={item.isFavorite ? "currentColor" : "none"} />
                  </button>
                  <div className="font-bold text-gray-700 group-hover:text-orange-600 transition-colors leading-tight pr-5 dark:text-slate-200 dark:group-hover:text-orange-400 line-clamp-2" title={item.name}>{item.name}</div>
                  {item.variants && item.variants.filter((v: any) => v.isActive !== false).length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {item.variants.filter((v: any) => v.isActive !== false).map((v: { name: string; price: number }, idx: number) => (
                        <div key={idx} className="text-xs font-bold text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded-md border border-orange-100 dark:text-orange-400 dark:bg-orange-950/30 dark:border-orange-900/40 truncate max-w-[100px]" title={`${v.name}: ₹${v.price.toFixed(2)}`}>
                          {v.name}: ₹{v.price.toFixed(2)}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-gray-500 font-black text-lg dark:text-slate-400">₹{item.price.toFixed(2)}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mobile Cart Overlay Backdrop */}
      {showMobileCart && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setShowMobileCart(false)}
        />
      )}

      {/* Order Summary Section */}
      <div className={`
        overflow-hidden
        ${showMobileCart
          ? 'fixed right-0 top-0 bottom-0 w-full sm:w-[450px] bg-white dark:bg-[#0f172a] z-50 flex flex-col shadow-2xl animate-in slide-in-from-right duration-200 lg:relative lg:right-auto lg:top-auto lg:bottom-auto lg:w-96 lg:bg-white lg:rounded-2xl lg:shadow-sm lg:border lg:border-gray-100 lg:z-0 lg:flex lg:overflow-hidden lg:min-h-0 lg:dark:bg-[#0f172a] lg:dark:border-slate-800/80'
          : 'hidden lg:flex w-full lg:w-96 bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col shrink-0 min-h-[50vh] lg:min-h-0 dark:bg-[#0f172a] dark:border-slate-800/80'}
      `}>
        <div className="p-4 border-b bg-gray-55 flex justify-between items-center dark:bg-[#1e293b]/60 dark:border-slate-800/80 min-w-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={() => {
                if (showMobileCart) {
                  setShowMobileCart(false);
                } else {
                  flushPendingUpdate();
                  onSelectTable(null);
                }
              }}
              className="p-2 -ml-2 text-gray-500 hover:bg-gray-200 rounded-full transition-colors dark:text-slate-400 dark:hover:bg-slate-800 shrink-0"
              title={showMobileCart ? "Close Cart" : "Go Back"}
            >
              {showMobileCart ? <X size={20} /> : <ArrowLeft size={20} />}
            </button>
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <h2 className="text-lg font-black text-gray-800 dark:text-slate-200 whitespace-nowrap" title={`Table ${table.id}`}>Table {table.id}</h2>
              {isMerged && (
                <span className="text-[10px] font-black text-amber-700 bg-amber-100/90 dark:text-amber-300 dark:bg-amber-950/60 px-2 py-0.5 rounded-full border border-amber-300/40 dark:border-amber-800/50 flex items-center gap-1 shrink-0" title={`Merged with Table ${effectiveMergedIds.join(', ')}`}>
                  <GitMerge size={10} />
                  +{effectiveMergedIds.map(id => `T${id}`).join(', ')}
                </span>
              )}
            </div>

            {localOrders.length > 0 && (
              <button
                onClick={() => setShowClearConfirm(true)}
                className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition-colors dark:text-red-400 dark:hover:bg-red-950/30 shrink-0"
                title="Clear Cart"
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
          <span className={`px-2.5 py-1 rounded-md text-xs font-black shrink-0 ml-2 uppercase tracking-wide ${table.status === 'occupied' ? 'bg-orange-100 text-orange-600 dark:bg-orange-950/45 dark:text-orange-400 dark:border dark:border-orange-900/40' : 'bg-green-100 text-green-600 dark:bg-green-950/45 dark:text-green-400 dark:border dark:border-green-900/40'}`}>
            {table.status.toUpperCase()}
          </span>
        </div>

        {/* Merged notification banner & Unmerge action */}
        {isMerged && (
          <div className="px-4 py-2.5 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/60 dark:border-amber-900/40 flex flex-col gap-1.5 shrink-0 animate-fade-in">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-bold truncate">
                <GitMerge size={14} className="text-amber-600 shrink-0" />
                <span className="truncate">Merged with Table {effectiveMergedIds.join(', ')}</span>
              </div>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-amber-200/60 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                Combined Bill
              </span>
            </div>
            <div className="flex items-center justify-between gap-1 pt-1 border-t border-amber-200/40 dark:border-amber-900/30">
              <span className="text-[10px] text-amber-700/80 dark:text-amber-400 font-medium">
                Galti se merge hua?
              </span>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {effectiveMergedIds.map(sId => (
                  <button
                    key={sId}
                    type="button"
                    onClick={() => handleUnmergeTable(sId)}
                    className="text-[11px] font-black text-white bg-amber-600 hover:bg-amber-700 active:bg-amber-800 flex items-center gap-1 px-2.5 py-1 rounded-md shadow-xs transition-all cursor-pointer"
                    title={`Table ${sId} ko wapas pehle jaisa restore karein`}
                  >
                    <Undo2 size={12} />
                    Unmerge T{sId}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          {localOrders.length === 0 ? (
            <div className="text-gray-400 text-center mt-10 font-medium dark:text-slate-500">No items added yet.</div>
          ) : (
            <div className="flex flex-col gap-3">
              {localOrders.map((order, idx) => {
                const itemId = order.menuItem?.id || order.name || `item-${idx}`;
                const itemName = order.menuItem?.name || order.name || 'Item';
                const itemPrice = order.menuItem?.price ?? order.price ?? 0;
                return (
                  <div key={itemId} className="flex justify-between items-center min-w-0 gap-2 p-1 rounded-xl hover:bg-gray-50/80 dark:hover:bg-slate-800/40 transition-colors">
                    <div className="flex-1 min-w-0 pr-2">
                      <div className="font-bold text-gray-700 dark:text-slate-200 truncate text-sm" title={itemName}>{itemName}</div>
                      <div className="text-xs text-gray-400 font-medium dark:text-slate-400">₹{itemPrice.toFixed(2)}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button onClick={() => handleRemoveItem(itemId)} className="p-1.5 bg-gray-100 rounded-lg hover:bg-gray-200 text-gray-600 transition-colors dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer" title="Decrease quantity">
                        <Minus size={14} />
                      </button>
                      <span className="font-bold w-5 text-center dark:text-slate-200 text-sm">{order.quantity}</span>
                      <button onClick={() => handleAddItem(order.menuItem || { id: itemId, name: itemName, price: itemPrice, category: 'Custom' })} className="p-1.5 bg-orange-100 rounded-lg hover:bg-orange-200 text-orange-600 transition-colors dark:bg-orange-950/40 dark:text-orange-400 dark:hover:bg-orange-900/60 cursor-pointer" title="Increase quantity">
                        <Plus size={14} />
                      </button>
                      <button onClick={() => handleDeleteItem(itemId)} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer" title="Delete item from cart">
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="w-16 text-right font-bold text-gray-800 dark:text-slate-100 shrink-0 text-sm">
                      ₹{(itemPrice * order.quantity).toFixed(2)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-4 border-t bg-gray-50 dark:bg-[#1e293b]/30 dark:border-slate-800/80 shrink-0">
          {(table.status === 'occupied' || localOrders.length > 0) && (
            <div className="mb-4 flex flex-col gap-3 border-b border-gray-200 pb-4 dark:border-slate-800">
              <div className="flex gap-2">
                <button
                  onClick={() => setShowCustomer(true)}
                  className={`flex-1 py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1 border-2 transition-all ${customerName || customerPhone ? 'border-orange-500 bg-orange-50 text-orange-700 dark:border-orange-600 dark:bg-orange-950/45 dark:text-orange-400' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-slate-800 dark:bg-[#1e293b] dark:text-slate-300 dark:hover:bg-slate-800/65'}`}
                >
                  <UserPlus size={13} /> {customerName ? customerName.split(' ')[0] : 'Customer'}
                </button>
                <button
                  onClick={() => setShowDiscount(true)}
                  className={`flex-1 py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1 border-2 transition-all ${Number(discountAmount) > 0 ? 'border-orange-500 bg-orange-50 text-orange-700 dark:border-orange-600 dark:bg-orange-950/45 dark:text-orange-400' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-slate-800 dark:bg-[#1e293b] dark:text-slate-300 dark:hover:bg-slate-800/65'}`}
                >
                  <Tag size={13} />
                  <span className="truncate">
                    {Number(discountAmount) > 0
                      ? (discountReason ? `${discountReason} (${discountType === 'percentage' ? `${discountAmount}%` : `₹${discountAmount}`})` : (discountType === 'percentage' ? `${discountAmount}%` : `₹${discountAmount}`))
                      : 'Discount'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMergeTargetTableId(table.id);
                    setShowMergeModal(true);
                  }}
                  className={`flex-1 py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1 border-2 transition-all cursor-pointer ${isMerged ? 'border-amber-500 bg-amber-50 text-amber-700 dark:border-amber-600 dark:bg-amber-950/45 dark:text-amber-400' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-slate-800 dark:bg-[#1e293b] dark:text-slate-300 dark:hover:bg-slate-800/65'}`}
                  title="Merge other tables with this table"
                >
                  <GitMerge size={13} /> {isMerged ? `+T${effectiveMergedIds.join(',')}` : 'Merge'}
                </button>
              </div>
              <div className="flex justify-between text-sm font-bold text-gray-500 dark:text-slate-400">
                <span>Subtotal</span>
                <span className="dark:text-slate-300">₹{subtotal.toFixed(2)}</span>
              </div>
              {discountVal > 0 && (
                <div className="flex justify-between text-sm font-bold text-green-600 dark:text-green-400">
                  <span className="flex items-center gap-1 min-w-0">
                    <Tag size={12} className="shrink-0" />
                    <span className="truncate">
                      {discountReason
                        ? `${discountReason} (${discountType === 'percentage' ? `${discountAmount}%` : `Flat ₹${discountAmount || discountVal}`})`
                        : (discountType === 'percentage' ? `Discount (${discountAmount}%)` : `Discount (Flat ₹${discountAmount || discountVal})`)}
                    </span>
                  </span>
                  <span className="shrink-0 font-black">-₹{discountVal.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-gray-500 dark:text-slate-400">
                <span>GST ({gstPerc}%)</span>
                <span className="dark:text-slate-300">₹{tax.toFixed(2)}</span>
              </div>
            </div>
          )}
          <div className="flex justify-between items-center mb-4 text-xl font-black text-gray-800 dark:text-slate-200">
            <span>Total:</span>
            <span className="text-orange-600 dark:text-orange-400">₹{finalTotal.toFixed(2)}</span>
          </div>
          <div className="flex gap-2 mb-2">
            <button
              onClick={handlePrintKOT}
              disabled={localOrders.length === 0 || isPrinting}
              className="px-4 py-3 bg-gray-800 hover:bg-gray-900 disabled:bg-gray-300 text-white rounded-xl font-bold flex flex-col items-center justify-center transition-all disabled:opacity-50 text-xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:disabled:bg-slate-900"
            >
              <Printer size={18} className="mb-1" />
              KOT
            </button>
            <button
              onClick={handleUpdateOrPlaceOrder}
              disabled={localOrders.length === 0 || isPrinting}
              className="flex-1 py-3 bg-orange-500 hover:bg-orange-600 disabled:bg-gray-300 text-white rounded-xl font-bold text-base shadow-lg shadow-orange-200 transition-all disabled:shadow-none dark:bg-orange-600 dark:hover:bg-orange-700 dark:shadow-none whitespace-nowrap cursor-pointer"
            >
              {table.status === 'occupied' ? 'Update Order' : 'Place Order'}
            </button>
          </div>
          {table.status === 'occupied' && (
            <>
              {/* Payment Method Selector */}
              <div className="grid grid-cols-5 gap-1 mb-3">
                {(['Cash', 'UPI', 'Card', 'Credit', 'Unpaid'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m);
                      if (m === 'Credit' && (!customerName.trim() || !customerPhone.trim())) {
                        setShowCustomer(true);
                      }
                    }}
                    className={`py-3 rounded-lg text-[10px] sm:text-xs font-semibold transition-colors whitespace-nowrap text-center flex items-center justify-center px-1 ${paymentMethod === m
                        ? m === 'Credit' || m === 'Unpaid'
                          ? 'bg-red-500 text-white shadow-sm'
                          : 'bg-blue-600 text-white shadow-sm'
                        : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                      }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div className="flex gap-2 w-full">
                <button
                  type="button"
                  onClick={() => handlePrintAndSettle(false)}
                  disabled={isPrinting || localOrders.length === 0}
                  className="flex-1 py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs text-center flex items-center justify-center transition-all active:scale-95 cursor-pointer shadow-md"
                >
                  Save Bill
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintAndSettle(true)}
                  disabled={isPrinting || localOrders.length === 0}
                  className="flex-[2] py-3.5 bg-green-500 hover:bg-green-600 disabled:bg-gray-300 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center gap-1.5 dark:bg-green-600 dark:hover:bg-green-700 cursor-pointer active:scale-95"
                >
                  <Printer size={14} /> {isPrinting ? 'Printing...' : 'Settle & Print'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Variant Selection Modal */}
      {variantModalItem && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 dark:bg-black/60">
          <div className="bg-white rounded-3xl p-6 shadow-2xl w-full max-w-sm flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-200 dark:bg-[#0f172a] dark:border dark:border-slate-800/80">
            <div className="flex justify-between items-center mb-2">
              <h3 className="font-black text-xl text-gray-800 dark:text-slate-100">{variantModalItem.name}</h3>
              <button onClick={() => setVariantModalItem(null)} className="p-2 text-gray-400 hover:bg-gray-100 rounded-full dark:hover:bg-slate-800 dark:text-slate-500" title="Close"><X size={20} /></button>
            </div>
            <div className="text-sm font-bold text-gray-500 dark:text-slate-400 mb-2">Select Variant:</div>
            <div className="flex flex-col gap-3">
              {variantModalItem.variants?.filter((v: any) => v.isActive !== false).map((v: { name: string; price: number; stockItemId?: string; stockQtyPerUnit?: number }, idx: number) => {
                const variantItem = {
                  ...variantModalItem,
                  id: `${variantModalItem.id}-${v.name}`,
                  name: `${variantModalItem.name} (${v.name})`,
                  price: v.price,
                  stockItemId: v.stockItemId !== undefined && v.stockItemId !== '' ? v.stockItemId : variantModalItem.stockItemId,
                  stockQtyPerUnit: v.stockQtyPerUnit !== undefined && v.stockQtyPerUnit !== null ? Number(v.stockQtyPerUnit) : variantModalItem.stockQtyPerUnit
                };
                const outOfStock = isOutOfStock(variantItem);
                return (
                  <button
                    key={idx}
                    disabled={outOfStock}
                    onClick={() => handleVariantSelect(v)}
                    className={`w-full flex justify-between items-center p-4 rounded-xl border-2 transition-all group ${outOfStock
                        ? 'border-red-150 bg-red-50/40 cursor-not-allowed dark:border-red-950/20 dark:bg-red-950/10'
                        : 'border-gray-100 hover:border-orange-500 hover:bg-orange-50 dark:border-slate-800 dark:hover:border-orange-600 dark:hover:bg-orange-950/30'
                      }`}
                  >
                    <div className="flex flex-col items-start">
                      <span className={`font-bold ${outOfStock ? 'text-red-400 dark:text-red-500 line-through' : 'text-gray-700 group-hover:text-orange-700 dark:text-slate-300 dark:group-hover:text-orange-400'}`}>{v.name}</span>
                      {outOfStock && <span className="text-[10px] font-black text-red-500 dark:text-red-400 uppercase tracking-wider">Out of Stock</span>}
                    </div>
                    <span className={`font-black ${outOfStock ? 'text-gray-400 dark:text-slate-600' : 'text-orange-600 dark:text-orange-400'}`}>₹{v.price.toFixed(2)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Customer Info Modal */}
      {showCustomer && (
        <CustomerModal
          initialName={customerName}
          initialPhone={customerPhone}
          onSave={async (name, phone) => {
            setCustomerName(name);
            setCustomerPhone(phone);
            if (table) {
              await db.activeOrders.update(table.id, {
                customerName: name,
                customerPhone: phone
              });
            }
            setShowCustomer(false);
          }}
          onClose={() => setShowCustomer(false)}
        />
      )}

      {/* Discount Modal */}
      {showDiscount && (
        <DiscountModal
          initialAmount={discountAmount}
          initialType={discountType}
          currentReason={discountReason}
          festivalOffer={{
            isActive: Boolean(globalSettings?.festivalDiscountEnabled || localStorage.getItem('festivalDiscountEnabled') === 'true'),
            name: localStorage.getItem('festivalDiscountName') || globalSettings?.festivalDiscountName || 'Festival Offer',
            type: (localStorage.getItem('festivalDiscountType') || globalSettings?.festivalDiscountType || 'percentage') as 'amount' | 'percentage',
            value: localStorage.getItem('festivalDiscountValue') || globalSettings?.festivalDiscountValue || '10',
            minOrder: Number(localStorage.getItem('festivalDiscountMinOrder') || globalSettings?.festivalDiscountMinOrder || 0)
          }}
          onSave={async (amount, type, manualOverride = true, reason = '') => {
            const num = Number(amount) || 0;
            const validAmount = num > 0 ? amount : '';
            const finalReason = validAmount ? reason : '';
            setDiscountAmount(validAmount);
            setDiscountType(type);
            setDiscountReason(finalReason);
            if (table) {
              try {
                localStorage.setItem(`table_discount_meta_${table.id}`, JSON.stringify({
                  discountAmount: validAmount,
                  discountType: type,
                  discountReason: finalReason,
                  manualOverride: manualOverride,
                  isFestival: !manualOverride && Boolean(finalReason)
                }));
              } catch (_) { }
              await db.activeOrders.update(table.id, {
                discountAmount: validAmount,
                discountType: type,
                discountReason: finalReason || undefined
              });
            }
            setShowDiscount(false);
          }}
          onClose={() => setShowDiscount(false)}
        />
      )}

      {/* Custom Item Modal */}
      {showCustomItem && (
        <CustomItemModal
          onSave={handleAddCustomItem}
          onClose={() => setShowCustomItem(false)}
        />
      )}

      {/* Clear Cart Confirm Modal */}
      <ConfirmModal
        isOpen={showClearConfirm}
        title="Clear Order"
        message="Are you sure you want to clear the entire order for this table?"
        onConfirm={async () => {
          cancelPendingUpdate();
          lastSavedOrdersStrRef.current = '[]';
          setLocalOrders([]);
          setDiscountAmount('');
          setDiscountType('amount');
          setDiscountReason('');
          try {
            if (table) {
              localStorage.removeItem(`table_discount_meta_${table.id}`);
              localStorage.removeItem(`table_active_cart_${table.id}`);
            }
          } catch (_) { }
          if (table) {
            await db.activeOrders.update(table.id, {
              orders: [],
              discountAmount: undefined,
              discountType: undefined,
              discountReason: undefined
            });
          }
          setShowClearConfirm(false);
        }}
        onCancel={() => setShowClearConfirm(false)}
      />

      {/* KOT Printer failure Confirm Modal */}
      <ConfirmModal
        isOpen={showKdsConfirm}
        title="KOT Printer Failed"
        message="KOT Printer was not detected. Would you like to save the order to the digital KDS screen without printing?"
        onConfirm={handleSaveToKdsOnly}
        onCancel={() => {
          setShowKdsConfirm(false);
          setPendingKdsData(null);
        }}
      />

      {/* Table Merge Modal */}
      <TableMergeModal
        isOpen={showMergeModal}
        tables={tablesWithCurrentCart}
        initialTargetTableId={mergeTargetTableId || table.id}
        onClose={() => setShowMergeModal(false)}
        onMerge={handleMergeTables}
      />

      {/* Floating Bottom Bar for Mobile */}
      {localOrders.length > 0 && !showMobileCart && (
        <div className="fixed bottom-0 left-0 right-0 z-30 p-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-gray-150 dark:border-slate-850 shadow-2xl flex items-center justify-between lg:hidden px-6 animate-in fade-in duration-200">
          <div className="flex flex-col">
            <span className="text-xs font-bold text-gray-400 dark:text-slate-400">
              {localOrders.reduce((s, o) => s + o.quantity, 0)} Items (Table {table.id})
            </span>
            <span className="text-lg font-black text-orange-600 dark:text-orange-400">
              ₹{finalTotal.toFixed(2)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowMobileCart(true)}
            className="px-6 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-650 text-white font-black text-sm rounded-xl shadow-md shadow-orange-200 dark:shadow-none transition-all flex items-center gap-2"
          >
            View Order 🍽️
          </button>
        </div>
      )}

      {/* Bill Settled Success Modal */}
      {settledBillData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-3xl p-6 w-full max-w-sm shadow-2xl flex flex-col items-center gap-6 animate-scale-up text-center">

            {/* Success Icon */}
            <div className="w-16 h-16 bg-emerald-500/10 dark:bg-emerald-500/5 text-emerald-500 rounded-full flex items-center justify-center border border-emerald-500/20 shadow-lg shadow-emerald-500/5 animate-[pulse_2s_infinite]">
              <CheckCircle size={36} className="animate-[scale-up_0.5s_ease-out]" />
            </div>

            {/* Bill Details */}
            <div className="flex flex-col gap-1.5 animate-fade-in items-center">
              <h3 className="text-lg font-black tracking-tight text-gray-855 dark:text-slate-105 uppercase">
                Bill Settled Successfully
              </h3>
              <p className="text-xs font-semibold text-gray-405 dark:text-slate-400">
                Bill Number: #{settledBillData.billNumber.toString().padStart(6, '0')}
              </p>
              {settledBillData.tableLabel && (
                <div className="mt-1 px-3 py-1 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 rounded-full text-xs font-black flex items-center gap-1.5">
                  <GitMerge size={12} />
                  <span>Table: {settledBillData.tableLabel}</span>
                </div>
              )}
            </div>

            {/* Total Amount Card */}
            <div className="w-full bg-slate-50 dark:bg-slate-900/40 border border-gray-100 dark:border-slate-800 p-4 rounded-2xl flex flex-col gap-1">
              <span className="text-[10px] font-black text-gray-405 dark:text-slate-500 uppercase tracking-widest leading-none">Total Amount</span>
              <span className="text-2xl font-black text-gray-805 dark:text-slate-105">
                ₹ {settledBillData.total.toFixed(2)}
              </span>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col w-full gap-2.5">
              {settledBillData.billRecord && (
                <button
                  type="button"
                  onClick={() => shareBillOnWhatsApp({
                    bill: settledBillData.billRecord,
                    restaurantName: globalSettings?.restaurantName,
                    gstNumber: globalSettings?.gstNumber,
                    thankYouMessage: globalSettings?.thankYouMessage,
                    upiId: globalSettings?.upiId
                  })}
                  className="w-full py-3 bg-[#25D366] hover:bg-[#1ebe5d] text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all duration-300 transform active:scale-95 shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  <MessageCircle size={16} />
                  Share Bill on WhatsApp
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSettledBillData(null);
                  onSelectTable(null); // Return to table grid for Dine-in
                }}
                className="w-full py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-650 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all duration-300 transform active:scale-95 shadow-md shadow-orange-500/15 cursor-pointer"
              >
                Back to Tables
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettledBillData(null);
                  onSelectTable(null);
                  setActiveTab('dashboard');
                }}
                className="w-full py-3 border border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/40 text-gray-600 dark:text-slate-405 rounded-2xl font-black text-xs uppercase tracking-wider transition-all duration-300 transform active:scale-95 cursor-pointer"
              >
                Go to Dashboard
              </button>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}
