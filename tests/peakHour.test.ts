import { describe, it, expect } from 'vitest';
import { formatHourSlot, getPeakHour } from '../src/utils/reportHelpers';

describe('formatHourSlot', () => {
  it('formats 24h, 12h, and 12h-short slots including midnight rollover', () => {
    expect(formatHourSlot(0, '24h')).toBe('00:00 - 01:00');
    expect(formatHourSlot(0, '12h')).toBe('12:00 AM – 1:00 AM');
    expect(formatHourSlot(12, '12h-short')).toBe('12 PM – 1 PM');
    expect(formatHourSlot(15, '12h-short')).toBe('3 PM – 4 PM');
    expect(formatHourSlot(23, '24h')).toBe('23:00 - 00:00');
    expect(formatHourSlot(23, '12h')).toBe('11:00 PM – 12:00 AM');
    expect(formatHourSlot(23, '12h-short')).toBe('11 PM – 12 AM');
  });
});

describe('getPeakHour', () => {
  it('distinguishes highest sales hour from most orders hour (₹90+₹90 at 14:00 vs ₹900 at 15:00)', () => {
    const hourlyStats = {
      '14:00 - 15:00': { orders: 2, sales: 180 },
      '15:00 - 16:00': { orders: 1, sales: 900 },
    };

    const bySales = getPeakHour(hourlyStats, 'sales');
    expect(bySales?.hourKey).toBe('15:00 - 16:00');
    expect(bySales?.label12hShort).toBe('3 PM – 4 PM');
    expect(bySales?.sales).toBe(900);
    expect(bySales?.orders).toBe(1);

    const byOrders = getPeakHour(hourlyStats, 'orders');
    expect(byOrders?.hourKey).toBe('14:00 - 15:00');
    expect(byOrders?.label12hShort).toBe('2 PM – 3 PM');
    expect(byOrders?.orders).toBe(2);
    expect(byOrders?.sales).toBe(180);
  });

  it('breaks ties deterministically regardless of key insertion order', () => {
    const statsA = {
      '18:00 - 19:00': { orders: 2, sales: 500 },
      '12:00 - 13:00': { orders: 2, sales: 500 },
      '15:00 - 16:00': { orders: 3, sales: 500 },
    };
    expect(getPeakHour(statsA, 'sales')?.hourKey).toBe('15:00 - 16:00');

    const statsB = {
      '18:00 - 19:00': { orders: 2, sales: 500 },
      '12:00 - 13:00': { orders: 2, sales: 500 },
    };
    expect(getPeakHour(statsB, 'sales')?.hourKey).toBe('12:00 - 13:00');
    expect(getPeakHour(statsB, 'orders')?.hourKey).toBe('12:00 - 13:00');
  });

  it('handles legacy 23:00 - 24:00 key and ignores empty or invalid keys', () => {
    expect(getPeakHour({})).toBeNull();
    expect(getPeakHour({ 'NaN:00 - NaN:00': { orders: 5, sales: 500 } })).toBeNull();
    expect(getPeakHour({ '10:00 - 11:00': { orders: 0, sales: 0 } })).toBeNull();

    const late = getPeakHour({ '23:00 - 24:00': { orders: 1, sales: 350 } }, 'sales');
    expect(late?.hour).toBe(23);
    expect(late?.label24h).toBe('23:00 - 00:00');
    expect(late?.label12hShort).toBe('11 PM – 12 AM');
  });
});
