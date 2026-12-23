import { describe, it, expect } from 'vitest';
import {
  compactBillItem,
  expandBillItem,
  compactBillData,
  compactKdsItem,
  expandKdsItem,
} from '../src/db/hybridTable';

describe('Bill & KDS compact JSONB tuple storage serializers', () => {
  const bloatedOrderItem = {
    menuItem: {
      id: 'item-veg-chowmein-01',
      name: 'Veg Chowmein',
      price: 90,
      category: 'Chinese',
      isActive: true,
      isFavorite: false,
      printerTarget: 'kitchen' as const,
      variants: [
        { name: 'Half', price: 60, isActive: true },
        { name: 'Full', price: 90, isActive: true },
      ],
    },
    quantity: 2,
    printedQuantity: 2,
  };

  it('encodes standard items as tuple [n, p, q, c] and shrinks JSON by >75%', () => {
    const compact = compactBillItem(bloatedOrderItem);
    expect(compact).toEqual(['Veg Chowmein', 90, 2, 'Chinese']);

    const beforeBytes = JSON.stringify(bloatedOrderItem).length;
    const afterBytes = JSON.stringify(compact).length;
    expect(afterBytes).toBeLessThan(beforeBytes * 0.25);
  });

  it('round-trips tuple items back to standard OrderItem shape', () => {
    const compact = compactBillItem(bloatedOrderItem);
    const expanded = expandBillItem(compact);
    expect(expanded).toEqual({
      menuItem: {
        id: '',
        name: 'Veg Chowmein',
        price: 90,
        category: 'Chinese',
      },
      quantity: 2,
    });
  });

  it('preserves optional id & stock binding only when linked', () => {
    const stockLinked = compactBillItem({
      menuItem: {
        id: 'cold-drink-1',
        name: 'Coke',
        price: 40,
        category: 'Drinks',
        stockItemId: 'stk-coke',
        stockQtyPerUnit: 1,
      },
      quantity: 3,
    });
    expect(stockLinked).toEqual(['Coke', 40, 3, 'Drinks', 'cold-drink-1', 'stk-coke', 1]);

    const expanded = expandBillItem(stockLinked);
    expect(expanded.menuItem.id).toBe('cold-drink-1');
    expect(expanded.menuItem.stockItemId).toBe('stk-coke');
    expect(expanded.menuItem.stockQtyPerUnit).toBe(1);
    expect(expanded.quantity).toBe(3);
  });

  it('keeps backward compatibility with compact object and legacy OrderItem rows', () => {
    const fromCompactObj = expandBillItem({
      id: 'item-1',
      n: 'Masala Dosa',
      p: 110,
      q: 1,
      c: 'South Indian',
    });
    expect(fromCompactObj.menuItem.name).toBe('Masala Dosa');
    expect(fromCompactObj.menuItem.price).toBe(110);
    expect(fromCompactObj.quantity).toBe(1);

    const fromLegacy = expandBillItem(bloatedOrderItem);
    expect(fromLegacy.menuItem.name).toBe('Veg Chowmein');
    expect(fromLegacy.menuItem.variants).toBeUndefined();
  });

  it('strips transient UI flags and empty values from bill data', () => {
    const clean = compactBillData(
      {
        shouldPrint: true,
        isEditing: false,
        tempId: 'tmp-1',
        items: [bloatedOrderItem],
        mergedTableIds: [],
        primaryTableId: null,
        note: '',
        status: 'cancelled',
      },
      { discountType: 'percentage', discountRate: 10 }
    );
    expect(clean).toEqual({
      status: 'cancelled',
      discountType: 'percentage',
      discountRate: 10,
    });
  });

  it('compacts and expands KDS items while preserving printerTarget', () => {
    const barItem = compactKdsItem({
      menuItem: {
        id: 'mojito-1',
        name: 'Virgin Mojito',
        price: 120,
        category: 'Bar',
        printerTarget: 'bar',
        variants: [{ name: 'Large', price: 160 }],
      },
      quantity: 1,
    });
    expect(barItem).toEqual({
      id: 'mojito-1',
      n: 'Virgin Mojito',
      p: 120,
      q: 1,
      pt: 'bar',
    });

    const expanded = expandKdsItem(barItem);
    expect(expanded.menuItem.printerTarget).toBe('bar');
    expect(expanded.menuItem.name).toBe('Virgin Mojito');
    expect(expanded.quantity).toBe(1);
  });
});
