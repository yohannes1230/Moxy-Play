import { describe, it, expect } from 'vitest';
import { QuickTriviaEngine, type TriviaAction } from './index.js';
import { simulateTriviaSuite } from './simulate.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

describe('Quick Trivia Engine Unit & Ruleset Verification', () => {
  const p1: PlayerRef = { id: 'p1', displayName: 'Player 1', seat: 0 };
  const p2: PlayerRef = { id: 'p2', displayName: 'Player 2', seat: 1 };
  const engine = new QuickTriviaEngine();

  function makeEnv(
    actorId: string,
    action: TriviaAction,
    expectedVersion: number,
    serverTimestampMs: number = 1000 + expectedVersion * 100
  ): ActionEnvelope<TriviaAction> {
    return {
      actionId: `trivia-act-${expectedVersion + 1}`,
      actorType: 'PLAYER',
      actorUserId: actorId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy: [],
    };
  }

  it('initializes match with 5 questions in ANSWERING phase', () => {
    const state = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-init',
      serverTimestampMs: 1000,
    });

    expect(state.questions).toHaveLength(5);
    expect(state.currentRoundIndex).toBe(0);
    expect(state.phase).toBe('ANSWERING');
    expect(state.status).toBe('IN_PROGRESS');
  });

  it('strictly hides correctOptionIndex in public state during ANSWERING phase', () => {
    const state = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-hide',
      serverTimestampMs: 1000,
    });

    // Public state for player 1
    const pub1 = engine.getPublicState(state, 'p1');
    expect(pub1.currentQuestion.correctOptionIndex).toBeNull();

    // Public state for player 2
    const pub2 = engine.getPublicState(state, 'p2');
    expect(pub2.currentQuestion.correctOptionIndex).toBeNull();
  });

  it('reveals correct answer and scores speed bonus during ROUND_REVEAL phase', () => {
    let state = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-scoring',
      serverTimestampMs: 1000,
    });

    const question = state.questions[0]!;
    const correctIdx = question.correctOptionIndex;
    const wrongIdx = (correctIdx + 1) % 4;

    // Player 1 answers correctly at t=2000ms (1000ms elapsed)
    state = engine.reduce(
      state,
      makeEnv('p1', { type: 'SUBMIT_ANSWER', roundIndex: 0, optionIndex: correctIdx }, 0, 2000)
    );
    expect(state.phase).toBe('ANSWERING'); // P2 hasn't answered yet

    // Player 2 answers incorrectly at t=4000ms
    state = engine.reduce(
      state,
      makeEnv('p2', { type: 'SUBMIT_ANSWER', roundIndex: 0, optionIndex: wrongIdx }, 1, 4000)
    );

    // Both answered: transitions to ROUND_REVEAL
    expect(state.phase).toBe('ROUND_REVEAL');
    expect(state.players[0]?.score).toBeGreaterThan(100); // 100 base + speed bonus
    expect(state.players[1]?.score).toBe(0); // Wrong answer gets 0

    // Public state during ROUND_REVEAL exposes the correct answer
    const pubReveal = engine.getPublicState(state, 'p1');
    expect(pubReveal.currentQuestion.correctOptionIndex).toBe(correctIdx);
  });

  it('completes match after 5 rounds and awards victory to player with higher score', () => {
    let state = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-full',
      serverTimestampMs: 1000,
    });

    let ver = 0;
    for (let r = 0; r < 5; r++) {
      const q = state.questions[r]!;
      // P1 answers correct, P2 answers wrong
      state = engine.reduce(
        state,
        makeEnv(
          'p1',
          { type: 'SUBMIT_ANSWER', roundIndex: r, optionIndex: q.correctOptionIndex },
          ver++,
          2000 + r * 20000
        )
      );
      state = engine.reduce(
        state,
        makeEnv(
          'p2',
          { type: 'SUBMIT_ANSWER', roundIndex: r, optionIndex: (q.correctOptionIndex + 1) % 4 },
          ver++,
          3000 + r * 20000
        )
      );
      // Proceed to next round
      state = engine.reduce(
        state,
        makeEnv('p1', { type: 'PROCEED_ROUND' }, ver++, 8000 + r * 20000)
      );
    }

    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.outcome?.winnerPlayerId).toBe('p1');
    expect(state.outcome?.reason).toBe('WIN');
    expect(state.players[0]?.score).toBeGreaterThan(500);
    expect(state.players[1]?.score).toBe(0);
  });

  it('P1-1: deterministically selects varied 5-question sets across different matchIds while preserving replay determinism', () => {
    const a1 = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-seed-alpha',
      serverTimestampMs: 1000,
    });
    const a2 = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-seed-alpha',
      serverTimestampMs: 1000,
    });
    const b1 = engine.createInitialState([p1, p2], undefined, {
      matchId: 'trivia-seed-beta',
      serverTimestampMs: 1000,
    });

    const idsA1 = a1.questions.map((q) => q.id);
    const idsA2 = a2.questions.map((q) => q.id);
    const idsB1 = b1.questions.map((q) => q.id);

    expect(idsA1).toHaveLength(5);
    expect(idsA1).toEqual(idsA2);
    expect(idsA1).not.toEqual(idsB1);
  });
});

describe('Quick Trivia Headless Bot Simulation & Deterministic Replay Suite', () => {
  it('executes 100+ simulations with 100% deterministic replay pass rate', () => {
    const report = simulateTriviaSuite(100);

    expect(report.totalMatches).toBe(100);
    expect(report.replayPassedCount).toBe(100);
    expect(report.replayFailedCount).toBe(0);
    expect(report.zeroDriftConfirmed).toBe(true);
  });
});
