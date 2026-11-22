import { ChessEngine, type ChessState, type ChessAction } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface ChessSimulationResult {
  readonly matchId: string;
  readonly movesCount: number;
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly replayPassed: boolean;
  readonly envelopes: readonly ActionEnvelope<ChessAction>[];
  readonly finalState: ChessState;
}

export interface ChessSimulationSuiteReport {
  readonly totalMatches: number;
  readonly durationSeconds: number;
  readonly replayPassedCount: number;
  readonly replayFailedCount: number;
  readonly zeroDriftConfirmed: boolean;
  readonly whiteWins: number;
  readonly blackWins: number;
  readonly draws: number;
  readonly averageMoves: number;
}

export function simulateSingleChessMatch(matchSeed: number = 1): ChessSimulationResult {
  const engine = new ChessEngine();
  const matchId = `chess-sim-${matchSeed}`;

  const players: readonly [PlayerRef, PlayerRef] = [
    { id: 'bot-chess-white', displayName: 'Chess White Bot', seat: 0 },
    { id: 'bot-chess-black', displayName: 'Chess Black Bot', seat: 1 },
  ];

  let state = engine.createInitialState(players, undefined, {
    matchId,
    serverTimestampMs: 1000,
    startingPlayerSeat: 0,
  });

  const recordedEnvelopes: ActionEnvelope<ChessAction>[] = [];
  let moveCounter = 0;
  const maxMoves = 50; // Cap at 50 half-moves (25 full moves) for fast headless execution

  let rngState = matchSeed * 214013 + 2531011;
  function nextRandom(): number {
    rngState = (rngState * 214013 + 2531011) >>> 0;
    return rngState / 4294967296;
  }

  while (state.status === 'IN_PROGRESS' && moveCounter < maxMoves) {
    moveCounter++;
    const currentUserId = state.currentTurnPlayerId;
    const expectedVersion = state.stateVersion;
    // Each move takes 1000-3000ms
    const moveDuration = 1000 + Math.floor(nextRandom() * 2000);
    const serverTimestampMs = state.lastMoveTimestampMs + moveDuration;

    const legalActions = engine.getLegalActions(state, currentUserId);
    const moveActions = legalActions.filter((a) => a.type === 'MOVE');

    if (moveActions.length === 0) {
      break;
    }

    // Pick a legal move
    const action = moveActions[Math.floor(nextRandom() * moveActions.length)]!;

    const envelope: ActionEnvelope<ChessAction> = {
      actionId: `act-${matchId}-${moveCounter}`,
      actorType: 'PLAYER',
      actorUserId: currentUserId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy: [],
    };

    recordedEnvelopes.push(envelope);
    state = engine.reduce(state, envelope);
  }

  // --- DETERMINISTIC REPLAY VERIFICATION ---
  let replayState = engine.createInitialState(players, undefined, {
    matchId,
    serverTimestampMs: 1000,
    startingPlayerSeat: 0,
  });

  for (const env of recordedEnvelopes) {
    replayState = engine.reduce(replayState, env);
  }

  const replayPassed =
    replayState.stateVersion === state.stateVersion &&
    replayState.fen === state.fen &&
    replayState.status === state.status &&
    replayState.winnerPlayerId === state.winnerPlayerId &&
    replayState.clocks.w === state.clocks.w &&
    replayState.clocks.b === state.clocks.b;

  return {
    matchId,
    movesCount: moveCounter,
    winnerPlayerId: state.winnerPlayerId,
    isDraw: state.isDraw,
    replayPassed,
    envelopes: recordedEnvelopes,
    finalState: state,
  };
}

export function simulateChessSuite(matchCount: number = 100): ChessSimulationSuiteReport {
  const startTime = Date.now();
  let replayPassedCount = 0;
  let replayFailedCount = 0;
  let whiteWins = 0;
  let blackWins = 0;
  let draws = 0;
  let totalMoves = 0;

  for (let i = 1; i <= matchCount; i++) {
    const res = simulateSingleChessMatch(i * 19 + 7);
    totalMoves += res.movesCount;

    if (res.replayPassed) {
      replayPassedCount++;
    } else {
      replayFailedCount++;
    }

    if (res.finalState.winnerPlayerId === 'bot-chess-white') {
      whiteWins++;
    } else if (res.finalState.winnerPlayerId === 'bot-chess-black') {
      blackWins++;
    } else if (res.isDraw) {
      draws++;
    }
  }

  const durationSeconds = (Date.now() - startTime) / 1000;

  return {
    totalMatches: matchCount,
    durationSeconds,
    replayPassedCount,
    replayFailedCount,
    zeroDriftConfirmed: replayFailedCount === 0 && replayPassedCount === matchCount,
    whiteWins,
    blackWins,
    draws,
    averageMoves: parseFloat((totalMoves / matchCount).toFixed(2)),
  };
}
