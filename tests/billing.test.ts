import { describe, it, expect } from 'vitest';
import {
  roundCurrency,
  getOrderItemPrice,
  calculateSubtotal,
  calculateDiscountAmount,
  calculateBillTotals,
  parseSplitPayment,
  formatSplitPayment,
} from '../src/utils/billingMath';

describe('💰 Production Subtotal & Currency Rounding', () => {
  it('calculates subtotal for single and multiple items accurately', () => {
    expect(calculateSubtotal([{ price: 100, quantity: 1 }])).toBe(100);
    expect(
      calculateSubtotal([
        { price: 180, quantity: 2 },
        { price: 220, quantity: 1 },
        { price: 40, quantity: 3 },
      ])
    ).toBe(700);
  });

  it('handles empty arrays and decimal floating-point edge cases cleanly', () => {
    expect(calculateSubtotal([])).toBe(0);
    expect(calculateSubtotal([{ price: 99.5, quantity: 2 }])).toBe(199);
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);
    expect(getOrderItemPrice({ menuItem: { price: 150 } })).toBe(150);
    expect(getOrderItemPrice({ price: -5 })).toBe(0);
  });
});

describe('🎁 Production Discount & GST Bill Totals', () => {
  it('computes percentage and flat discounts with clamping', () => {
    expect(calculateDiscountAmount(1000, 10, 'percentage')).toBe(100);
    expect(calculateDiscountAmount(500, 0, 'percentage')).toBe(0);
    expect(calculateDiscountAmount(500, 150, 'percentage')).toBe(500);
    expect(calculateDiscountAmount(500, -25, 'amount')).toBe(0);
    expect(calculateDiscountAmount(500, 900, 'amount')).toBe(500);
    expect(calculateDiscountAmount(500, 'abc', 'percentage')).toBe(0);
  });

  it('calculates GST on taxable amount (subtotal - discount) including 0% GST', () => {
    const res = calculateBillTotals(
      [{ price: 500, quantity: 1 }],
      5,
      'percentage',
      12
    );
    expect(res.subtotal).toBe(500);
    expect(res.discountVal).toBe(25);
    expect(res.taxableAmount).toBe(475);
    expect(res.tax).toBe(57); // 12% of 475 = 57
    expect(res.total).toBe(532);

    const zeroGst = calculateBillTotals([{ price: 300, quantity: 2 }], 50, 'amount', 0);
    expect(zeroGst.subtotal).toBe(600);
    expect(zeroGst.discountVal).toBe(50);
    expect(zeroGst.tax).toBe(0);
    expect(zeroGst.total).toBe(550);
  });

  it('handles large multi-item restaurant bills accurately', () => {
    const res = calculateBillTotals(
      [
        { price: 250, quantity: 3 },
        { price: 320, quantity: 2 },
        { price: 180, quantity: 1 },
        { price: 60, quantity: 4 },
      ],
      10,
      'percentage',
      18
    );
    // subtotal = 750 + 640 + 180 + 240 = 1810
    expect(res.subtotal).toBe(1810);
    expect(res.discountVal).toBe(181);
    expect(res.taxableAmount).toBe(1629);
    expect(res.tax).toBe(293.22);
    expect(res.total).toBe(1922); // Grand total is rounded to nearest rupee for POS cash billing
  });
});

describe('💳 Split Payment Parse & Format', () => {
  it('round-trips formatted split payment components', () => {
    const formatted = formatSplitPayment({
      Cash: 250.5,
      UPI: 300,
      Card: 0,
      Credit: 100.25,
      Unpaid: 0,
    });
    const parsed = parseSplitPayment(formatted);
    expect(parsed).toEqual({
      Cash: 250.5,
      UPI: 300,
      Card: 0,
      Credit: 100.25,
      Unpaid: 0,
    });
  });

  it('returns zeroed components for non-split strings', () => {
    expect(parseSplitPayment('Cash')).toEqual({
      Cash: 0,
      UPI: 0,
      Card: 0,
      Credit: 0,
      Unpaid: 0,
    });
  });
});
