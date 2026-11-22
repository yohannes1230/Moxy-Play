import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryMatchmakingService, READY_CHECK_DURATION_MS } from './matchmaking.js';

describe('InMemoryMatchmakingService & 5-Second Ready Check', () => {
  let mm: InMemoryMatchmakingService;

  beforeEach(() => {
    vi.useFakeTimers();
    mm = new InMemoryMatchmakingService();
  });

  it('queues a player and prevents duplicate queue entries', async () => {
    const res1 = await mm.joinQueue({
      userId: 'p1',
      displayName: 'Alice',
      gameSlug: 'xo',
    });
    expect(res1.queued).toBe(true);
    expect(res1.match).toBeUndefined();

    // Duplicate join
    const resDup = await mm.joinQueue({
      userId: 'p1',
      displayName: 'Alice',
      gameSlug: 'xo',
    });
    expect(resDup.queued).toBe(false);
    expect(resDup.error).toContain('ALREADY_IN_QUEUE');
  });

  it('allows leaving queue cleanly', async () => {
    await mm.joinQueue({
      userId: 'p1',
      displayName: 'Alice',
      gameSlug: 'xo',
    });

    const leaveRes = await mm.leaveQueue({ userId: 'p1' });
    expect(leaveRes.success).toBe(true);
    expect(leaveRes.gameSlug).toBe('xo');

    const status = await mm.getQueueStatus('xo');
    expect(status.playersInQueue).toBe(0);
  });

  it('triggers 5-second ready-check when 2 players join queue for xo', async () => {
    const now = Date.now();
    vi.setSystemTime(now);

    const r1 = await mm.joinQueue({ userId: 'p1', displayName: 'Alice', gameSlug: 'xo' });
    expect(r1.match).toBeUndefined();

    const r2 = await mm.joinQueue({ userId: 'p2', displayName: 'Bob', gameSlug: 'xo' });
    expect(r2.match).toBeDefined();

    const match = r2.match!;
    expect(match.matchId).toBeDefined();
    expect(match.gameSlug).toBe('xo');
    expect(match.status).toBe('PENDING');
    expect(match.players).toHaveLength(2);
    expect(match.players[0]!.userId).toBe('p1');
    expect(match.players[1]!.userId).toBe('p2');
    expect(match.deadlineMs).toBe(now + READY_CHECK_DURATION_MS);
  });

  it('confirms match when all players confirm within 5 seconds', async () => {
    await mm.joinQueue({ userId: 'p1', displayName: 'Alice', gameSlug: 'xo' });
    const r2 = await mm.joinQueue({ userId: 'p2', displayName: 'Bob', gameSlug: 'xo' });
    const matchId = r2.match!.matchId;

    // Player 1 confirms
    const c1 = await mm.confirmReady({ matchId, userId: 'p1' });
    expect(c1.allReady).toBe(false);
    expect(c1.session?.players.find((p) => p.userId === 'p1')?.confirmed).toBe(true);

    // Player 2 confirms
    const c2 = await mm.confirmReady({ matchId, userId: 'p2' });
    expect(c2.allReady).toBe(true);
    expect(c2.session?.status).toBe('CONFIRMED');
  });

  it('cancels match and returns non-declining player to front of queue on ready decline', async () => {
    await mm.joinQueue({ userId: 'p1', displayName: 'Alice', gameSlug: 'xo' });
    const r2 = await mm.joinQueue({ userId: 'p2', displayName: 'Bob', gameSlug: 'xo' });
    const matchId = r2.match!.matchId;

    // Bob declines
    const dec = await mm.declineReady({ matchId, userId: 'p2' });
    expect(dec.cancelled).toBe(true);
    expect(dec.session?.status).toBe('CANCELLED');
    expect(dec.session?.cancelReason).toBe('DECLINED');
    expect(dec.session?.declinedByUserId).toBe('p2');
    expect(dec.requeuedPlayers).toEqual(['p1']);

    // Alice is back in queue
    const status = await mm.getQueueStatus('xo');
    expect(status.playersInQueue).toBe(1);

    // If Charlie joins, Alice and Charlie match immediately!
    const r3 = await mm.joinQueue({ userId: 'p3', displayName: 'Charlie', gameSlug: 'xo' });
    expect(r3.match).toBeDefined();
    expect(r3.match?.players.map((p) => p.userId)).toEqual(['p1', 'p3']);
  });

  it('times out after 5 seconds: cancels match, requeues confirmed players, drops unconfirmed', async () => {
    const timeoutMock = vi.fn();
    mm.setReadyCheckTimeoutHandler(timeoutMock);

    await mm.joinQueue({ userId: 'p1', displayName: 'Alice', gameSlug: 'xo' });
    const r2 = await mm.joinQueue({ userId: 'p2', displayName: 'Bob', gameSlug: 'xo' });
    const matchId = r2.match!.matchId;

    // Alice confirms, Bob does nothing
    await mm.confirmReady({ matchId, userId: 'p1' });

    // Advance 5.1 seconds
    vi.advanceTimersByTime(READY_CHECK_DURATION_MS + 100);

    const session = await mm.getReadyCheck(matchId);
    expect(session?.status).toBe('CANCELLED');
    expect(session?.cancelReason).toBe('TIMEOUT');

    expect(timeoutMock).toHaveBeenCalled();
    const requeued = timeoutMock.mock.calls[0]![1];
    expect(requeued).toEqual(['p1']); // Alice confirmed so she is requeued; Bob timed out and is dropped

    // Verify Alice is still in queue, Bob is not
    const status = await mm.getQueueStatus('xo');
    expect(status.playersInQueue).toBe(1);
  });
});
