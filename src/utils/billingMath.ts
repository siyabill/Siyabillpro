import { OrderItem } from '../types';
import { DBBill, DBExpense } from '../db/types';

export interface SplitPaymentComponents {
  Cash: number;
  UPI: number;
  Card: number;
  Credit: number;
  Unpaid: number;
}

export interface BillTotalsResult {
  subtotal: number;
  discountVal: number;
  taxableAmount: number;
  tax: number;
  total: number;
}

export const roundCurrency = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

export const getOrderItemPrice = (item: OrderItem | any): number => {
  const raw = item?.menuItem?.price ?? item?.price ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : 0;
};

export const calculateSubtotal = (items: Array<OrderItem | { price: number; quantity: number; menuItem?: { price?: number } }>): number => {
  const raw = (items || []).reduce((sum, item) => {
    const qty = Number((item as any)?.quantity ?? 0);
    const price = getOrderItemPrice(item);
    return sum + (Number.isFinite(qty) && qty > 0 ? price * qty : 0);
  }, 0);
  return roundCurrency(raw);
};

export const calculateDiscountAmount = (
  subtotal: number,
  discountInput: number | string,
  discountType: 'amount' | 'percentage' = 'amount'
): number => {
  const safeSub = Math.max(0, Number(subtotal) || 0);
  const raw = Number(discountInput) || 0;
  const clampedInput = discountType === 'percentage'
    ? Math.min(100, Math.max(0, raw))
    : Math.max(0, raw);
  const calculated = discountType === 'percentage'
    ? (safeSub * (clampedInput / 100))
    : clampedInput;
  return Math.min(safeSub, Math.max(0, Math.round(calculated)));
};

/**
 * Computes canonical Siya Bill invoice totals:
 * post-discount exclusive GST and rounded final payable total.
 */
export const calculateBillTotals = (
  items: Array<OrderItem | { price: number; quantity: number; menuItem?: { price?: number } }>,
  discountInput: number | string = 0,
  discountType: 'amount' | 'percentage' = 'amount',
  gstPercentage: number = 5
): BillTotalsResult => {
  const subtotal = calculateSubtotal(items);
  const discountVal = calculateDiscountAmount(subtotal, discountInput, discountType);
  const taxableAmount = Math.max(0, roundCurrency(subtotal - discountVal));
  const safeGst = Number.isFinite(Number(gstPercentage)) ? Math.max(0, Number(gstPercentage)) : 5;
  const tax = roundCurrency(taxableAmount * (safeGst / 100));
  const total = Math.max(0, Math.round(taxableAmount + tax));

  return {
    subtotal,
    discountVal,
    taxableAmount,
    tax,
    total
  };
};

export const parseSplitPayment = (paymentMethod?: string | null): SplitPaymentComponents => {
  const str = paymentMethod || '';
  const extract = (label: string): number => {
    const m = str.match(new RegExp(`${label}:\\s*₹?([\\d.]+)`, 'i'));
    if (!m || !m[1]) return 0;
    const val = parseFloat(m[1]);
    return Number.isFinite(val) && val > 0 ? val : 0;
  };
  return {
    Cash: extract('Cash'),
    UPI: extract('UPI'),
    Card: extract('Card'),
    Credit: extract('Credit'),
    Unpaid: extract('Unpaid'),
  };
};

export const formatSplitPayment = (components: SplitPaymentComponents): string => {
  const parts: string[] = [];
  if (components.Cash > 0.005) parts.push(`Cash: ₹${roundCurrency(components.Cash).toFixed(2)}`);
  if (components.UPI > 0.005) parts.push(`UPI: ₹${roundCurrency(components.UPI).toFixed(2)}`);
  if (components.Card > 0.005) parts.push(`Card: ₹${roundCurrency(components.Card).toFixed(2)}`);
  if (components.Credit > 0.005) parts.push(`Credit: ₹${roundCurrency(components.Credit).toFixed(2)}`);
  if (components.Unpaid > 0.005) parts.push(`Unpaid: ₹${roundCurrency(components.Unpaid).toFixed(2)}`);
  return `Split (${parts.join(', ')})`;
};

export const getBillCashAmount = (bill: Partial<DBBill> | any): number => {
  if (!bill || bill?.data?.status === 'cancelled') return 0;
  const pm = String(bill.paymentMethod || '');
  if (pm === 'Cash') return Number(bill.total || 0);
  if (pm.startsWith('Split')) return parseSplitPayment(pm).Cash;
  return 0;
};

export interface DenominationCounts {
  notes500?: number;
  notes200?: number;
  notes100?: number;
  notes50?: number;
  notes20?: number;
  notes10?: number;
  notes5?: number;
  coins20?: number;
  coins10?: number;
  coins5?: number;
  coins2?: number;
  coins1?: number;
}

export const calculateCounterCashTotals = (
  d: DenominationCounts,
  customOwnerAmount: number | null = null
) => {
  const bigNotesTotal =
    (Number(d.notes500) || 0) * 500 +
    (Number(d.notes200) || 0) * 200 +
    (Number(d.notes100) || 0) * 100 +
    (Number(d.notes50) || 0) * 50;

  const smallNotesTotal =
    (Number(d.notes20) || 0) * 20 +
    (Number(d.notes10) || 0) * 10 +
    (Number(d.notes5) || 0) * 5;

  const coinsTotal =
    (Number(d.coins20) || 0) * 20 +
    (Number(d.coins10) || 0) * 10 +
    (Number(d.coins5) || 0) * 5 +
    (Number(d.coins2) || 0) * 2 +
    (Number(d.coins1) || 0) * 1;

  const smallNotesCoinsTotal = smallNotesTotal + coinsTotal;
  const totalCashCounted = bigNotesTotal + smallNotesCoinsTotal;

  const rawWithdrawal = customOwnerAmount !== null && Number.isFinite(customOwnerAmount)
    ? customOwnerAmount
    : bigNotesTotal;
  const ownerWithdrawal = Math.min(totalCashCounted, Math.max(0, rawWithdrawal));
  const counterClosingFloat = Math.max(0, totalCashCounted - ownerWithdrawal);

  return {
    bigNotesTotal,
    smallNotesTotal,
    coinsTotal,
    smallNotesCoinsTotal,
    totalCashCounted,
    ownerWithdrawal,
    counterClosingFloat
  };
};

export const calculateCounterCashReconciliation = (
  bills: Partial<DBBill>[],
  expenses: Partial<DBExpense>[],
  totalCashCounted: number,
  openingFloat: number = 0
) => {
  let cashSales = 0;
  for (const b of bills || []) {
    cashSales += getBillCashAmount(b);
  }

  let cashExpenses = 0;
  for (const e of expenses || []) {
    const pm = String(e.paymentMethod || 'Cash').toLowerCase();
    if (pm === 'cash') {
      cashExpenses += Number(e.amount || 0);
    }
  }

  const safeOpening = Math.max(0, Number(openingFloat) || 0);
  const expectedCash = Math.max(0, roundCurrency(safeOpening + cashSales - cashExpenses));
  const discrepancy = roundCurrency(totalCashCounted - expectedCash);

  return {
    openingFloat: safeOpening,
    cashSales: roundCurrency(cashSales),
    cashExpenses: roundCurrency(cashExpenses),
    expectedCash,
    discrepancy
  };
};
