import { ConnectFourEngine, type C4State, type C4Action } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface C4SimulationResult {
  readonly matchId: string;
  readonly movesCount: number;
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly replayPassed: boolean;
  readonly envelopes: readonly ActionEnvelope<C4Action>[];
  readonly finalState: C4State;
}

export interface C4SimulationSuiteReport {
  readonly totalMatches: number;
  readonly durationSeconds: number;
  readonly replayPassedCount: number;
  readonly replayFailedCount: number;
  readonly zeroDriftConfirmed: boolean;
  readonly player1Wins: number;
  readonly player2Wins: number;
  readonly draws: number;
  readonly averageMoves: number;
}

export function simulateSingleC4Match(matchSeed: number = 1): C4SimulationResult {
  const engine = new ConnectFourEngine();
  const matchId = `c4-sim-${matchSeed}`;

  const players: readonly [PlayerRef, PlayerRef] = [
    { id: 'bot-c4-p1', displayName: 'C4 Alpha Bot', seat: 0 },
    { id: 'bot-c4-p2', displayName: 'C4 Beta Bot', seat: 1 },
  ];

  let state = engine.createInitialState(players, undefined, {
    matchId,
    serverTimestampMs: 1000,
    startingPlayerSeat: 0,
  });

  const recordedEnvelopes: ActionEnvelope<C4Action>[] = [];
  let moveCounter = 0;
  const maxMoves = 42; // Maximum possible turns on 7x6 board

  let rngState = matchSeed * 1103515245 + 12345;
  function nextRandom(): number {
    rngState = (rngState * 1103515245 + 12345) >>> 0;
    return rngState / 4294967296;
  }

  while (state.status === 'IN_PROGRESS' && moveCounter < maxMoves) {
    moveCounter++;
    const currentUserId = state.currentTurnPlayerId;
    const expectedVersion = state.stateVersion;
    const serverTimestampMs = 1000 + moveCounter * 500;

    const legalActions = engine.getLegalActions(state, currentUserId);
    const dropActions = legalActions.filter((a) => a.type === 'DROP_DISC');

    if (dropActions.length === 0) {
      break;
    }

    // Heuristic: Smart bot checks for winning move first; otherwise random legal column
    let selectedAction: C4Action | null = null;
    for (const act of dropActions) {
      const testEnvelope: ActionEnvelope<C4Action> = {
        actionId: 'test-win',
        actorType: 'PLAYER',
        actorUserId: currentUserId,
        clientAction: act,
        serverTimestampMs,
        expectedVersion,
        entropy: [],
      };
      const candidateState = engine.reduce(state, testEnvelope);
      if (
        candidateState.status === 'COMPLETED' &&
        candidateState.winnerPlayerId === currentUserId
      ) {
        selectedAction = act;
        break;
      }
    }

    if (!selectedAction) {
      selectedAction = dropActions[Math.floor(nextRandom() * dropActions.length)]!;
    }

    const envelope: ActionEnvelope<C4Action> = {
      actionId: `c4-act-${matchId}-${moveCounter}`,
      actorType: 'PLAYER',
      actorUserId: currentUserId,
      clientAction: selectedAction,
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
    replayState.status === state.status &&
    replayState.winnerPlayerId === state.winnerPlayerId &&
    replayState.isDraw === state.isDraw &&
    JSON.stringify(replayState.board) === JSON.stringify(state.board);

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

export function simulateC4Suite(matchCount: number = 100): C4SimulationSuiteReport {
  const startTime = Date.now();
  let replayPassedCount = 0;
  let replayFailedCount = 0;
  let player1Wins = 0;
  let player2Wins = 0;
  let draws = 0;
  let totalMoves = 0;

  for (let i = 1; i <= matchCount; i++) {
    const res = simulateSingleC4Match(i * 31 + 17);
    totalMoves += res.movesCount;

    if (res.replayPassed) {
      replayPassedCount++;
    } else {
      replayFailedCount++;
    }

    if (res.winnerPlayerId === 'bot-c4-p1') {
      player1Wins++;
    } else if (res.winnerPlayerId === 'bot-c4-p2') {
      player2Wins++;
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
    player1Wins,
    player2Wins,
    draws,
    averageMoves: parseFloat((totalMoves / matchCount).toFixed(2)),
  };
}
