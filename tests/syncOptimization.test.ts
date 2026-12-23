import { describe, it, expect, vi, beforeEach } from 'vitest';

const fromMock = vi.fn();

vi.mock('../src/supabase', () => ({
  supabase: {
    from: (...args: any[]) => fromMock(...args),
    auth: {
      onAuthStateChange: vi.fn(),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeAllChannels: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../src/db/client', () => {
  const noopTable = {
    count: vi.fn().mockResolvedValue(1),
    toArray: vi.fn().mockResolvedValue([]),
    bulkPut: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  return {
    localDb: {
      table: vi.fn(() => noopTable),
      transaction: vi.fn(async (_mode: string, _tables: any[], fn: () => Promise<void>) => fn()),
    },
    notifyGlobalChange: vi.fn(),
    getUserId: vi.fn(() => 'user-1'),
    locallyCreatedIds: new Set<string>(),
  };
});

vi.mock('../src/db/hybridTable', () => ({
  getTable: vi.fn(() => ({
    onlineOnly: false,
    fromRow: (r: any) => r,
  })),
  db: {},
  runWithJwtRefresh: async (op: () => Promise<any>) => op(),
}));

vi.mock('../src/db/printQueue', () => ({
  handleCloudAutoPrint: vi.fn(),
  startPrintQueueProcessor: vi.fn(),
  stopPrintQueueProcessor: vi.fn(),
}));

import {
  POLL_INTERVAL_REALTIME_MS,
  POLL_INTERVAL_FALLBACK_MS,
  MAX_POLL_BACKOFF_MS,
  BILLS_INITIAL_SYNC_DAYS,
  computeNextPollDelayMs,
  pullTable,
} from '../src/db/sync';

describe('Sync Polling & Deduplication Optimization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('uses longer poll interval when Realtime is healthy and backs off exponentially on errors', () => {
    expect(computeNextPollDelayMs(true, 0)).toBe(POLL_INTERVAL_REALTIME_MS);
    expect(computeNextPollDelayMs(false, 0)).toBe(POLL_INTERVAL_FALLBACK_MS);

    expect(computeNextPollDelayMs(false, 1)).toBe(POLL_INTERVAL_FALLBACK_MS * 2);
    expect(computeNextPollDelayMs(false, 2)).toBe(POLL_INTERVAL_FALLBACK_MS * 4);
    expect(computeNextPollDelayMs(true, 1)).toBe(POLL_INTERVAL_REALTIME_MS * 2);
    expect(computeNextPollDelayMs(true, 10)).toBe(MAX_POLL_BACKOFF_MS);
  });

  it('deduplicates concurrent pullTable calls for the same table and user', async () => {
    let resolveQuery!: (val: any) => void;
    const queryPromise = new Promise(resolve => {
      resolveQuery = resolve;
    });

    const queryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn(() => queryPromise),
    };
    fromMock.mockReturnValue(queryBuilder);

    const p1 = pullTable('bills', 'user-1');
    const p2 = pullTable('bills', 'user-1');

    // Wait one microtask tick so dexie count() finishes and reaches supabase.from()
    await new Promise(r => setTimeout(r, 0));
    resolveQuery({ data: [], error: null });

    const [ok1, ok2] = await Promise.all([p1, p2]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it('caps initial bills sync to last 90 days when no last_sync cursor exists', async () => {
    const gteMock = vi.fn().mockReturnThis();
    const queryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      gte: gteMock,
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    fromMock.mockReturnValue(queryBuilder);

    const before = Date.now();
    const ok = await pullTable('bills', 'user-1');
    const after = Date.now();

    expect(ok).toBe(true);
    expect(gteMock).toHaveBeenCalledTimes(1);
    const [col, cutoff] = gteMock.mock.calls[0];
    expect(col).toBe('timestamp');
    const expectedWindow = BILLS_INITIAL_SYNC_DAYS * 24 * 60 * 60 * 1000;
    expect(cutoff).toBeGreaterThanOrEqual(before - expectedWindow - 1000);
    expect(cutoff).toBeLessThanOrEqual(after - expectedWindow + 1000);
  });

  it('returns false on Supabase error so auto-poll can back off', async () => {
    const queryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: null, error: { message: 'PGRST003 timeout' } }),
    };
    fromMock.mockReturnValue(queryBuilder);

    const ok = await pullTable('bills', 'user-1');
    expect(ok).toBe(false);
  });
});
