import { describe, it, expect } from 'vitest';
import {
  normalizeWhatsAppPhone,
  buildWhatsAppBillMessage,
  buildWhatsAppBillUrl,
} from '../src/utils/whatsappBillShare';

describe('WhatsApp Bill Share Helper', () => {
  it('normalizes 10-digit Indian numbers to 91XXXXXXXXXX', () => {
    expect(normalizeWhatsAppPhone('9876543210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('')).toBe('');
  });

  it('builds a formatted bill message and valid wa.me URL', () => {
    const payload = {
      restaurantName: 'Spice Villa',
      gstNumber: '22AAAAA0000A1Z5',
      bill: {
        id: 'bill-1',
        billNumber: 7,
        tableId: 3,
        subtotal: 300,
        discount: 20,
        tax: 14,
        total: 294,
        paymentMethod: 'UPI',
        timestamp: 1700000000000,
        customerName: 'Amit',
        customerPhone: '9876543210',
        items: [
          { menuItem: { id: 'm1', name: 'Paneer Tikka', price: 150, category: 'Starter' }, quantity: 2 },
        ],
        data: {},
      },
    };

    const msg = buildWhatsAppBillMessage(payload);
    expect(msg).toContain('*SPICE VILLA*');
    expect(msg).toContain('Bill No: #000007');
    expect(msg).toContain('Paneer Tikka x2 = Rs.300.00');
    expect(msg).toContain('Discount: -Rs.20.00');
    expect(msg).toContain('*TOTAL: Rs.294.00*');

    const url = buildWhatsAppBillUrl(payload);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
  });
});
