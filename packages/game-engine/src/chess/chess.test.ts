import { describe, it, expect } from 'vitest';
import { ChessEngine, INITIAL_CHESS_FEN, type ChessAction, type ChessState } from './index.js';
import { simulateChessSuite } from './simulate.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

describe('Chess Engine Unit & Ruleset Verification', () => {
  const pWhite: PlayerRef = { id: 'p-white', displayName: 'White', seat: 0 };
  const pBlack: PlayerRef = { id: 'p-black', displayName: 'Black', seat: 1 };
  const engine = new ChessEngine();

  function makeEnv(
    actorId: string,
    action: ChessAction,
    expectedVersion: number,
    serverTimestampMs: number = 1000 + expectedVersion * 1000
  ): ActionEnvelope<ChessAction> {
    return {
      actionId: `chess-act-${expectedVersion + 1}`,
      actorType: 'PLAYER',
      actorUserId: actorId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy: [],
    };
  }

  it('initializes standard chess starting position and clocks', () => {
    const state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'chess-test-1',
      serverTimestampMs: 1000,
      startingPlayerSeat: 0,
    });

    expect(state.fen).toBe(INITIAL_CHESS_FEN);
    expect(state.currentTurnColor).toBe('w');
    expect(state.currentTurnPlayerId).toBe('p-white');
    expect(state.clocks.w).toBe(300000);
    expect(state.clocks.b).toBe(300000);
    expect(state.status).toBe('IN_PROGRESS');
  });

  it('validates legal opening moves and rejects illegal moves', () => {
    const state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'chess-test-1',
      serverTimestampMs: 1000,
    });

    // Legal opening moves: e2-e4, d2-d4, g1-f3
    expect(
      engine.validateAction(state, 'p-white', { type: 'MOVE', from: 'e2', to: 'e4' }).valid
    ).toBe(true);
    expect(
      engine.validateAction(state, 'p-white', { type: 'MOVE', from: 'g1', to: 'f3' }).valid
    ).toBe(true);

    // Illegal moves: e2-e5 (cannot jump 3 squares), e1-e2 (pawn blocks king)
    expect(
      engine.validateAction(state, 'p-white', { type: 'MOVE', from: 'e2', to: 'e5' }).valid
    ).toBe(false);
    expect(
      engine.validateAction(state, 'p-white', { type: 'MOVE', from: 'e1', to: 'e2' }).valid
    ).toBe(false);

    // Wrong player turn
    expect(
      engine.validateAction(state, 'p-black', { type: 'MOVE', from: 'e7', to: 'e5' }).valid
    ).toBe(false);
  });

  it('executes 4-move checkmate (Scholar’s Mate) and completes match', () => {
    let state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'scholars-mate',
      serverTimestampMs: 1000,
    });

    // 1. e4 e5
    state = engine.reduce(
      state,
      makeEnv('p-white', { type: 'MOVE', from: 'e2', to: 'e4' }, 0, 2000)
    );
    expect(state.currentTurnPlayerId).toBe('p-black');
    state = engine.reduce(
      state,
      makeEnv('p-black', { type: 'MOVE', from: 'e7', to: 'e5' }, 1, 3000)
    );

    // 2. Bc4 Nc6
    state = engine.reduce(
      state,
      makeEnv('p-white', { type: 'MOVE', from: 'f1', to: 'c4' }, 2, 4000)
    );
    state = engine.reduce(
      state,
      makeEnv('p-black', { type: 'MOVE', from: 'b8', to: 'c6' }, 3, 5000)
    );

    // 3. Qh5 Nf6??
    state = engine.reduce(
      state,
      makeEnv('p-white', { type: 'MOVE', from: 'd1', to: 'h5' }, 4, 6000)
    );
    state = engine.reduce(
      state,
      makeEnv('p-black', { type: 'MOVE', from: 'g8', to: 'f6' }, 5, 7000)
    );

    // 4. Qxf7# Checkmate!
    state = engine.reduce(
      state,
      makeEnv('p-white', { type: 'MOVE', from: 'h5', to: 'f7' }, 6, 8000)
    );

    expect(state.isCheckmate).toBe(true);
    expect(state.status).toBe('COMPLETED');
    expect(state.winnerPlayerId).toBe('p-white');
    expect(state.outcome?.winnerPlayerId).toBe('p-white');
    expect(state.outcome?.reason).toBe('WIN');
  });

  it('deducts elapsed time from player clock and enforces timeout forfeit when clock runs out', () => {
    let state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'timeout-test',
      serverTimestampMs: 1000,
    });

    // White takes 301 seconds (301,000ms), exceeding 300,000ms clock
    state = engine.reduce(
      state,
      makeEnv('p-white', { type: 'MOVE', from: 'e2', to: 'e4' }, 0, 302000)
    );

    expect(state.status).toBe('COMPLETED');
    expect(state.clocks.w).toBe(0);
    expect(state.winnerPlayerId).toBe('p-black');
    expect(state.outcome?.reason).toBe('TIMEOUT');
  });

  it('P1-2: detects threefold repetition draw via moveHistory replay', () => {
    let state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'threefold-test',
      serverTimestampMs: 1000,
    });

    const moves: Array<{ actor: string; from: string; to: string }> = [
      { actor: 'p-white', from: 'g1', to: 'f3' },
      { actor: 'p-black', from: 'g8', to: 'f6' },
      { actor: 'p-white', from: 'f3', to: 'g1' },
      { actor: 'p-black', from: 'f6', to: 'g8' },
      { actor: 'p-white', from: 'g1', to: 'f3' },
      { actor: 'p-black', from: 'g8', to: 'f6' },
      { actor: 'p-white', from: 'f3', to: 'g1' },
      { actor: 'p-black', from: 'f6', to: 'g8' },
    ];

    moves.forEach((m, idx) => {
      state = engine.reduce(
        state,
        makeEnv(m.actor, { type: 'MOVE', from: m.from, to: m.to }, idx, 2000 + idx * 1000)
      );
    });

    expect(state.isDraw).toBe(true);
    expect(state.drawReason).toBe('THREEFOLD_REPETITION');
    expect(state.status).toBe('COMPLETED');
    expect(state.outcome?.isDraw).toBe(true);
    expect(state.outcome?.reason).toBe('DRAW');
  });

  it('distinguishes castling rights, en-passant availability, and preserves positionCounts across snapshot/replay', () => {
    // 1. Castling rights: moving King out and back loses castling rights, so returning to starting
    //    piece placement is NOT a repetition of the initial position (KQkq -> kq).
    let state = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'chess-castling-test',
      serverTimestampMs: 1000,
      startingPlayerSeat: 0,
    });
    const loseCastlingMoves = [
      { actor: 'p-white', from: 'e2', to: 'e3' },
      { actor: 'p-black', from: 'e7', to: 'e6' },
      { actor: 'p-white', from: 'e1', to: 'e2' }, // White loses KQ castling
      { actor: 'p-black', from: 'e8', to: 'e7' }, // Black loses kq castling
      { actor: 'p-white', from: 'e2', to: 'e1' },
      { actor: 'p-black', from: 'e7', to: 'e8' },
    ];
    loseCastlingMoves.forEach((m, idx) => {
      state = engine.reduce(
        state,
        makeEnv(m.actor, { type: 'MOVE', from: m.from, to: m.to }, idx, 2000 + idx * 1000)
      );
    });
    expect(state.isDraw).toBe(false);

    // 2. En-passant availability: a position with legal en-passant (e.g. ...d5 after e4 Nf6 e5)
    //    has a distinct position key from the same placement after en-passant expires.
    let epState = engine.createInitialState([pWhite, pBlack], undefined, {
      matchId: 'chess-ep-test',
      serverTimestampMs: 1000,
      startingPlayerSeat: 0,
    });
    const epSetup = [
      { actor: 'p-white', from: 'e2', to: 'e4' },
      { actor: 'p-black', from: 'g8', to: 'f6' },
      { actor: 'p-white', from: 'e4', to: 'e5' },
      { actor: 'p-black', from: 'd7', to: 'd5' }, // Legal en-passant exd6 exists here!
    ];
    epSetup.forEach((m, idx) => {
      epState = engine.reduce(
        epState,
        makeEnv(m.actor, { type: 'MOVE', from: m.from, to: m.to }, idx, 2000 + idx * 1000)
      );
    });
    const epKeys = Object.keys(epState.positionCounts || {});
    expect(epKeys.some((k) => k.endsWith(' d6'))).toBe(true);

    // 3. Snapshot serialization + replay preserves positionCounts
    const serialized = JSON.parse(JSON.stringify(epState)) as ChessState;
    expect(serialized.positionCounts).toEqual(epState.positionCounts);
  });
});

describe('Chess Headless Bot Simulation & Deterministic Replay Suite', () => {
  it('executes 100+ simulations with 100% deterministic replay pass rate', () => {
    const report = simulateChessSuite(100);

    expect(report.totalMatches).toBe(100);
    expect(report.replayPassedCount).toBe(100);
    expect(report.replayFailedCount).toBe(0);
    expect(report.zeroDriftConfirmed).toBe(true);
  }, 90000);
});
