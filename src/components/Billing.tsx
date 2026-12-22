import { useState, useRef, useEffect } from 'react';
import { useLiveQuery, db, deductStockForBill, recordCustomerCredit, checkCustomerCreditLimit, normalizePhone, getNextBillNumber, searchCustomersUnified, findCustomerByPhone, upsertPosCustomer, enqueuePrintJob, CustomerSearchResult } from '../db';
import { calculateBillTotals, calculateSubtotal } from '../utils/billingMath';
import { Table } from '../types';
import { Printer, Banknote, CreditCard, Smartphone, Clock, UserPlus, Tag, AlertCircle } from 'lucide-react';
import { ThermalPrinter } from '../printer';
import { useToast } from './Toast';
import { QRCodeSVG } from 'qrcode.react';

interface Props {
  tables: Table[];
  onSettleBill: (tableId: number, paymentMethod: string) => void | Promise<void>;
}

export default function Billing({ tables, onSettleBill }: Props) {
  const occupiedTables = tables.filter(t => t.status === 'occupied');
  const [selectedTableId, setSelectedTableId] = useState<number | null>(occupiedTables.length > 0 ? occupiedTables[0].id : null);
  const [billingMobileTab, setBillingMobileTab] = useState<'receipt' | 'settle'>('receipt');
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [discountAmount, setDiscountAmount] = useState<string>('');
  const [discountType, setDiscountType] = useState<'amount'|'percentage'>('amount');
  const [discountReason, setDiscountReason] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [showCustomer, setShowCustomer] = useState<boolean>(false);
  const [showDiscount, setShowDiscount] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [activeCustomerField, setActiveCustomerField] = useState<'name' | 'phone'>('name');
  const [customerSuggestions, setCustomerSuggestions] = useState<CustomerSearchResult[]>([]);

  useEffect(() => {
    if (!showCustomer) {
      setCustomerSuggestions([]);
      return;
    }
    const fetchSuggestions = async () => {
      try {
        const query = activeCustomerField === 'name' ? customerName : customerPhone;
        const list = await searchCustomersUnified(query, 6);
        setCustomerSuggestions(list);
      } catch (err) {
        console.error('Error fetching customer suggestions:', err);
      }
    };

    fetchSuggestions();
  }, [customerName, customerPhone, activeCustomerField, showCustomer]);

  useEffect(() => {
    const autofill = async () => {
      if (customerName.trim()) return; // Do not overwrite manually typed customer name
      const clean = normalizePhone(customerPhone);
      if (clean.length === 10) {
        const match = await findCustomerByPhone(clean);
        if (match && match.name) {
          setCustomerName(match.name);
        }
      }
    };
    autofill();
  }, [customerPhone]);

  const isSettleInProgress = useRef(false);
  const { showToast } = useToast();


  const globalSettings = useLiveQuery(async () => {
    const profile = await db.restaurantProfile.get('global');
    const sys = await db.restaurantSettings.get('global');
    return { ...(profile || {}), ...(sys || {}) };
  }, [], ['restaurant_profile', 'restaurant_settings']);

  const selectedTable = occupiedTables.find(t => t.id === selectedTableId);

  // Sync billing state when switching tables
  useEffect(() => {
    setPaymentMethod('Cash');
    setShowCustomer(false);
    setShowDiscount(false);
    setBillingMobileTab('receipt');
    if (selectedTable) {
      setCustomerName(selectedTable.customerName || '');
      setCustomerPhone(selectedTable.customerPhone || '');
      let discAmount = selectedTable.discountAmount || '';
      let discType = selectedTable.discountType || 'amount';
      let discReason = selectedTable.discountReason || '';
      if (!discAmount) {
        try {
          const saved = localStorage.getItem(`table_discount_meta_${selectedTable.id}`);
          if (saved) {
            const p = JSON.parse(saved);
            discAmount = p.discountAmount || '';
            discType = p.discountType || 'amount';
            discReason = p.discountReason || '';
          }
        } catch (_) {}
      }
      setDiscountAmount(discAmount);
      setDiscountType(discType);
      setDiscountReason(discReason);
    } else {
      setCustomerName('');
      setCustomerPhone('');
      setDiscountAmount('');
      setDiscountType('amount');
      setDiscountReason('');
    }
  }, [selectedTableId]);

  // Force re-evaluation when festival discount settings change
  const [festivalForceUpdate, setFestivalForceUpdate] = useState(0);
  useEffect(() => {
    const onFestivalChange = () => {
      setFestivalForceUpdate(n => n + 1);
    };
    window.addEventListener('festival-discount-changed', onFestivalChange);
    return () => window.removeEventListener('festival-discount-changed', onFestivalChange);
  }, []);

  const subtotal = selectedTable ? calculateSubtotal(selectedTable.orders || []) : 0;

  // Auto-apply festival discount if active in restaurant profile and table has no manual override
  useEffect(() => {
    if (!selectedTable) return;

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
      const saved = localStorage.getItem(`table_discount_meta_${selectedTable.id}`);
      if (saved) {
        savedMeta = JSON.parse(saved);
        if (savedMeta.manualOverride) isManual = true;
      }
    } catch (_) {}

    // Case 1: Festival is NOT active or value is 0
    if (!isFestivalActive || !(Number(festivalVal) > 0)) {
      if (!isManual && (discountReason === festivalReason || savedMeta?.isFestival)) {
        setDiscountAmount('');
        setDiscountReason('');
        try { localStorage.removeItem(`table_discount_meta_${selectedTable.id}`); } catch (_) {}
        db.activeOrders.update(selectedTable.id, {
          discountAmount: '',
          discountReason: undefined
        }).catch(() => {});
      }
      return;
    }

    // Case 2: Manual override was set by cashier -> Respect cashier's override
    if (isManual) return;

    // Case 3: Festival is active and table has qualifying order subtotal
    const isQualifying = subtotal >= minOrder && subtotal > 0;
    const isCurrentlyFestival = !discountAmount || discountReason === festivalReason || savedMeta?.isFestival || !savedMeta;

    if (isQualifying && isCurrentlyFestival) {
      if (discountAmount !== festivalVal || discountType !== festivalType || discountReason !== festivalReason) {
        setDiscountAmount(festivalVal);
        setDiscountType(festivalType);
        setDiscountReason(festivalReason);

        try {
          localStorage.setItem(`table_discount_meta_${selectedTable.id}`, JSON.stringify({
            discountAmount: festivalVal,
            discountType: festivalType,
            discountReason: festivalReason,
            manualOverride: false,
            isFestival: true
          }));
        } catch (_) {}

        db.activeOrders.update(selectedTable.id, {
          discountAmount: festivalVal,
          discountType: festivalType,
          discountReason: festivalReason
        }).catch(() => {});
      }
    } else if (!isQualifying && (discountReason === festivalReason || savedMeta?.isFestival)) {
      if (discountAmount) {
        setDiscountAmount('');
        setDiscountReason('');
        try {
          localStorage.setItem(`table_discount_meta_${selectedTable.id}`, JSON.stringify({
            discountAmount: '',
            discountType: festivalType,
            discountReason: '',
            manualOverride: false,
            isFestival: false
          }));
        } catch (_) {}

        db.activeOrders.update(selectedTable.id, {
          discountAmount: '',
          discountReason: undefined
        }).catch(() => {});
      }
    }
  }, [
    selectedTable?.id, 
    globalSettings?.festivalDiscountEnabled, 
    globalSettings?.festivalDiscountValue, 
    globalSettings?.festivalDiscountType, 
    globalSettings?.festivalDiscountName, 
    globalSettings?.festivalDiscountMinOrder, 
    subtotal,
    festivalForceUpdate
  ]);

  if (occupiedTables.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 text-lg font-medium">
        No active orders to bill.
      </div>
    );
  }

  const gstPerc = globalSettings?.gstPercentage ?? 5;
  const { discountVal, tax, total } = calculateBillTotals(
    selectedTable?.orders || [],
    discountAmount,
    discountType,
    gstPerc
  );

  const handlePrintAndSettle = async (shouldPrint: boolean = true) => {
    if (paymentMethod === 'Credit' && (!customerName.trim() || !customerPhone.trim())) {
      showToast('Customer name and phone number are required for Credit (Udhar) bills!', 'error');
      setShowCustomer(true);
      return;
    }

    if (isSettleInProgress.current) return;
    isSettleInProgress.current = true;
    setIsPrinting(true);
    try {
      if (!selectedTable) return;

      // Re-verify latest table state in DB to prevent duplicate settlement from concurrent tabs/terminals
      const freshTable = await db.activeOrders.get(selectedTable.id);
      if (!freshTable || freshTable.status !== 'occupied' || !freshTable.orders || freshTable.orders.length === 0) {
        showToast('This table has already been settled or cleared!', 'error');
        setSelectedTableId(null);
        return;
      }

      // Pre-check item quantity limit
      for (const item of selectedTable.orders) {
        const qty = item.quantity || 0;
        if (qty > 10000) {
          const name = item.menuItem?.name || item.name || 'Item';
          showToast(`${name} quantity ${qty} exceeds the allowed limit`, 'error');
          return;
        }
      }

      // Pre-check credit limit before committing anything
      if (paymentMethod === 'Credit' || paymentMethod === 'Udhar') {
        const creditPhone = normalizePhone(customerPhone);
        const creditName = (customerName || '').trim();
        if (!creditPhone || !creditName) {
          showToast('Customer name and phone number are required for Credit settlement', 'error');
          return;
        }
        const limitCheck = await checkCustomerCreditLimit(creditPhone, total);
        if (!limitCheck.allowed) {
          showToast(limitCheck.errorMessage || 'Credit limit exceeded!', 'error');
          return;
        }
      }
      // Get atomic next bill number sequence
      const currentSeq = await getNextBillNumber();

      const isCloudPrintSendingEnabled = shouldPrint && (localStorage.getItem('enableCloudPrintSending') !== 'false');
      const billTimestamp = Date.now();
      const billId = billTimestamp.toString() + (isCloudPrintSendingEnabled ? '' : '-nocp');
      const normalizedCustPhone = customerPhone.trim() ? (normalizePhone(customerPhone) || customerPhone.trim()) : undefined;
      const billRecord = {
        id: billId,
        tableId: selectedTable.id,
        items: selectedTable.orders,
        subtotal,
        tax,
        total,
        paymentMethod: paymentMethod === 'Credit' ? 'Credit' : paymentMethod,
        timestamp: billTimestamp,
        billNumber: currentSeq,
        discount: discountVal,
        discountType,
        discountRate: discountAmount,
        discountReason: discountReason || undefined,
        customerName: customerName.trim() || undefined,
        customerPhone: normalizedCustPhone,
        data: { shouldPrint }
      };

      await db.bills.add(billRecord);

      await deductStockForBill(billId, selectedTable.orders, currentSeq);

      if (customerName.trim() && customerPhone.trim()) {
        await upsertPosCustomer(customerName.trim(), customerPhone.trim(), total);
      }

      if (paymentMethod === 'Credit') {
        await recordCustomerCredit(customerName, customerPhone, total, billId, currentSeq);
      }

      if (shouldPrint) {
        try {
          await ThermalPrinter.printReceipt(
            selectedTable.id,
            selectedTable.orders,
            subtotal,
            tax,
            total,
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
          console.error("Printing failed, but bill was saved:", printErr);
          await enqueuePrintJob('bills', billRecord);
          showToast('Bill saved, but thermal printing failed (queued for retry).', 'error');
        }
      } else {
        showToast(`Bill #${currentSeq} Saved Successfully`, 'success');
      }

      await onSettleBill(selectedTable.id, paymentMethod);
      setSelectedTableId(null);
      setDiscountAmount('');
      setCustomerName('');
      setCustomerPhone('');
      setShowCustomer(false);
      setShowDiscount(false);
    } catch (err) {
      console.error("Settle Bill Error:", err);
      showToast('Settlement failed. Please try again.', 'error');
    } finally {
      isSettleInProgress.current = false;
      setIsPrinting(false);
    }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 h-full overflow-y-auto lg:overflow-hidden text-gray-900 dark:text-slate-100">
      {/* Active Tables List */}
      <div className="w-full lg:w-64 bg-white dark:bg-slate-900/80 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-800/80 overflow-hidden flex flex-col transition-colors lg:max-h-full shrink-0">
        <div className="p-3.5 lg:p-5 border-b border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-800/40 font-bold text-gray-855 dark:text-slate-200 text-sm lg:text-lg transition-colors flex items-center justify-between">
          <span>Active Bills</span>
          <span className="text-[10px] font-bold bg-orange-100 text-orange-705 dark:bg-orange-950/40 dark:text-orange-400 px-2 py-0.5 rounded-full lg:hidden">{occupiedTables.length} Active</span>
        </div>
        <div className="flex-1 overflow-x-auto lg:overflow-y-auto p-3 flex lg:flex-col gap-2 scrollbar-none">
          {occupiedTables.map(table => (
            <div 
              key={table.id}
              onClick={() => setSelectedTableId(table.id)}
              className={`p-3 lg:p-4 rounded-xl cursor-pointer transition-all border shrink-0 min-w-[110px] lg:min-w-0 ${selectedTableId === table.id ? 'bg-orange-50 border-orange-200 shadow-sm dark:bg-orange-950/20 dark:border-orange-900/50' : 'bg-white hover:bg-gray-50 border-gray-100 dark:border-slate-800/40 dark:bg-slate-900/40 dark:hover:bg-slate-900 dark:text-slate-300'}`}
            >
              <div className="font-bold text-gray-800 dark:text-slate-200 text-xs lg:text-sm">Table {table.id}</div>
              <div className="text-xs lg:text-sm font-semibold text-orange-600 dark:text-orange-400 mt-0.5 lg:mt-1">₹{table.orders.reduce((sum, item) => sum + ((item?.menuItem?.price ?? 0) * (item?.quantity ?? 0)), 0).toFixed(2)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Bill Details */}
      <div className="flex-1 flex flex-col lg:flex-row gap-6 lg:overflow-hidden">
        {!selectedTable ? (
          <div className="flex-1 flex flex-col items-center justify-center bg-gray-50/50 dark:bg-slate-900/40 rounded-2xl border-2 border-dashed border-gray-200 dark:border-slate-800/80">
            <div className="text-gray-400 dark:text-slate-500 font-bold text-lg mb-2">Select a bill to view</div>
            <div className="text-gray-400 dark:text-slate-500 text-sm">Click on a table from the left menu to preview and settle the bill.</div>
          </div>
        ) : (
          <>
            {/* Mobile Tab Switcher */}
            <div className="flex lg:hidden bg-gray-100 dark:bg-slate-800 p-1 rounded-xl gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setBillingMobileTab('receipt')}
                className={`flex-1 py-2.5 rounded-lg text-xs font-black transition-all ${
                  billingMobileTab === 'receipt'
                    ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-400 shadow-sm'
                    : 'text-gray-500 dark:text-slate-400'
                }`}
              >
                🧾 Receipt Preview
              </button>
              <button
                type="button"
                onClick={() => setBillingMobileTab('settle')}
                className={`flex-1 py-2.5 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                  billingMobileTab === 'settle'
                    ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-400 shadow-sm'
                    : 'text-gray-500 dark:text-slate-400'
                }`}
              >
                💳 Settle & Payment
                <span className="text-[9px] bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-400 px-1.5 py-0.5 rounded-full font-black">
                  ₹{total.toFixed(0)}
                </span>
              </button>
            </div>

            {/* Receipt View */}
            <div className={`flex-1 bg-white dark:bg-slate-900/80 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-800/80 overflow-hidden flex flex-col max-w-md mx-auto relative transition-colors ${billingMobileTab === 'receipt' ? 'flex' : 'hidden lg:flex'}`}>
          <div className="p-6 text-center border-b-2 border-dashed border-gray-200 dark:border-slate-800">
            <h2 className="text-2xl font-black text-gray-800 dark:text-slate-100 uppercase tracking-wider">{globalSettings?.restaurantName || 'Restaurant POS'}</h2>
            <p className="text-sm text-gray-500 dark:text-slate-400 font-medium">{globalSettings?.address || 'Restaurant Address'}</p>
            <p className="text-xs text-gray-400 dark:text-slate-400 mt-2 font-bold bg-gray-100 dark:bg-slate-800 inline-block px-3 py-1 rounded-full">Table {selectedTable.id} Receipt</p>
          </div>
          
          <div className="flex-1 overflow-auto p-6">
            <table className="w-full table-fixed text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-slate-800 text-gray-400 dark:text-slate-500">
                  <th className="w-1/2 text-left font-bold pb-3">Item</th>
                  <th className="w-1/4 text-center font-bold pb-3">Qty</th>
                  <th className="w-1/4 text-right font-bold pb-3">Price</th>
                </tr>
              </thead>
              <tbody>
                {(() => { const safeOrders = (selectedTable?.orders || []).filter(o => o && (o.menuItem || o.name)); return safeOrders.map((order, idx) => (
                  <tr key={order?.menuItem?.id ?? idx} className="border-b border-gray-50 dark:border-slate-800/40 last:border-0">
                    <td className="py-4 text-gray-800 dark:text-slate-200 font-medium truncate" title={order?.menuItem?.name ?? order?.name ?? 'Unknown Item'}>{(order?.menuItem?.name ?? order?.name ?? 'Unknown Item')}</td>
                    <td className="py-4 text-center text-gray-600 dark:text-slate-400 font-bold">{order?.quantity ?? 0}</td>
                    <td className="py-4 text-right text-gray-800 dark:text-slate-200 font-bold">₹{((order?.menuItem?.price ?? order?.price ?? 0) * (order?.quantity ?? 0)).toFixed(2)}</td>
                  </tr>
                )); })()}
              </tbody>
            </table>
          </div>

          <div className="p-6 bg-gray-50 dark:bg-slate-800/30 border-t-2 border-dashed border-gray-200 dark:border-slate-800 transition-colors">
            <div className="flex justify-between mb-3 text-gray-500 dark:text-slate-400 font-medium">
              <span>Subtotal</span>
              <span>₹{subtotal.toFixed(2)}</span>
            </div>
            {discountVal > 0 && (
              <div className="flex justify-between mb-3 text-green-600 dark:text-green-400 font-bold text-sm">
                <span>
                  {discountReason 
                    ? `${discountReason} (${discountType === 'percentage' ? `${discountAmount}%` : `Flat ₹${discountAmount || discountVal}`})`
                    : (discountType === 'percentage' ? `Discount (${discountAmount}%)` : `Discount (Flat ₹${discountAmount || discountVal})`)}
                </span>
                <span>-₹{discountVal.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between mb-4 font-bold text-gray-500 dark:text-slate-400">
              <span>GST ({gstPerc}%)</span>
              <span>₹{tax.toFixed(2)}</span>
            </div>
            <div className="flex justify-between items-center text-2xl font-black text-gray-800 dark:text-slate-100 pt-4 border-t border-gray-200 dark:border-slate-800">
              <span>Total</span>
              <span className="text-orange-600 dark:text-orange-400">₹{total.toFixed(2)}</span>
            </div>
            {/* UPI QR Code */}
            {globalSettings?.upiEnabled && globalSettings?.upiId && (
              <div className="flex flex-col items-center gap-2 mt-4 pt-4 border-t border-dashed border-gray-200 dark:border-slate-800">
                <p className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Scan to Pay via UPI</p>
                <div className="p-2 bg-white rounded-2xl shadow-sm">
                  <QRCodeSVG
                    value={`upi://pay?pa=${globalSettings.upiId}&am=${total.toFixed(2)}&cu=INR&tn=Bill Payment`}
                    size={120}
                    level="M"
                  />
                </div>
                <p className="text-xs text-gray-400 dark:text-slate-500 font-medium">{globalSettings.upiId}</p>
              </div>
            )}
          </div>
        </div>

        {/* Payment Actions */}
        <div className={`w-full lg:w-72 flex flex-col gap-4 shrink-0 lg:overflow-y-auto ${billingMobileTab === 'settle' ? 'flex' : 'hidden lg:flex'}`}>
          <div className="bg-white dark:bg-slate-900/80 p-5 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-800/80 flex flex-col gap-3 transition-colors">
            <div className="flex gap-2">
              <button 
                onClick={() => setShowCustomer(!showCustomer)}
                className={`flex-1 py-3 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 border-2 transition-all ${showCustomer ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/20 dark:text-orange-400 dark:border-orange-600' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}
              >
                <UserPlus size={16} /> Customer
              </button>
              <button 
                onClick={() => setShowDiscount(!showDiscount)}
                className={`flex-1 py-3 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 border-2 transition-all ${showDiscount ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/20 dark:text-orange-400 dark:border-orange-600' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}
              >
                <Tag size={16} /> Discount
              </button>
            </div>

            {showCustomer && (
              <div className="flex flex-col gap-3 p-3 bg-white dark:bg-slate-900 border-2 border-orange-100 dark:border-orange-900/30 rounded-xl shadow-sm animate-in slide-in-from-top-2 duration-200">
                <input 
                  type="text" 
                  placeholder="Customer Name"
                  value={customerName}
                  onChange={e => {
                    setCustomerName(e.target.value);
                    setActiveCustomerField('name');
                  }}
                  onFocus={() => setActiveCustomerField('name')}
                  className="p-3 border border-gray-200 dark:border-slate-700 rounded-xl text-sm font-bold focus:outline-none focus:border-orange-500 dark:bg-slate-800 dark:text-slate-100"
                />
                <input 
                  type="text" 
                  placeholder="Phone Number"
                  value={customerPhone}
                  onChange={e => {
                    setCustomerPhone(e.target.value);
                    setActiveCustomerField('phone');
                  }}
                  onFocus={() => setActiveCustomerField('phone')}
                  className="p-3 border border-gray-200 dark:border-slate-700 rounded-xl text-sm font-bold focus:outline-none focus:border-orange-500 dark:bg-slate-800 dark:text-slate-100"
                />
                
                {/* Suggestions List inline */}
                {customerSuggestions.length > 0 && (
                  <div className="border border-gray-100 dark:border-slate-700 rounded-xl overflow-hidden flex flex-col bg-gray-50 dark:bg-slate-900 divide-y divide-gray-200 dark:divide-slate-800 max-h-[140px] overflow-y-auto shadow-inner mt-1">
                    <div className="px-2.5 py-1 text-[10px] font-black text-gray-400 dark:text-slate-500 uppercase tracking-widest bg-gray-100 dark:bg-slate-900">
                      {customerName || customerPhone ? 'Matching Saved Customers' : 'Recent Customers (Quick Select)'}
                    </div>
                    {customerSuggestions.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCustomerName(c.name);
                          setCustomerPhone(c.phone);
                          setCustomerSuggestions([]);
                          if (selectedTable) {
                            db.activeOrders.update(selectedTable.id, { customerName: c.name, customerPhone: c.phone });
                          }
                        }}
                        className="px-3 py-2 text-left hover:bg-gray-100 dark:hover:bg-slate-800 flex justify-between items-center text-xs font-bold text-gray-700 dark:text-slate-300 transition-colors w-full"
                      >
                        <span>{c.name}</span>
                        <span className="text-gray-400 dark:text-slate-500 font-semibold">{c.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showDiscount && (
              <div className="flex flex-col gap-3 p-3 bg-white dark:bg-slate-900 border-2 border-orange-100 dark:border-orange-900/30 rounded-xl shadow-sm animate-in slide-in-from-top-2 duration-200">
                <div className="flex gap-2">
                  <select 
                    title="Discount Type"
                    value={discountType}
                    onChange={e => {
                      const newType = e.target.value as 'amount'|'percentage';
                      setDiscountType(newType);
                      setDiscountAmount('');
                      setDiscountReason('');
                      if (selectedTable) {
                        try {
                          localStorage.setItem(`table_discount_meta_${selectedTable.id}`, JSON.stringify({
                            discountAmount: '',
                            discountType: newType,
                            discountReason: '',
                            manualOverride: true
                          }));
                        } catch (_) {}
                        db.activeOrders.update(selectedTable.id, { discountType: newType, discountAmount: '', discountReason: undefined });
                      }
                    }}
                    className="p-3 border border-gray-200 dark:border-slate-700 rounded-xl text-sm font-black focus:outline-none focus:border-orange-500 bg-gray-50 dark:bg-slate-800 dark:text-slate-200 cursor-pointer w-2/5"
                  >
                    <option value="amount">Flat (₹)</option>
                    <option value="percentage">Percent (%)</option>
                  </select>
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-3 font-bold text-gray-500 dark:text-slate-400">{discountType === 'amount' ? '₹' : '%'}</span>
                    <input 
                      type="number" 
                      min={0}
                      max={discountType === 'percentage' ? 100 : undefined}
                      placeholder="Value"
                      value={discountAmount}
                      onChange={e => {
                        const rawVal = e.target.value;
                        const numVal = Number(rawVal);
                        let cleanAmount = rawVal;
                        if (rawVal !== '' && (!Number.isFinite(numVal) || numVal < 0)) {
                          cleanAmount = '0';
                        } else if (discountType === 'percentage' && numVal > 100) {
                          cleanAmount = '100';
                        }
                        setDiscountAmount(cleanAmount);
                        setDiscountReason('');
                        if (selectedTable) {
                          try {
                            localStorage.setItem(`table_discount_meta_${selectedTable.id}`, JSON.stringify({
                              discountAmount: cleanAmount,
                              discountType,
                              discountReason: '',
                              manualOverride: true
                            }));
                          } catch (_) {}
                          db.activeOrders.update(selectedTable.id, { discountAmount: cleanAmount, discountReason: undefined });
                        }
                      }}
                      className="w-full pl-8 p-3 border border-gray-200 dark:border-slate-700 rounded-xl text-sm font-black focus:outline-none focus:border-orange-500 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                {discountType === 'percentage' && (
                  <div className="flex justify-between gap-1 pt-1">
                    {[5, 10, 15, 20, 25].map(perc => (
                      <button 
                        key={perc}
                        onClick={() => {
                          const newAmount = perc.toString();
                          setDiscountAmount(newAmount);
                          setDiscountReason('');
                          if (selectedTable) {
                            try {
                              localStorage.setItem(`table_discount_meta_${selectedTable.id}`, JSON.stringify({
                                discountAmount: newAmount,
                                discountType: 'percentage',
                                discountReason: '',
                                manualOverride: true
                              }));
                            } catch (_) {}
                            db.activeOrders.update(selectedTable.id, { discountAmount: newAmount, discountType: 'percentage', discountReason: undefined });
                          }
                        }}
                        className={`flex-1 py-2.5 px-1.5 rounded-lg text-xs font-bold transition-all border ${discountAmount === perc.toString() ? 'bg-orange-500 text-white border-orange-500 shadow-sm' : 'bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700'}`}
                      >
                        {perc}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900/80 p-5 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-800/80 transition-colors">
            <h3 className="font-bold text-gray-800 dark:text-slate-200 mb-4 text-lg">Payment Method</h3>
            <div className="grid grid-cols-2 gap-3">
              <button 
                onClick={() => setPaymentMethod('Cash')}
                className={`flex flex-col items-center justify-center py-5 px-4 rounded-xl border-2 transition-all ${paymentMethod === 'Cash' ? 'border-orange-500 bg-orange-50 text-orange-600 dark:border-orange-600 dark:bg-orange-950/20 dark:text-orange-400' : 'border-gray-100 hover:border-gray-300 text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                <Banknote className="mb-2" size={24} />
                <span className="text-sm font-bold">Cash</span>
              </button>
              <button 
                onClick={() => setPaymentMethod('UPI')}
                className={`flex flex-col items-center justify-center py-5 px-4 rounded-xl border-2 transition-all ${paymentMethod === 'UPI' ? 'border-orange-500 bg-orange-50 text-orange-600 dark:border-orange-600 dark:bg-orange-950/20 dark:text-orange-400' : 'border-gray-100 hover:border-gray-300 text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                <Smartphone className="mb-2" size={24} />
                <span className="text-sm font-bold">UPI</span>
              </button>
              <button 
                onClick={() => setPaymentMethod('Card')}
                className={`flex flex-col items-center justify-center py-5 px-4 rounded-xl border-2 transition-all ${paymentMethod === 'Card' ? 'border-orange-500 bg-orange-50 text-orange-600 dark:border-orange-600 dark:bg-orange-950/20 dark:text-orange-400' : 'border-gray-100 hover:border-gray-300 text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                <CreditCard className="mb-2" size={24} />
                <span className="text-sm font-bold">Card</span>
              </button>
              <button 
                onClick={() => setPaymentMethod('Credit')}
                className={`flex flex-col items-center justify-center py-5 px-4 rounded-xl border-2 transition-all ${paymentMethod === 'Credit' ? 'border-red-500 bg-red-50 text-red-600 dark:border-red-600 dark:bg-red-950/20 dark:text-red-400' : 'border-gray-100 hover:border-gray-300 text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                <Clock className="mb-2" size={24} />
                <span className="text-sm font-bold">Credit (Udhar)</span>
              </button>
              <button 
                onClick={() => setPaymentMethod('Unpaid')}
                className={`col-span-2 flex flex-col items-center justify-center py-5 px-4 rounded-xl border-2 transition-all ${paymentMethod === 'Unpaid' ? 'border-red-500 bg-red-50 text-red-600 dark:border-red-600 dark:bg-red-950/20 dark:text-red-400' : 'border-gray-100 hover:border-gray-300 text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}`}
              >
                <AlertCircle className="mb-2" size={24} />
                <span className="text-sm font-bold">Unpaid</span>
              </button>
            </div>
          </div>

          <div className="mt-auto flex flex-col sm:flex-row gap-3">
            {/* Save Bill (No Print) */}
            <button 
              onClick={() => handlePrintAndSettle(false)}
              disabled={isPrinting || subtotal === 0}
              className={`flex-1 py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-95 shadow-md ${isPrinting || subtotal === 0 ? 'opacity-50 cursor-not-allowed shadow-none' : ''}`}
            >
              Save Bill
            </button>

            {/* Settle & Print */}
            <button 
              onClick={() => handlePrintAndSettle(true)}
              disabled={isPrinting || subtotal === 0}
              className={`flex-[2] py-4 text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 ${isPrinting || subtotal === 0 ? 'bg-gray-400 dark:bg-slate-800 dark:text-slate-500 cursor-not-allowed shadow-none' : 'bg-green-500 hover:bg-green-600 dark:bg-green-600 dark:hover:bg-green-700'}`}
            >
              <Printer size={18} />
              {isPrinting ? 'Settling...' : 'Settle & Print'}
            </button>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
