import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionManager } from './sessionManager.js';

describe('T3 Client SessionManager (Fake Timers)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules proactive refresh at ~80% of expiresIn and serializes concurrent refreshes', async () => {
    let refreshCalls = 0;
    const refreshedTokens: string[] = [];

    const manager = new SessionManager({
      refreshFn: async (rt) => {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 100));
        return {
          token: `jwt-${refreshCalls}`,
          refreshToken: `rt-${refreshCalls}-${rt}`,
          expiresIn: 10,
        };
      },
      onTokenRefreshed: (token) => {
        refreshedTokens.push(token);
      },
      onSessionExpired: vi.fn(),
    });

    manager.setSession({ token: 'jwt-0', refreshToken: 'rt-0', expiresIn: 10 });

    // Concurrent manual refreshNow() calls share one in-flight request
    const p1 = manager.refreshNow();
    const p2 = manager.refreshNow();
    await vi.advanceTimersByTimeAsync(150);
    const [t1, t2] = await Promise.all([p1, p2]);
    expect(t1).toBe('jwt-1');
    expect(t2).toBe('jwt-1');
    expect(refreshCalls).toBe(1);

    // Next proactive refresh triggers at 80% of 10s = 8000ms
    await vi.advanceTimersByTimeAsync(8200);
    expect(refreshCalls).toBe(2);
    expect(refreshedTokens).toEqual(['jwt-1', 'jwt-2']);
    manager.dispose();
  });

  it('falls back to Telegram reauth on refresh failure, and triggers onSessionExpired if both fail', async () => {
    const onExpired = vi.fn();
    let tgCalls = 0;

    const manager = new SessionManager({
      refreshFn: async () => {
        throw new Error('AUTH_SESSION_REVOKED');
      },
      reauthTelegramFn: async () => {
        tgCalls++;
        if (tgCalls === 1) {
          return { token: 'tg-jwt-1', refreshToken: 'tg-rt-1', expiresIn: 10 };
        }
        throw new Error('INIT_DATA_EXPIRED');
      },
      onTokenRefreshed: vi.fn(),
      onSessionExpired: onExpired,
    });

    manager.setSession({ token: 'jwt-0', refreshToken: 'rt-0', expiresIn: 10 });

    // First failure falls back to Telegram initData reauth
    const recovered = await manager.refreshNow();
    expect(recovered).toBe('tg-jwt-1');
    expect(onExpired).not.toHaveBeenCalled();

    // Second failure when Telegram initData also fails -> triggers onSessionExpired
    const failed = await manager.refreshNow();
    expect(failed).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    manager.dispose();
  });
});
