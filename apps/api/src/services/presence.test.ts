import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryPresenceService, GRACE_PERIOD_MS } from './presence.js';

describe('InMemoryPresenceService', () => {
  let presence: InMemoryPresenceService;

  beforeEach(() => {
    vi.useFakeTimers();
    presence = new InMemoryPresenceService();
  });

  it('registers connection and marks player ONLINE', async () => {
    const userId = 'user-1';
    await presence.registerConnection(userId, 'socket-1');

    expect(await presence.isPlayerOnline(userId)).toBe(true);
    const record = await presence.getPlayerPresence(userId);
    expect(record?.status).toBe('ONLINE');
    expect(record?.socketId).toBe('socket-1');
  });

  it('marks player DISCONNECTED upon disconnection and sets grace expiration', async () => {
    const userId = 'user-1';
    await presence.registerConnection(userId, 'socket-1');
    await presence.registerDisconnection(userId, 'socket-1');

    expect(await presence.isPlayerOnline(userId)).toBe(false);
    const record = await presence.getPlayerPresence(userId);
    expect(record?.status).toBe('DISCONNECTED');
    expect(record?.graceExpiresAt).toBeDefined();
  });

  it('restores ONLINE status and cancels grace timer if player reconnects within 60 seconds', async () => {
    const userId = 'user-1';
    const onExpired = vi.fn();

    await presence.registerConnection(userId, 'socket-1');
    await presence.registerDisconnection(userId, 'socket-1', onExpired);

    // Fast-forward 30 seconds (less than 60s grace period)
    vi.advanceTimersByTime(30000);
    expect(onExpired).not.toHaveBeenCalled();

    // Reconnect with new socket
    await presence.registerConnection(userId, 'socket-2');
    expect(await presence.isPlayerOnline(userId)).toBe(true);

    // Fast-forward another 40 seconds (total 70s passed)
    vi.advanceTimersByTime(40000);
    // onExpired should NEVER have been called because reconnection cancelled it
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('triggers onGracePeriodExpired when 60 seconds elapse without reconnection', async () => {
    const userId = 'user-1';
    const onExpired = vi.fn();

    await presence.registerConnection(userId, 'socket-1');
    await presence.registerDisconnection(userId, 'socket-1', onExpired);

    expect(onExpired).not.toHaveBeenCalled();

    // Advance beyond 60s
    vi.advanceTimersByTime(GRACE_PERIOD_MS + 100);

    expect(onExpired).toHaveBeenCalledWith(userId);
    expect(await presence.getPlayerPresence(userId)).toBeNull();
  });
});
