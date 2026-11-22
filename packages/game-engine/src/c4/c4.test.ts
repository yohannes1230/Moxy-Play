import { describe, it, expect } from 'vitest';
import { ConnectFourEngine, type C4Action } from './index.js';
import { simulateC4Suite } from './simulate.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

describe('Connect Four Engine Unit & Ruleset Verification', () => {
  const p1: PlayerRef = { id: 'p1', displayName: 'Player 1', seat: 0 };
  const p2: PlayerRef = { id: 'p2', displayName: 'Player 2', seat: 1 };
  const engine = new ConnectFourEngine();

  function makeEnv(
    actorId: string,
    action: C4Action,
    expectedVersion: number
  ): ActionEnvelope<C4Action> {
    return {
      actionId: `c4-act-${expectedVersion + 1}`,
      actorType: 'PLAYER',
      actorUserId: actorId,
      clientAction: action,
      serverTimestampMs: 1000 + expectedVersion * 100,
      expectedVersion,
      entropy: [],
    };
  }

  it('initializes standard 7x6 board with 42 empty cells', () => {
    const state = engine.createInitialState([p1, p2]);

    expect(state.board).toHaveLength(42);
    expect(state.board.every((cell) => cell === null)).toBe(true);
    expect(state.currentTurnPlayerId).toBe('p1');
    expect(state.currentDisc).toBe('R');
    expect(state.status).toBe('IN_PROGRESS');
  });

  it('drops disc with gravity to bottom row and rejects column-full move', () => {
    let state = engine.createInitialState([p1, p2]);

    // Drop in column 0: should land at bottom row 5 (index 5*7 + 0 = 35)
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 0 }, 0));
    expect(state.board[35]).toBe('R');
    expect(state.currentTurnPlayerId).toBe('p2');

    // Player 2 drops in column 0: lands at row 4 (index 4*7 + 0 = 28)
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 0 }, 1));
    expect(state.board[28]).toBe('Y');

    // Fill column 0 completely (4 more discs)
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 0 }, 2)); // row 3: 21
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 0 }, 3)); // row 2: 14
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 0 }, 4)); // row 1: 7
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 0 }, 5)); // row 0: 0

    expect(state.board[0]).toBe('Y');

    // 7th disc in column 0 must be rejected
    const val = engine.validateAction(state, 'p1', { type: 'DROP_DISC', column: 0 });
    expect(val.valid).toBe(false);
    expect(val.errorCode).toBe('COLUMN_FULL');
  });

  it('detects horizontal win (4 in a row)', () => {
    let state = engine.createInitialState([p1, p2]);

    // P1 drops at cols 0, 1, 2, 3; P2 drops at col 6
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 0 }, 0)); // P1: col 0
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 6 }, 1)); // P2: col 6
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 1 }, 2)); // P1: col 1
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 6 }, 3)); // P2: col 6
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 2 }, 4)); // P1: col 2
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 6 }, 5)); // P2: col 6
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 6)); // P1: col 3 -> WIN!

    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.winningLine).toEqual([35, 36, 37, 38]); // row 5 cols 0..3
    expect(state.outcome?.reason).toBe('WIN');
  });

  it('detects vertical win (4 in a row)', () => {
    let state = engine.createInitialState([p1, p2]);

    // P1 drops in col 3, P2 drops in col 4
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 0)); // row 5
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 4 }, 1));
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 2)); // row 4
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 4 }, 3));
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 4)); // row 3
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 4 }, 5));
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 6)); // row 2 -> WIN!

    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.winningLine).toEqual([17, 24, 31, 38]); // col 3 rows 2..5
  });

  it('detects diagonal win (/)', () => {
    let state = engine.createInitialState([p1, p2]);

    // Setup diagonal from col 0 row 5 up to col 3 row 2
    // col 0: 1 disc (P1)
    // col 1: 2 discs (P2, P1)
    // col 2: 3 discs (P2, P2, P1)
    // col 3: 4 discs (P2, P2, P2, P1)
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 0 }, 0)); // (5,0)=R
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 1 }, 1)); // (5,1)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 1 }, 2)); // (4,1)=R
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 2 }, 3)); // (5,2)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 6 }, 4)); // junk
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 2 }, 5)); // (4,2)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 2 }, 6)); // (3,2)=R
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 3 }, 7)); // (5,3)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 6 }, 8)); // junk
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 3 }, 9)); // (4,3)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 6 }, 10)); // junk
    state = engine.reduce(state, makeEnv('p2', { type: 'DROP_DISC', column: 3 }, 11)); // (3,3)=Y
    state = engine.reduce(state, makeEnv('p1', { type: 'DROP_DISC', column: 3 }, 12)); // (2,3)=R -> WIN!

    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p1');
    expect(state.winningLine).toEqual([35, 29, 23, 17]);
  });
});

describe('Connect Four Headless Bot Simulation & Deterministic Replay Suite', () => {
  it('executes 100+ simulations with 100% deterministic replay pass rate', () => {
    const report = simulateC4Suite(100);

    expect(report.totalMatches).toBe(100);
    expect(report.replayPassedCount).toBe(100);
    expect(report.replayFailedCount).toBe(0);
    expect(report.zeroDriftConfirmed).toBe(true);
  });
});
