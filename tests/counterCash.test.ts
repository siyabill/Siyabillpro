import { describe, it, expect } from 'vitest';
import {
  calculateCounterCashTotals,
  calculateCounterCashReconciliation,
  getBillCashAmount,
  DenominationCounts,
} from '../src/utils/billingMath';

describe('Counter Cash & Coin Closing (Production billingMath)', () => {
  it('correctly calculates big notes total (owner takeaway)', () => {
    const counts: DenominationCounts = {
      notes500: 10, // 5000
      notes200: 5,  // 1000
      notes100: 8,  // 800
      notes50: 4,   // 200
      notes20: 0,
      notes10: 0,
      notes5: 0,
      coins20: 0,
      coins10: 0,
      coins5: 0,
      coins2: 0,
      coins1: 0,
    };

    const res = calculateCounterCashTotals(counts);
    expect(res.bigNotesTotal).toBe(7000);
    expect(res.ownerWithdrawal).toBe(7000);
    expect(res.smallNotesCoinsTotal).toBe(0);
    expect(res.counterClosingFloat).toBe(0);
    expect(res.totalCashCounted).toBe(7000);
  });

  it('correctly calculates small notes & coins left in counter float', () => {
    const counts: DenominationCounts = {
      notes500: 0,
      notes200: 0,
      notes100: 0,
      notes50: 0,
      notes20: 10, // 200
      notes10: 15, // 150
      notes5: 6,   // 30
      coins20: 5,  // 100
      coins10: 10, // 100
      coins5: 20,  // 100
      coins2: 25,  // 50
      coins1: 50,  // 50
    };

    const res = calculateCounterCashTotals(counts);
    expect(res.bigNotesTotal).toBe(0);
    expect(res.smallNotesTotal).toBe(380);
    expect(res.coinsTotal).toBe(400);
    expect(res.smallNotesCoinsTotal).toBe(780);
    expect(res.totalCashCounted).toBe(780);
    expect(res.ownerWithdrawal).toBe(0);
    expect(res.counterClosingFloat).toBe(780);
  });

  it('correctly splits combined drawer into owner takeaway and morning counter float', () => {
    const counts: DenominationCounts = {
      notes500: 20, // 10,000
      notes200: 10, // 2,000
      notes100: 15, // 1,500
      notes50: 10,  // 500
      notes20: 15,  // 300
      notes10: 20,  // 200
      notes5: 10,   // 50
      coins20: 5,   // 100
      coins10: 15,  // 150
      coins5: 20,   // 100
      coins2: 25,   // 50
      coins1: 30,   // 30
    };

    const res = calculateCounterCashTotals(counts);
    expect(res.totalCashCounted).toBe(14980);
    expect(res.bigNotesTotal).toBe(14000);
    expect(res.smallNotesCoinsTotal).toBe(980);
    expect(res.ownerWithdrawal).toBe(14000);
    expect(res.counterClosingFloat).toBe(980);
  });

  it('handles custom owner withdrawal amount safely without negative counts', () => {
    const counts: DenominationCounts = {
      notes500: 20, // 10,000
      notes200: 5,  // 1,000
      notes100: 0,
      notes50: 0,
      notes20: 10,  // 200
      notes10: 10,  // 100
      notes5: 0,
      coins20: 0,
      coins10: 10,  // 100
      coins5: 0,
      coins2: 0,
      coins1: 0,
    };
    const res = calculateCounterCashTotals(counts, 11000);
    expect(res.totalCashCounted).toBe(11400);
    expect(res.ownerWithdrawal).toBe(11000);
    expect(res.counterClosingFloat).toBe(400);
  });

  it('reconciles cash sales (including split cash) minus cash expenses, ignoring cancelled bills and non-cash expenses', () => {
    const bills = [
      { paymentMethod: 'Cash', total: 10000 },
      { paymentMethod: 'Split (Cash: ₹6000.00, UPI: ₹1000.00)', total: 7000 },
      { paymentMethod: 'UPI', total: 5000 },
      { paymentMethod: 'Cash', total: 2000, data: { status: 'cancelled' } },
    ];
    const expenses = [
      { paymentMethod: 'Cash', amount: 1000 },
      { paymentMethod: 'UPI', amount: 2500 }, // non-cash expense must not deduct from drawer
    ];

    expect(getBillCashAmount(bills[1])).toBe(6000);
    expect(getBillCashAmount(bills[3])).toBe(0);

    // Expected cash = 10000 + 6000 - 1000 = 15000
    const match = calculateCounterCashReconciliation(bills, expenses, 15000);
    expect(match.cashSales).toBe(16000);
    expect(match.cashExpenses).toBe(1000);
    expect(match.expectedCash).toBe(15000);
    expect(match.discrepancy).toBe(0);

    const surplus = calculateCounterCashReconciliation(bills, expenses, 15200);
    expect(surplus.discrepancy).toBe(200);

    const shortage = calculateCounterCashReconciliation(bills, expenses, 14650);
    expect(shortage.discrepancy).toBe(-350);
  });
});
