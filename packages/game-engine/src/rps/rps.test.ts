import { describe, it, expect } from 'vitest';
import {
  RockPaperScissorsEngine,
  computeRPSCommitment,
  determineRPSWinner,
  type RPSAction,
} from './index.js';
import { simulateRPSSuite } from './simulate.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

describe('Rock Paper Scissors Engine Unit & Ruleset Verification', () => {
  const p1: PlayerRef = { id: 'p1', displayName: 'Player 1', seat: 0 };
  const p2: PlayerRef = { id: 'p2', displayName: 'Player 2', seat: 1 };
  const engine = new RockPaperScissorsEngine();

  function makeEnv(
    actorId: string,
    action: RPSAction,
    expectedVersion: number
  ): ActionEnvelope<RPSAction> {
    return {
      actionId: `rps-act-${expectedVersion + 1}`,
      actorType: 'PLAYER',
      actorUserId: actorId,
      clientAction: action,
      serverTimestampMs: 1000 + expectedVersion * 100,
      expectedVersion,
      entropy: [],
    };
  }

  it('verifies game rules: Rock beats Scissors, Scissors beats Paper, Paper beats Rock, tie on equal', () => {
    expect(determineRPSWinner('ROCK', 'SCISSORS')).toBe(1);
    expect(determineRPSWinner('SCISSORS', 'PAPER')).toBe(1);
    expect(determineRPSWinner('PAPER', 'ROCK')).toBe(1);

    expect(determineRPSWinner('SCISSORS', 'ROCK')).toBe(2);
    expect(determineRPSWinner('PAPER', 'SCISSORS')).toBe(2);
    expect(determineRPSWinner('ROCK', 'PAPER')).toBe(2);

    expect(determineRPSWinner('ROCK', 'ROCK')).toBe(0);
    expect(determineRPSWinner('PAPER', 'PAPER')).toBe(0);
    expect(determineRPSWinner('SCISSORS', 'SCISSORS')).toBe(0);
  });

  it('hides choices during COMMIT phase and transitions to REVEAL once both players commit', () => {
    let state = engine.createInitialState([p1, p2]);
    expect(state.phase).toBe('COMMIT');

    const p1Nonce = 'secret-nonce-1';
    const p1Hash = computeRPSCommitment('ROCK', p1Nonce);

    const p2Nonce = 'secret-nonce-2';
    const p2Hash = computeRPSCommitment('SCISSORS', p2Nonce);

    // Player 1 commits
    state = engine.reduce(
      state,
      makeEnv('p1', { type: 'COMMIT_CHOICE', commitmentHash: p1Hash }, 0)
    );
    expect(state.phase).toBe('COMMIT');

    // Public state for p2 strictly hides p1's choice!
    const publicState = engine.getPublicState(state, 'p2');
    expect(publicState.players[0]?.hasCommitted).toBe(true);
    expect(publicState.players[0]?.revealedChoice).toBeNull();

    // Player 2 commits -> transitions to REVEAL phase!
    state = engine.reduce(
      state,
      makeEnv('p2', { type: 'COMMIT_CHOICE', commitmentHash: p2Hash }, 1)
    );
    expect(state.phase).toBe('REVEAL');
  });

  it('rejects reveal when choice or nonce does not match commitment hash', () => {
    let state = engine.createInitialState([p1, p2]);

    const p1Nonce = 'secret-nonce-1';
    const p1Hash = computeRPSCommitment('ROCK', p1Nonce);
    const p2Hash = computeRPSCommitment('PAPER', 'secret-2');

    state = engine.reduce(
      state,
      makeEnv('p1', { type: 'COMMIT_CHOICE', commitmentHash: p1Hash }, 0)
    );
    state = engine.reduce(
      state,
      makeEnv('p2', { type: 'COMMIT_CHOICE', commitmentHash: p2Hash }, 1)
    );

    // Player 1 attempts to cheat by revealing SCISSORS instead of committed ROCK
    const cheatVal = engine.validateAction(state, 'p1', {
      type: 'REVEAL_CHOICE',
      choice: 'SCISSORS',
      nonce: p1Nonce,
    });
    expect(cheatVal.valid).toBe(false);
    expect(cheatVal.errorCode).toBe('COMMITMENT_MISMATCH');

    // Honest reveal of ROCK is valid
    const honestVal = engine.validateAction(state, 'p1', {
      type: 'REVEAL_CHOICE',
      choice: 'ROCK',
      nonce: p1Nonce,
    });
    expect(honestVal.valid).toBe(true);
  });

  it('awards point to round winner and completes match when target score is reached', () => {
    let state = engine.createInitialState([p1, p2]); // Best of 3 (first to 2)

    // --- ROUND 1: P1 plays ROCK, P2 plays SCISSORS (P1 wins) ---
    const h1_1 = computeRPSCommitment('ROCK', 'n1');
    const h2_1 = computeRPSCommitment('SCISSORS', 'n2');
    state = engine.reduce(state, makeEnv('p1', { type: 'COMMIT_CHOICE', commitmentHash: h1_1 }, 0));
    state = engine.reduce(state, makeEnv('p2', { type: 'COMMIT_CHOICE', commitmentHash: h2_1 }, 1));

    state = engine.reduce(
      state,
      makeEnv('p1', { type: 'REVEAL_CHOICE', choice: 'ROCK', nonce: 'n1' }, 2)
    );
    state = engine.reduce(
      state,
      makeEnv('p2', { type: 'REVEAL_CHOICE', choice: 'SCISSORS', nonce: 'n2' }, 3)
    );

    expect(state.players[0]?.score).toBe(1);
    expect(state.players[1]?.score).toBe(0);
    expect(state.currentRound).toBe(2);
    expect(state.phase).toBe('COMMIT');

    // --- ROUND 2: P1 plays PAPER, P2 plays ROCK (P1 wins second point -> MATCH WIN) ---
    const h1_2 = computeRPSCommitment('PAPER', 'n3');
    const h2_2 = computeRPSCommitment('ROCK', 'n4');
    state = engine.reduce(state, makeEnv('p1', { type: 'COMMIT_CHOICE', commitmentHash: h1_2 }, 4));
    state = engine.reduce(state, makeEnv('p2', { type: 'COMMIT_CHOICE', commitmentHash: h2_2 }, 5));

    state = engine.reduce(
      state,
      makeEnv('p1', { type: 'REVEAL_CHOICE', choice: 'PAPER', nonce: 'n3' }, 6)
    );
    state = engine.reduce(
      state,
      makeEnv('p2', { type: 'REVEAL_CHOICE', choice: 'ROCK', nonce: 'n4' }, 7)
    );

    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.outcome?.winnerPlayerId).toBe('p1');
    expect(state.outcome?.reason).toBe('WIN');
    expect(state.players[0]?.score).toBe(2);
  });
});

describe('Rock Paper Scissors Headless Bot Simulation & Deterministic Replay Suite', () => {
  it('executes 100+ simulations with 100% deterministic replay pass rate', () => {
    const report = simulateRPSSuite(100);

    expect(report.totalMatches).toBe(100);
    expect(report.replayPassedCount).toBe(100);
    expect(report.replayFailedCount).toBe(0);
    expect(report.zeroDriftConfirmed).toBe(true);
  });
});
