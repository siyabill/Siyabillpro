import { describe, it, expect } from 'vitest';
import { countWeekdaysInRange, calculateBackendStats } from '../src/utils/reportHelpers';

describe('Day Performance Logic (countWeekdaysInRange & calculateBackendStats)', () => {
  it('returns 0 for weekdays outside a single-day range', () => {
    // 2026-12-23 is a Wednesday (index 3)
    const counts = countWeekdaysInRange('2026-12-23', '2026-12-23');
    expect(counts).toEqual([0, 0, 0, 1, 0, 0, 0]);
  });

  it('counts exact occurrences in a 30-day range (e.g. 5 vs 4 occurrences)', () => {
    // 2026-11-24 (Tue) to 2026-12-23 (Wed) = 30 days → Tue (2) and Wed (3) occur 5 times, others 4
    const counts = countWeekdaysInRange('2026-11-24', '2026-12-23');
    expect(counts.reduce((a, b) => a + b, 0)).toBe(30);
    expect(counts[2]).toBe(5); // Tuesday
    expect(counts[3]).toBe(5); // Wednesday
    expect(counts[0]).toBe(4); // Sunday
  });

  it('computes accurate weekday received sales and real counts without fake || 1', () => {
    const wedTs = new Date(2026, 11, 23, 14, 0, 0).getTime(); // Wed Dec 23 2026
    const stats = calculateBackendStats(
      [
        {
          id: 'b1',
          tableId: 1,
          items: [],
          subtotal: 500,
          tax: 0,
          total: 500,
          paymentMethod: 'Cash',
          timestamp: wedTs,
          data: {},
        },
        {
          id: 'b2',
          tableId: 2,
          items: [],
          subtotal: 300,
          tax: 0,
          total: 300,
          paymentMethod: 'Credit',
          timestamp: wedTs,
          data: {},
        },
      ],
      '2026-12-23',
      '2026-12-23'
    );

    const wed = stats.weekdayStats.find(d => d.day === 'Wednesday')!;
    const sun = stats.weekdayStats.find(d => d.day === 'Sunday')!;
    expect(wed.count).toBe(1);
    expect(wed.sales).toBe(500); // Received only (Credit excluded)
    expect(wed.orders).toBe(2);
    expect(sun.count).toBe(0); // Not falsely set to 1
    expect(sun.sales).toBe(0);
  });
});
