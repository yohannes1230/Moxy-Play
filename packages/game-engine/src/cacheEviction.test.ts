import { describe, it, expect, vi, afterEach } from 'vitest';
import { InMemoryMatchRepository, KNOWN_GAMES } from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from './coordinator.js';

describe('T6 Complete Match Cache Eviction & Bounded Maps', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('evicts all completed matches via 5-minute unref grace timer and bounds failure maps across 10,000 matches', async () => {
    vi.useFakeTimers();
    const matchRepo = new InMemoryMatchRepository();
    const coordinator = new MultiGameMatchCoordinator(matchRepo);

    const p1 = '10000000-0000-4000-8000-000000000001';
    const p2 = '10000000-0000-4000-8000-000000000002';

    const startTime = Date.now();
    for (let i = 0; i < 10_000; i++) {
      const matchId = `66666666-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const roomId = `77777777-0000-4000-8000-${String(i).padStart(12, '0')}`;
      await coordinator.startMatch({
        matchId,
        roomId,
        gameSlug: 'xo',
        gameId: KNOWN_GAMES.xo.id,
        players: [
          { id: p1, seat: 0, displayName: 'P1' },
          { id: p2, seat: 1, displayName: 'P2' },
        ],
      });

      const res = await coordinator.handleAction({
        matchId,
        actorUserId: p1,
        actionId: `resign-${i}`,
        expectedVersion: 0,
        action: { type: 'RESIGN' },
      });
      expect(res.success).toBe(true);
      expect(res.state.status).toBe('COMPLETED');
      // Keep InMemoryMatchRepository bounded for test speed
      if (i % 500 === 499) {
        matchRepo.clear();
      }
    }

    const statsBeforeTimer = coordinator.cacheStats();
    expect(statsBeforeTimer.activeMatches).toBeLessThanOrEqual(200);

    // Advance 5 minutes so unref()ed finalizeMatch grace timers fire
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 100);

    const statsAfterTimer = coordinator.cacheStats();
    expect(statsAfterTimer.activeMatches).toBe(0);
    expect(statsAfterTimer.pendingEvictions).toBe(0);

    // Also verify restoreFailureCodes is bounded when reloading 1,000 unknown/unsupported matches
    for (let i = 0; i < 1000; i++) {
      const missingId = `88888888-0000-4000-8000-${String(i).padStart(12, '0')}`;
      await coordinator.reloadMatchFromRepository(missingId);
    }
    const statsAfterMisses = coordinator.cacheStats();
    expect(statsAfterMisses.restoreFailureCodes).toBeLessThanOrEqual(500);
    expect(statsAfterMisses.pendingActivationCleanups).toBeLessThanOrEqual(500);
    expect(Date.now() - startTime).toBeGreaterThan(0);
  }, 30_000);
});
