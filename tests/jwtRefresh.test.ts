import { describe, it, expect, vi, beforeEach } from 'vitest';

const refreshSessionMock = vi.fn();

vi.mock('../src/supabase', () => ({
  supabase: {
    auth: {
      refreshSession: (...args: any[]) => refreshSessionMock(...args),
    },
  },
}));

vi.mock('../src/db/client', () => ({
  localDb: { table: vi.fn(() => ({})) },
  notifyGlobalChange: vi.fn(),
  getUserId: vi.fn(() => 'user-1'),
  locallyCreatedIds: new Set<string>(),
}));

import { isJwtExpiredError, runWithJwtRefresh } from '../src/db/hybridTable';

describe('JWT Expired Auto-Refresh & Retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('detects JWT expired / PGRST301 / 401 errors accurately', () => {
    expect(isJwtExpiredError({ message: 'JWT expired' })).toBe(true);
    expect(isJwtExpiredError({ message: 'invalid JWT: token is expired' })).toBe(true);
    expect(isJwtExpiredError({ code: 'PGRST301', message: 'auth error' })).toBe(true);
    expect(isJwtExpiredError({ code: 'PGRST303', message: 'expired' })).toBe(true);
    expect(isJwtExpiredError({ status: 401, message: 'Unauthorized' })).toBe(true);

    expect(isJwtExpiredError({ message: 'Network error' })).toBe(false);
    expect(isJwtExpiredError(null)).toBe(false);
  });

  it('refreshes session and retries once when operation fails with JWT expired', async () => {
    refreshSessionMock.mockResolvedValueOnce({
      data: { session: { access_token: 'new-token' } },
      error: null,
    });

    const op = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'JWT expired' } })
      .mockResolvedValueOnce({ data: { id: 1 }, error: null });

    const res = await runWithJwtRefresh(op);

    expect(refreshSessionMock).toHaveBeenCalledTimes(1);
    expect(op).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ data: { id: 1 }, error: null });
  });

  it('does not retry if refreshSession fails', async () => {
    refreshSessionMock.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid Refresh Token' },
    });

    const op = vi.fn().mockResolvedValueOnce({ data: null, error: { message: 'JWT expired' } });

    const res = await runWithJwtRefresh(op);

    expect(refreshSessionMock).toHaveBeenCalledTimes(1);
    expect(op).toHaveBeenCalledTimes(1);
    expect(res.error?.message).toBe('JWT expired');
  });
});
