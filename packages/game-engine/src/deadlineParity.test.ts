import { describe, it, expect } from 'vitest';
import { KNOWN_GAMES } from '@moxy-play/shared';
import { buildDeadlineId, getExpectedDeadlineIdForMatch, getGameEngine } from './index.js';

describe('T10 Deadline ID Parity Across Engines, Coordinator, and Reconciler', () => {
  it('produces identical deadlineId from buildDeadlineId, getExpectedDeadlineIdForMatch, and every game engine', () => {
    const players = [
      { id: '11111111-1111-4111-8111-111111111111', seat: 0, displayName: 'P1' },
      { id: '22222222-2222-4222-8222-222222222222', seat: 1, displayName: 'P2' },
    ];

    for (const game of Object.values(KNOWN_GAMES)) {
      const matchId = `match-${game.slug}-1`;
      const engine = getGameEngine(game.slug);
      expect(engine).toBeTruthy();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const state = (engine as any).createInitialState(
        players,
        { matchId, serverTimestampMs: 1_700_000_000_000 },
        {
          matchId,
          serverTimestampMs: 1_700_000_000_000,
        }
      ) as { matchId: string; stateVersion: number };
      const next = engine!.getNextDeadline(state);
      expect(next).not.toBeNull();

      const fromBuilder = buildDeadlineId(game.id, state.matchId, state.stateVersion);
      const fromReconciler = getExpectedDeadlineIdForMatch(
        game.id,
        state.matchId,
        state.stateVersion
      );
      expect(fromBuilder).toBe(next!.deadlineId);
      expect(fromReconciler).toBe(next!.deadlineId);
    }

    expect(buildDeadlineId('unknown-game', 'm1', 0)).toBeNull();
  });
});
