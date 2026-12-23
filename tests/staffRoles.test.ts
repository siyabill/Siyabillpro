import { describe, it, expect } from 'vitest';
import { roleCanAccessTab } from '../src/contexts/AppContext';

describe('Staff Role Access Matrix (Sprint 4)', () => {
  it('allows owner full access to every tab', () => {
    for (const tab of ['dashboard', 'tables', 'quick', 'kot', 'menu', 'stock', 'reports', 'customers', 'staff', 'settings', 'subscription', 'help']) {
      expect(roleCanAccessTab('owner', tab)).toBe(true);
      expect(roleCanAccessTab(null, tab)).toBe(true);
    }
  });

  it('blocks manager from staff payroll, settings, and subscription', () => {
    expect(roleCanAccessTab('manager', 'dashboard')).toBe(true);
    expect(roleCanAccessTab('manager', 'reports')).toBe(true);
    expect(roleCanAccessTab('manager', 'menu')).toBe(true);
    expect(roleCanAccessTab('manager', 'staff')).toBe(false);
    expect(roleCanAccessTab('manager', 'settings')).toBe(false);
    expect(roleCanAccessTab('manager', 'subscription')).toBe(false);
  });

  it('restricts cashier to billing & customer tabs only', () => {
    expect(roleCanAccessTab('cashier', 'tables')).toBe(true);
    expect(roleCanAccessTab('cashier', 'quick')).toBe(true);
    expect(roleCanAccessTab('cashier', 'customers')).toBe(true);
    expect(roleCanAccessTab('cashier', 'reports')).toBe(false);
    expect(roleCanAccessTab('cashier', 'menu')).toBe(false);
    expect(roleCanAccessTab('cashier', 'staff')).toBe(false);
  });

  it('restricts waiter to order & kitchen tabs only', () => {
    expect(roleCanAccessTab('waiter', 'tables')).toBe(true);
    expect(roleCanAccessTab('waiter', 'quick')).toBe(true);
    expect(roleCanAccessTab('waiter', 'kot')).toBe(true);
    expect(roleCanAccessTab('waiter', 'dashboard')).toBe(false);
    expect(roleCanAccessTab('waiter', 'customers')).toBe(false);
    expect(roleCanAccessTab('waiter', 'reports')).toBe(false);
  });
});
