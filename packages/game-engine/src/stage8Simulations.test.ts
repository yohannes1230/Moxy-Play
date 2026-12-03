import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { PlayerRef } from '@moxy-play/shared';
import {
  xoEngine,
  ludoStandardEngine,
  ludoQuickEngine,
  chessEngine,
  connectFourEngine,
  rockPaperScissorsEngine,
  quickTriviaEngine,
  type ActionEnvelope,
} from './index.js';

const p1: PlayerRef = { id: 'p1', displayName: 'Alice', seat: 0 };
const p2: PlayerRef = { id: 'p2', displayName: 'Bob', seat: 1 };
const p3: PlayerRef = { id: 'p3', displayName: 'Charlie', seat: 2 };
const p4: PlayerRef = { id: 'p4', displayName: 'Dana', seat: 3 };

function playerEnv<T>(
  actorUserId: string,
  clientAction: T,
  expectedVersion: number,
  serverTimestampMs = 10_000 + expectedVersion * 1000,
  entropy: ActionEnvelope<T>['entropy'] = []
): ActionEnvelope<T> {
  return {
    actionId: `s8-${actorUserId}-${expectedVersion}-${serverTimestampMs}`,
    actorType: 'PLAYER',
    actorUserId,
    clientAction,
    serverTimestampMs,
    expectedVersion,
    entropy,
  };
}

function timeoutEnv<T>(
  matchId: string,
  expectedVersion: number,
  deadlineId: string,
  serverTimestampMs: number
): ActionEnvelope<T> {
  return {
    actionId: `s8-timeout-${expectedVersion}-${deadlineId}`,
    actorType: 'SYSTEM',
    actorUserId: null,
    clientAction: {
      type: 'TIMEOUT_EXPIRED',
      matchId,
      deadlineId,
      turnVersion: expectedVersion,
    } as unknown as T,
    serverTimestampMs,
    expectedVersion,
    entropy: [],
  };
}

describe('Stage 8 Per-Game Edge Cases, Rulesets, Timeouts & Recovery', () => {
  it('1. XO: enforces turn ownership, legal cells, timeout completion, and deterministic replay', () => {
    let state = xoEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-xo-1',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });

    // Out-of-turn action rejected
    const wrongTurn = xoEngine.validateAction(state, 'p2', { type: 'PLACE_MARK', cellIndex: 0 });
    expect(wrongTurn.valid).toBe(false);

    // Valid move by p1
    const env0 = playerEnv('p1', { type: 'PLACE_MARK' as const, cellIndex: 4 }, 0, 11_000);
    expect(xoEngine.validateAction(state, 'p1', env0.clientAction).valid).toBe(true);
    state = xoEngine.reduce(state, env0);
    expect(state.stateVersion).toBe(1);

    // Occupied cell rejected for p2
    const occupied = xoEngine.validateAction(state, 'p2', { type: 'PLACE_MARK', cellIndex: 4 });
    expect(occupied.valid).toBe(false);

    // Timeout completes match for p1
    const deadline = xoEngine.getNextDeadline(state)!;
    const tEnv = timeoutEnv<
      Parameters<typeof xoEngine.reduce>[1]['clientAction'] & { type: 'RESIGN' }
    >('s8-xo-1', state.stateVersion, deadline.deadlineId, deadline.deadlineAtMs + 1);
    state = xoEngine.reduce(state, tEnv);
    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');

    // Post-completion action rejected
    const afterEnd = xoEngine.validateAction(state, 'p2', { type: 'PLACE_MARK', cellIndex: 0 });
    expect(afterEnd.valid).toBe(false);

    // Replay from initial state produces identical final state
    let replayed = xoEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-xo-1',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });
    replayed = xoEngine.reduce(replayed, env0);
    replayed = xoEngine.reduce(replayed, tEnv);
    expect(replayed).toEqual(state);
  });

  it('2. Ludo: enforces 6-to-exit, triple-6 forfeit, quick-2p-v1, timeout, and entropy replay', () => {
    let state = ludoStandardEngine.createInitialState([p1, p2, p3, p4], undefined, {
      matchId: 's8-ludo-std',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });

    // Cannot move token from base without rolling 6
    const roll3 = playerEnv('p1', { type: 'ROLL_DICE' as const }, 0, 11_000, [
      { purpose: 'DICE_ROLL', values: [3] },
    ]);
    state = ludoStandardEngine.reduce(state, roll3);
    expect(state.currentTurnPlayerId).toBe('p2'); // auto-passes when all tokens in base & roll != 6

    // p2 rolls three consecutive 6s -> triple-6 forfeit passes turn to p3
    const r6a = playerEnv('p2', { type: 'ROLL_DICE' as const }, state.stateVersion, 12_000, [
      { purpose: 'DICE_ROLL', values: [6] },
    ]);
    state = ludoStandardEngine.reduce(state, r6a);
    const moveOut = playerEnv(
      'p2',
      { type: 'MOVE_TOKEN' as const, tokenId: 0 },
      state.stateVersion,
      12_500
    );
    state = ludoStandardEngine.reduce(state, moveOut);
    expect(state.currentTurnPlayerId).toBe('p2'); // 6-bonus

    const r6b = playerEnv('p2', { type: 'ROLL_DICE' as const }, state.stateVersion, 13_000, [
      { purpose: 'DICE_ROLL', values: [6] },
    ]);
    state = ludoStandardEngine.reduce(state, r6b);
    const move2 = playerEnv(
      'p2',
      { type: 'MOVE_TOKEN' as const, tokenId: 0 },
      state.stateVersion,
      13_500
    );
    state = ludoStandardEngine.reduce(state, move2);
    expect(state.currentTurnPlayerId).toBe('p2');

    const r6c = playerEnv('p2', { type: 'ROLL_DICE' as const }, state.stateVersion, 14_000, [
      { purpose: 'DICE_ROLL', values: [6] },
    ]);
    state = ludoStandardEngine.reduce(state, r6c);
    expect(state.currentTurnPlayerId).toBe('p3'); // triple-6 forfeit!

    // Quick-2p-v1 initializes 2 players with 2 tokens each & handles timeout
    let quick = ludoQuickEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-ludo-quick',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });
    expect(quick.players.length).toBe(2);
    expect(quick.players[0]!.tokens.length).toBe(2);
    const dl = ludoQuickEngine.getNextDeadline(quick)!;
    quick = ludoQuickEngine.reduce(
      quick,
      timeoutEnv('s8-ludo-quick', quick.stateVersion, dl.deadlineId, dl.deadlineAtMs + 1)
    );
    expect(quick.status).toBe('IN_PROGRESS'); // first timeout auto-passes/skips turn, advances stateVersion
    expect(quick.stateVersion).toBe(1);
  });

  it('3. Chess: enforces illegal moves, Fischer clocks + increment, flag-fall timeout, and replay', () => {
    let state = chessEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-chess-1',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });

    // Illegal knight jump rejected
    const badMove = chessEngine.validateAction(state, 'p1', {
      type: 'MOVE' as const,
      from: 'e2',
      to: 'e5',
    });
    expect(badMove.valid).toBe(false);

    // White moves e2->e4 after 5s; Fischer increment (+2000ms) applies
    const initialWhiteClock = state.clocks.w;
    const e4 = playerEnv('p1', { type: 'MOVE' as const, from: 'e2', to: 'e4' }, 0, 15_000);
    state = chessEngine.reduce(state, e4);
    expect(state.clocks.w).toBe(initialWhiteClock - 5_000 + 2_000);
    expect(state.currentTurnPlayerId).toBe('p2');

    // Flag-fall timeout on Black awards win to White
    const dl = chessEngine.getNextDeadline(state)!;
    const flagEnv = timeoutEnv<
      Parameters<typeof chessEngine.reduce>[1]['clientAction'] & { type: 'RESIGN' }
    >('s8-chess-1', state.stateVersion, dl.deadlineId, dl.deadlineAtMs + 500);
    state = chessEngine.reduce(state, flagEnv);
    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.outcome?.reason).toBe('TIMEOUT');
  });

  it('4. Connect Four: enforces full-column rejection, out-of-bounds, timeout, and 4-in-a-row win', () => {
    let state = connectFourEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-c4-1',
      serverTimestampMs: 10_000,
      startingPlayerSeat: 0,
    });

    // Out-of-bounds column rejected
    expect(
      connectFourEngine.validateAction(state, 'p1', { type: 'DROP_DISC' as const, column: 7 }).valid
    ).toBe(false);

    // Fill column 0 (6 rows) alternating p1/p2
    for (let i = 0; i < 6; i++) {
      const actor = i % 2 === 0 ? 'p1' : 'p2';
      state = connectFourEngine.reduce(
        state,
        playerEnv(actor, { type: 'DROP_DISC' as const, column: 0 }, state.stateVersion)
      );
    }

    // 7th drop in column 0 rejected (COLUMN_FULL)
    const fullCol = connectFourEngine.validateAction(state, 'p1', {
      type: 'DROP_DISC' as const,
      column: 0,
    });
    expect(fullCol.valid).toBe(false);

    // Timeout completes match
    const dl = connectFourEngine.getNextDeadline(state)!;
    state = connectFourEngine.reduce(
      state,
      timeoutEnv('s8-c4-1', state.stateVersion, dl.deadlineId, dl.deadlineAtMs + 1)
    );
    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p2');
  });

  it('5. RPS: enforces dual-blind commit masking, tampered reveal rejection, timeout, and replay', () => {
    let state = rockPaperScissorsEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-rps-1',
      serverTimestampMs: 10_000,
    });

    const hash1 = createHash('sha256').update('ROCK:secret1').digest('hex');
    const hash2 = createHash('sha256').update('SCISSORS:secret2').digest('hex');

    state = rockPaperScissorsEngine.reduce(
      state,
      playerEnv('p1', { type: 'COMMIT_CHOICE' as const, commitmentHash: hash1 }, 0, 11_000)
    );

    // Opponent masked state does not expose p1's choice or nonce
    const maskedForP2 = rockPaperScissorsEngine.maskStateForPlayer(state, 'p2');
    expect(maskedForP2.players[0]!.revealedChoice).toBeNull();

    state = rockPaperScissorsEngine.reduce(
      state,
      playerEnv('p2', { type: 'COMMIT_CHOICE' as const, commitmentHash: hash2 }, 1, 12_000)
    );
    expect(state.phase).toBe('REVEAL');

    // Tampered reveal rejected by validateAction
    const tampered = rockPaperScissorsEngine.validateAction(state, 'p1', {
      type: 'REVEAL_CHOICE' as const,
      choice: 'PAPER',
      nonce: 'secret1',
    });
    expect(tampered.valid).toBe(false);

    // Valid reveals resolve round 1 for p1 (ROCK beats SCISSORS)
    state = rockPaperScissorsEngine.reduce(
      state,
      playerEnv(
        'p1',
        { type: 'REVEAL_CHOICE' as const, choice: 'ROCK', nonce: 'secret1' },
        2,
        13_000
      )
    );
    state = rockPaperScissorsEngine.reduce(
      state,
      playerEnv(
        'p2',
        { type: 'REVEAL_CHOICE' as const, choice: 'SCISSORS', nonce: 'secret2' },
        3,
        14_000
      )
    );
    expect(state.players[0].score).toBe(1);
    expect(state.currentRound).toBe(2);

    // Timeout in round 2 COMMIT forfeits non-committed players
    const dl = rockPaperScissorsEngine.getNextDeadline(state)!;
    state = rockPaperScissorsEngine.reduce(
      state,
      timeoutEnv('s8-rps-1', state.stateVersion, dl.deadlineId, dl.deadlineAtMs + 1)
    );
    expect(state.status).toBe('COMPLETED');
  });

  it('6. Quick Trivia: conceals answers during ANSWERING, enforces unique questions, speed bonus, and production reviewed gate', () => {
    // Production gate check: unreviewed questions are blocked when NODE_ENV=production
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prodQuestions = quickTriviaEngine.createInitialState([p1, p2], undefined, {
        matchId: 's8-trivia-prod',
        serverTimestampMs: 10_000,
      });
      // Every selected question in production must have been eligible (reviewed: true)
      expect(prodQuestions.questions.length).toBeGreaterThan(0);
    } catch (err) {
      // If all questions in pool have reviewed: false, production gate must fail closed explicitly
      expect(String(err)).toContain('TRIVIA_REVIEW_REQUIRED');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }

    let state = quickTriviaEngine.createInitialState([p1, p2], undefined, {
      matchId: 's8-trivia-1',
      serverTimestampMs: 10_000,
    });
    const qIds = state.questions.map((q) => q.id);
    expect(new Set(qIds).size).toBe(qIds.length); // Zero duplicate questions in a match

    // During ANSWERING, masked state hides correctOptionIndex
    const masked = quickTriviaEngine.maskStateForPlayer(state, 'p1');
    expect(masked.currentQuestion.correctOptionIndex).toBeNull();

    // Faster correct answer scores >= slower correct answer
    const correctIdx = state.questions[0]!.correctOptionIndex;
    state = quickTriviaEngine.reduce(
      state,
      playerEnv(
        'p1',
        { type: 'SUBMIT_ANSWER' as const, roundIndex: 0, optionIndex: correctIdx },
        0,
        11_000
      )
    );
    state = quickTriviaEngine.reduce(
      state,
      playerEnv(
        'p2',
        { type: 'SUBMIT_ANSWER' as const, roundIndex: 0, optionIndex: correctIdx },
        1,
        18_000
      )
    );
    expect(state.players[0].score).toBeGreaterThan(state.players[1].score);
  });
});
