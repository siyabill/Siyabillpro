import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DBCustomer } from '../src/db/types';

// In-memory store backing mocked db.customers & db.customerTransactions
let customersStore: DBCustomer[] = [];
let billsStore: any[] = [];
let transactionsStore: any[] = [];

vi.mock('../src/db/hybridTable', () => {
  return {
    db: {
      customers: {
        where: (field: keyof DBCustomer) => ({
          equals: (val: any) => ({
            toArray: async () => customersStore.filter(c => c[field] === val),
          }),
        }),
        get: async (id: string) => customersStore.find(c => c.id === id),
        put: async (record: DBCustomer) => {
          const idx = customersStore.findIndex(c => c.id === record.id);
          if (idx >= 0) customersStore[idx] = record;
          else customersStore.push(record);
          return record.id;
        },
        update: async (id: string, changes: Partial<DBCustomer>) => {
          const idx = customersStore.findIndex(c => c.id === id);
          if (idx < 0) throw new Error('Record not found locally');
          customersStore[idx] = { ...customersStore[idx], ...changes };
          return 1;
        },
        delete: async (id: string) => {
          customersStore = customersStore.filter(c => c.id !== id);
        },
        toArray: async () => [...customersStore],
      },
      bills: {
        where: (field: string) => ({
          equals: (val: any) => ({
            toArray: async () => billsStore.filter(b => b[field] === val),
          }),
        }),
        update: async (id: string, changes: Record<string, any>) => {
          const idx = billsStore.findIndex(b => b.id === id);
          if (idx >= 0) billsStore[idx] = { ...billsStore[idx], ...changes };
          return 1;
        },
      },
      customerTransactions: {
        where: () => ({
          equals: () => ({
            toArray: async () => [],
          }),
        }),
        put: async (tx: any) => {
          transactionsStore.push(tx);
          return tx.id;
        },
        toArray: async () => [...transactionsStore],
      },
      posCustomers: {
        dexieTable: {
          where: () => ({
            equals: () => ({
              first: async () => undefined,
            }),
          }),
        },
        toArray: async () => [],
      },
    },
  };
});

vi.mock('../src/db/client', () => ({
  notifyGlobalChange: vi.fn(),
}));

vi.mock('../src/db/sync', () => ({
  enqueueSync: vi.fn(),
}));

import {
  DEFAULT_CUSTOMER_CREDIT_LIMIT,
  resolveCustomerCreditLimit,
  checkCustomerCreditLimit,
  updateCustomerCreditLimit,
  getCreditAmountForBill,
  recordCustomerPayment,
} from '../src/db/customers';

describe('Customer Manual Credit Limit Management', () => {
  beforeEach(() => {
    customersStore = [];
    billsStore = [];
    transactionsStore = [];
  });

  it('resolveCustomerCreditLimit preserves 0 and valid positive limits, and defaults invalid values', () => {
    expect(resolveCustomerCreditLimit(0)).toBe(0);
    expect(resolveCustomerCreditLimit(2500)).toBe(2500);
    expect(resolveCustomerCreditLimit(50000)).toBe(50000);
    expect(resolveCustomerCreditLimit(undefined)).toBe(DEFAULT_CUSTOMER_CREDIT_LIMIT);
    expect(resolveCustomerCreditLimit(null)).toBe(DEFAULT_CUSTOMER_CREDIT_LIMIT);
    expect(resolveCustomerCreditLimit(-100)).toBe(DEFAULT_CUSTOMER_CREDIT_LIMIT);
    expect(resolveCustomerCreditLimit(Number.NaN)).toBe(DEFAULT_CUSTOMER_CREDIT_LIMIT);
  });

  it('updates credit limit up or down for an existing customer', async () => {
    customersStore.push({
      id: 'cust-1',
      name: 'Rahul',
      phone: '9876543210',
      creditLimit: 10000,
      balance: 3000,
      timestamp: 1000,
    });

    // Increase limit to 25,000
    const raised = await updateCustomerCreditLimit({
      customerId: 'cust-1',
      name: 'Rahul',
      phone: '9876543210',
      creditLimit: 25000,
    });
    expect(raised.creditLimit).toBe(25000);
    expect(customersStore[0].creditLimit).toBe(25000);

    // Decrease limit to 2,000 (even below current balance of 3,000)
    const lowered = await updateCustomerCreditLimit({
      customerId: 'cust-1',
      name: 'Rahul',
      phone: '9876543210',
      creditLimit: 2000,
    });
    expect(lowered.creditLimit).toBe(2000);
    expect(customersStore[0].creditLimit).toBe(2000);

    // Decrease limit to 0 (block credit)
    const blocked = await updateCustomerCreditLimit({
      customerId: 'cust-1',
      name: 'Rahul',
      phone: '9876543210',
      creditLimit: 0,
    });
    expect(blocked.creditLimit).toBe(0);
    expect(customersStore[0].creditLimit).toBe(0);
  });

  it('creates a customer record when setting credit limit for a CRM-only customer', async () => {
    const created = await updateCustomerCreditLimit({
      name: 'Priya',
      phone: '+91 9123456789',
      creditLimit: 5000,
    });

    expect(created.phone).toBe('9123456789');
    expect(created.name).toBe('Priya');
    expect(created.creditLimit).toBe(5000);
    expect(created.balance).toBe(0);
    expect(customersStore).toHaveLength(1);
  });

  it('rejects negative credit limits and missing phone numbers', async () => {
    await expect(
      updateCustomerCreditLimit({ name: 'Test', phone: '9876543210', creditLimit: -1 })
    ).rejects.toThrow();

    await expect(
      updateCustomerCreditLimit({ name: 'Test', phone: '', creditLimit: 5000 })
    ).rejects.toThrow();
  });

  it('checkCustomerCreditLimit enforces custom increased and decreased limits including 0', async () => {
    customersStore.push({
      id: 'cust-2',
      name: 'Amit',
      phone: '9988776655',
      creditLimit: 15000,
      balance: 11000,
      timestamp: 1000,
    });

    // Balance 11,000 + 3,500 = 14,500 <= 15,000 -> allowed
    const ok = await checkCustomerCreditLimit('9988776655', 3500);
    expect(ok.allowed).toBe(true);
    expect(ok.limit).toBe(15000);

    // Balance 11,000 + 5,000 = 16,000 > 15,000 -> blocked
    const over = await checkCustomerCreditLimit('9988776655', 5000);
    expect(over.allowed).toBe(false);
    expect(over.limit).toBe(15000);

    // Customer with limit 0 cannot take even ₹1 credit
    customersStore.push({
      id: 'cust-3',
      name: 'Zero Limit',
      phone: '9000000001',
      creditLimit: 0,
      balance: 0,
      timestamp: 1000,
    });
    const zeroCheck = await checkCustomerCreditLimit('9000000001', 100);
    expect(zeroCheck.allowed).toBe(false);
    expect(zeroCheck.limit).toBe(0);
  });

  it('recordCustomerPayment supports Unpaid option for full and partial credit settlements', async () => {
    customersStore.push({
      id: 'cust-4',
      name: 'Vikram',
      phone: '9876500001',
      creditLimit: 10000,
      balance: 1000,
      timestamp: 1000,
    });
    billsStore.push(
      { id: 'bill-1', customerPhone: '9876500001', total: 400, paymentMethod: 'Credit', timestamp: 1000 },
      { id: 'bill-2', customerPhone: '9876500001', total: 600, paymentMethod: 'Credit', timestamp: 2000 }
    );

    // Partial/mixed Unpaid repayment of ₹550 settles bill-1 fully (400 -> Unpaid) and bill-2 partially (150 Unpaid, 450 Credit)
    await recordCustomerPayment('cust-4', 550, 'Unpaid', 'Customer unavailable');

    expect(customersStore[0].balance).toBe(450);
    expect(billsStore[0].paymentMethod).toBe('Unpaid');
    expect(billsStore[1].paymentMethod).toBe('Split (Credit: ₹450.00, Unpaid: ₹150.00)');
    expect(getCreditAmountForBill(billsStore[0])).toBe(0);
    expect(getCreditAmountForBill(billsStore[1])).toBe(450);
    expect(transactionsStore[0].note).toBe('Marked Unpaid: Customer unavailable');
  });
});
