import { DBBill } from '../db/types';
import { OrderItem } from '../types';

export const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const getItemName = (item: OrderItem): string => {
  return item?.menuItem?.name || (item as unknown as { name?: string })?.name || 'Unknown Item';
};

export const getItemPrice = (item: OrderItem): number => {
  return item?.menuItem?.price ?? (item as unknown as { price?: number })?.price ?? 0;
};

export const formatDateStr = (dateStr: string) => {
  const parts = dateStr.split('-').map(Number);
  if (parts.length < 3) return dateStr;
  const day = String(parts[2]).padStart(2, '0');
  const month = monthNames[parts[1] - 1] || '';
  const year = parts[0];
  return `${day} ${month} ${year}`;
};

export const fastFormatDate = (ts: number) => {
  const d = new Date(ts);
  const day = String(d.getDate()).padStart(2, '0');
  const month = monthNames[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
};

export interface ReportStats {
  totalSales: number;
  totalOrders: number;
  totalTax: number;
  subTotal: number;
  totalDiscount: number;
  totalUnpaid: number;
  paymentStats: Record<string, number>;
  dailyStats: Record<string, { orders: number; subtotal: number; discount: number; tax: number; sales: number; timestamp: number }>;
  hourlyStats: Record<string, { orders: number; sales: number }>;
  itemStats: Record<string, { qty: number; revenue: number; category: string }>;
  weekdayStats: { day: string; sales: number; orders: number; count: number }[];
  categoryStats: Record<string, { qty: number; revenue: number }>;
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/**
 * Counts how many times each weekday (0=Sunday ... 6=Saturday) actually occurs
 * inside the inclusive [startDate, endDate] calendar range (YYYY-MM-DD).
 * Uses UTC arithmetic to prevent DST shifts.
 */
export interface PeakHourResult {
  hourKey: string;
  hour: number;
  orders: number;
  sales: number;
  label24h: string;
  label12h: string;
  label12hShort: string;
}

const format12hClock = (h: number, withMinutes: boolean): string => {
  const normalized = ((h % 24) + 24) % 24;
  const period = normalized >= 12 ? 'PM' : 'AM';
  const hour12 = normalized % 12 === 0 ? 12 : normalized % 12;
  return withMinutes ? `${hour12}:00 ${period}` : `${hour12} ${period}`;
};

export const formatHourSlot = (
  hour: number,
  style: '24h' | '12h' | '12h-short' = '24h'
): string => {
  const start = ((Math.floor(hour) % 24) + 24) % 24;
  const end = (start + 1) % 24;
  if (style === '12h') {
    return `${format12hClock(start, true)} – ${format12hClock(end, true)}`;
  }
  if (style === '12h-short') {
    return `${format12hClock(start, false)} – ${format12hClock(end, false)}`;
  }
  return `${String(start).padStart(2, '0')}:00 - ${String(end).padStart(2, '0')}:00`;
};

/**
 * Selects the peak hour deterministically from an hourlyStats map.
 * - mode 'sales' (default, matches Reports): highest sales, tie-break by orders, then earliest hour.
 * - mode 'orders': highest orders, tie-break by sales, then earliest hour.
 */
export const getPeakHour = (
  hourlyStats: Record<string, { orders?: number; sales?: number }> | undefined,
  mode: 'sales' | 'orders' = 'sales'
): PeakHourResult | null => {
  if (!hourlyStats) return null;
  const entries: PeakHourResult[] = [];

  for (const [hourKey, stats] of Object.entries(hourlyStats)) {
    const parsedHour = parseInt(hourKey.slice(0, 2), 10);
    if (!Number.isFinite(parsedHour) || parsedHour < 0 || parsedHour > 23) continue;
    const orders = Number(stats?.orders || 0);
    const sales = Number(stats?.sales || 0);
    if (orders <= 0 && sales <= 0) continue;

    entries.push({
      hourKey,
      hour: parsedHour,
      orders,
      sales,
      label24h: formatHourSlot(parsedHour, '24h'),
      label12h: formatHourSlot(parsedHour, '12h'),
      label12hShort: formatHourSlot(parsedHour, '12h-short'),
    });
  }

  if (entries.length === 0) return null;

  entries.sort((a, b) => {
    if (mode === 'orders') {
      if (b.orders !== a.orders) return b.orders - a.orders;
      if (b.sales !== a.sales) return b.sales - a.sales;
    } else {
      if (b.sales !== a.sales) return b.sales - a.sales;
      if (b.orders !== a.orders) return b.orders - a.orders;
    }
    return a.hour - b.hour;
  });

  return entries[0];
};

export const countWeekdaysInRange = (startDate: string, endDate: string): number[] => {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  try {
    const startParts = startDate.split('-').map(Number);
    const endParts = endDate.split('-').map(Number);
    if (startParts.length !== 3 || endParts.length !== 3) return counts;
    const startMs = Date.UTC(startParts[0], startParts[1] - 1, startParts[2]);
    const endMs = Date.UTC(endParts[0], endParts[1] - 1, endParts[2]);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return counts;

    const totalDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
    const fullWeeks = Math.floor(totalDays / 7);
    const remainder = totalDays % 7;
    const startDay = new Date(startMs).getUTCDay();

    for (let i = 0; i < 7; i++) {
      counts[i] = fullWeeks;
    }
    for (let r = 0; r < remainder; r++) {
      counts[(startDay + r) % 7] += 1;
    }
  } catch (e) {
    console.error('Error calculating weekday counts:', e);
  }
  return counts;
}

export const calculateBackendStats = (
  bills: DBBill[] | undefined,
  startDate: string,
  endDate: string
): ReportStats => {
  if (!bills) {
    return {
      totalSales: 0,
      totalOrders: 0,
      totalTax: 0,
      subTotal: 0,
      totalDiscount: 0,
      totalUnpaid: 0,
      paymentStats: {},
      dailyStats: {},
      hourlyStats: {},
      itemStats: {},
      weekdayStats: [],
      categoryStats: {}
    };
  }

  let totalSales = 0;
  let totalTax = 0;
  let subTotal = 0;
  let totalDiscount = 0;
  let totalUnpaid = 0;
  let activeOrdersCount = 0;

  const paymentStats: Record<string, number> = {};
  const dailyStats: Record<string, any> = {};
  const hourlyStats: Record<string, any> = {};
  const itemStats: Record<string, { qty: number; revenue: number; category: string }> = {};
  const categoryStats: Record<string, { qty: number; revenue: number }> = {};

  // Count exact occurrences of each weekday inside the selected date range (0 if outside range)
  const weekdayCounts = countWeekdaysInRange(startDate, endDate);
  const weekdayStats: Record<string, { day: string; sales: number; orders: number; count: number }> = {};
  WEEKDAY_NAMES.forEach((day, index) => {
    weekdayStats[day] = { day, sales: 0, orders: 0, count: weekdayCounts[index] };
  });

  for (const b of bills) {
    if (b.data?.status === 'cancelled') continue; // Skip cancelled bills
    activeOrdersCount++;
    subTotal += b.subtotal;
    totalTax += b.tax;
    totalDiscount += b.discount || 0;

    const pm = b.paymentMethod || '';
    if (pm.startsWith('Split')) {
      const cashMatch = pm.match(/Cash:\s*₹?([\d.]+)/);
      const upiMatch = pm.match(/UPI:\s*₹?([\d.]+)/);
      const cardMatch = pm.match(/Card:\s*₹?([\d.]+)/);
      const creditMatch = pm.match(/Credit:\s*₹?([\d.]+)/);
      const unpaidMatch = pm.match(/Unpaid:\s*₹?([\d.]+)/);

      let cashAmt = 0;
      let upiAmt = 0;
      let cardAmt = 0;
      let creditAmt = 0;
      let unpaidAmt = 0;

      if (cashMatch && cashMatch[1]) cashAmt = parseFloat(cashMatch[1]);
      if (upiMatch && upiMatch[1]) upiAmt = parseFloat(upiMatch[1]);
      if (cardMatch && cardMatch[1]) cardAmt = parseFloat(cardMatch[1]);
      if (creditMatch && creditMatch[1]) creditAmt = parseFloat(creditMatch[1]);
      if (unpaidMatch && unpaidMatch[1]) unpaidAmt = parseFloat(unpaidMatch[1]);

      paymentStats['Cash'] = (paymentStats['Cash'] || 0) + cashAmt;
      paymentStats['UPI'] = (paymentStats['UPI'] || 0) + upiAmt;
      if (cardAmt > 0) paymentStats['Card'] = (paymentStats['Card'] || 0) + cardAmt;
      paymentStats['Credit'] = (paymentStats['Credit'] || 0) + creditAmt;
      if (unpaidAmt > 0) paymentStats['Unpaid'] = (paymentStats['Unpaid'] || 0) + unpaidAmt;

      totalUnpaid += (creditAmt + unpaidAmt);
      totalSales += (cashAmt + upiAmt + cardAmt);
    } else {
      if (b.paymentMethod === 'Credit' || b.paymentMethod === 'Udhar') {
        totalUnpaid += b.total;
        paymentStats['Credit'] = (paymentStats['Credit'] || 0) + b.total;
      } else if (b.paymentMethod === 'Unpaid') {
        totalUnpaid += b.total;
        paymentStats['Unpaid'] = (paymentStats['Unpaid'] || 0) + b.total;
      } else {
        totalSales += b.total;
        paymentStats[b.paymentMethod] = (paymentStats[b.paymentMethod] || 0) + b.total;
      }
    }

    const dateStr = fastFormatDate(b.timestamp);
    if (!dailyStats[dateStr]) dailyStats[dateStr] = { orders: 0, subtotal: 0, discount: 0, tax: 0, sales: 0, timestamp: b.timestamp };
    dailyStats[dateStr].orders += 1;
    dailyStats[dateStr].subtotal += b.subtotal;
    dailyStats[dateStr].discount += b.discount || 0;
    dailyStats[dateStr].tax += b.tax;

    let receivedAmount = b.total;
    if (pm.startsWith('Split')) {
       const creditMatch = pm.match(/Credit:\s*₹?([\d.]+)/);
       const unpaidMatch = pm.match(/Unpaid:\s*₹?([\d.]+)/);
       const creditAmt = creditMatch && creditMatch[1] ? parseFloat(creditMatch[1]) : 0;
       const unpaidAmt = unpaidMatch && unpaidMatch[1] ? parseFloat(unpaidMatch[1]) : 0;
       receivedAmount = Math.max(0, b.total - creditAmt - unpaidAmt);
    } else if (pm === 'Credit' || pm === 'Unpaid' || pm === 'Udhar') {
       receivedAmount = 0;
    }
    dailyStats[dateStr].sales += receivedAmount;

    const billDate = new Date(b.timestamp);
    const dayName = WEEKDAY_NAMES[billDate.getDay()];
    if (weekdayStats[dayName]) {
      weekdayStats[dayName].sales += receivedAmount;
      weekdayStats[dayName].orders += 1;
    }

    const billTs = Number(b.timestamp);
    if (Number.isFinite(billTs)) {
      const hour = new Date(billTs).getHours();
      const hourStr = formatHourSlot(hour, '24h');
      if (!hourlyStats[hourStr]) hourlyStats[hourStr] = { orders: 0, sales: 0 };
      hourlyStats[hourStr].orders += 1;
      hourlyStats[hourStr].sales += b.total;
    }

    const items = b.items || b.data?.items || [];
    for (const item of items) {
      const name = getItemName(item);
      const price = getItemPrice(item);
      const category = item?.menuItem?.category || (item as unknown as { category?: string })?.category || 'Uncategorized';

      if (!itemStats[name]) itemStats[name] = { qty: 0, revenue: 0, category };
      itemStats[name].qty += item.quantity;
      itemStats[name].revenue += (price * item.quantity);

      if (!categoryStats[category]) {
        categoryStats[category] = { qty: 0, revenue: 0 };
      }
      categoryStats[category].qty += item.quantity;
      categoryStats[category].revenue += (price * item.quantity);
    }
  }

  return {
    totalSales,
    totalOrders: activeOrdersCount,
    totalTax,
    subTotal,
    totalDiscount,
    totalUnpaid,
    paymentStats,
    dailyStats,
    hourlyStats,
    itemStats,
    weekdayStats: Object.values(weekdayStats),
    categoryStats
  };
};
