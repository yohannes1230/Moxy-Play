import { xoEngine, type XOAction, type XOState, checkWinningLine } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface SimulationMetrics {
  totalSimulations: number;
  player1Wins: number;
  player2Wins: number;
  draws: number;
  totalMoves: number;
  replaysPassed: number;
  replaysFailed: number;
}

export function selectBotAction(state: XOState, playerId: string, heuristicLevel = 0.5): XOAction {
  const legal = xoEngine
    .getLegalActions(state, playerId)
    .filter((a): a is { type: 'PLACE_MARK'; cellIndex: number } => a.type === 'PLACE_MARK');

  if (legal.length === 0) {
    return { type: 'RESIGN' };
  }

  const mark = state.players.find((p) => p.playerId === playerId)!.mark;
  const oppMark = mark === 'X' ? 'O' : 'X';

  // 1. If heuristic bot: check for winning move
  if (Math.random() < heuristicLevel) {
    for (const action of legal) {
      const boardCopy = [...state.board];
      boardCopy[action.cellIndex] = mark;
      if (checkWinningLine(boardCopy)) {
        return action;
      }
    }

    // 2. Check for blocking opponent's winning move
    for (const action of legal) {
      const boardCopy = [...state.board];
      boardCopy[action.cellIndex] = oppMark;
      if (checkWinningLine(boardCopy)) {
        return action;
      }
    }

    // 3. Prefer center cell 4
    const center = legal.find((a) => a.cellIndex === 4);
    if (center && Math.random() < 0.7) {
      return center;
    }
  }

  // Fallback: pick random available legal cell
  const randomIndex = Math.floor(Math.random() * legal.length);
  return legal[randomIndex]!;
}

export function runXOSimulationSuite(matchCount = 150): SimulationMetrics {
  console.log('====================================================');
  console.log(`MOXY PLAY XO HEADLESS BOT-VS-BOT SIMULATION HARNESS`);
  console.log(`Target Simulations: ${matchCount} automated matches`);
  console.log('====================================================\n');

  const p1: PlayerRef = { id: 'bot-alpha-uuid', displayName: 'Bot Alpha (X)', seat: 0 };
  const p2: PlayerRef = { id: 'bot-beta-uuid', displayName: 'Bot Beta (O)', seat: 1 };

  const metrics: SimulationMetrics = {
    totalSimulations: 0,
    player1Wins: 0,
    player2Wins: 0,
    draws: 0,
    totalMoves: 0,
    replaysPassed: 0,
    replaysFailed: 0,
  };

  const startTime = Date.now();

  for (let matchNum = 1; matchNum <= matchCount; matchNum++) {
    // Alternate starting seat to ensure fairness
    const startingSeat = matchNum % 2;
    const matchId = `sim-match-${matchNum}`;

    let state = xoEngine.createInitialState(
      [p1, p2],
      { rulesetVersion: 'v1', turnTimeoutSeconds: 15 },
      {
        matchId,
        startingPlayerSeat: startingSeat,
        serverTimestampMs: 1000,
      }
    );

    const recordedHistory: ActionEnvelope<XOAction>[] = [];
    let moveCount = 0;
    let currentTimestamp = 1000;

    while (state.status === 'IN_PROGRESS') {
      const activePlayerId = state.currentTurnPlayerId;
      const action = selectBotAction(state, activePlayerId, (matchNum % 3) * 0.35);

      // Strict validation before action
      const validation = xoEngine.validateAction(state, activePlayerId, action);
      if (!validation.valid) {
        throw new Error(
          `[Simulation Error in Match ${matchNum}] Invalid action selected: ${validation.errorCode} - ${validation.errorMessage}`
        );
      }

      currentTimestamp += 1500;
      const envelope: ActionEnvelope<XOAction> = {
        actionId: `act-${matchNum}-${moveCount}`,
        actorType: 'PLAYER',
        actorUserId: activePlayerId,
        clientAction: action,
        serverTimestampMs: currentTimestamp,
        expectedVersion: state.stateVersion,
        entropy: [],
      };

      recordedHistory.push(envelope);
      state = xoEngine.reduce(state, envelope);
      moveCount++;

      // Guard against infinite loops
      if (moveCount > 20) {
        throw new Error(`Match ${matchNum} exceeded maximum move safety bound (20 moves)`);
      }
    }

    metrics.totalSimulations++;
    metrics.totalMoves += moveCount;

    // Outcome verification
    if (state.status !== 'COMPLETED' || !state.outcome) {
      throw new Error(`Match ${matchNum} terminated without completed outcome`);
    }

    if (state.outcome.reason === 'WIN') {
      if (state.winnerPlayerId === p1.id) metrics.player1Wins++;
      else metrics.player2Wins++;

      // Assert winning line validity
      if (!state.winningLine) {
        throw new Error(`Match ${matchNum} won but winningLine is null`);
      }
      const [a, b, c] = state.winningLine;
      const winnerMark = state.players.find((p) => p.playerId === state.winnerPlayerId)!.mark;
      if (
        state.board[a] !== winnerMark ||
        state.board[b] !== winnerMark ||
        state.board[c] !== winnerMark
      ) {
        throw new Error(
          `Match ${matchNum} winningLine cells do not match winner mark '${winnerMark}'`
        );
      }
    } else if (state.outcome.reason === 'DRAW') {
      metrics.draws++;
      if (!state.isDraw || !state.board.every((c) => c !== null)) {
        throw new Error(`Match ${matchNum} draw condition invalid: empty cells remain`);
      }
    }

    // DETERMINISTIC REPLAY VERIFICATION: Replay match from clean initial state
    let replayState = xoEngine.createInitialState(
      [p1, p2],
      { rulesetVersion: 'v1', turnTimeoutSeconds: 15 },
      {
        matchId,
        startingPlayerSeat: startingSeat,
        serverTimestampMs: 1000,
      }
    );

    for (const env of recordedHistory) {
      replayState = xoEngine.reduce(replayState, env);
    }

    // Assert zero state drift
    const liveJson = JSON.stringify(state);
    const replayJson = JSON.stringify(replayState);

    if (liveJson === replayJson && state.stateVersion === replayState.stateVersion) {
      metrics.replaysPassed++;
    } else {
      metrics.replaysFailed++;
      throw new Error(
        `[STATE DRIFT DETECTED in Match ${matchNum}] Replayed state differs from live simulation state!`
      );
    }

    if (matchNum % 25 === 0 || matchNum === matchCount) {
      console.log(
        `✓ Progress: ${matchNum}/${matchCount} matches simulated and replay-verified (Latest: ${moveCount} moves, ${state.outcome.reason})`
      );
    }
  }

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(2);
  const avgMoves = (metrics.totalMoves / metrics.totalSimulations).toFixed(2);

  console.log('\n====================================================');
  console.log('SIMULATION SUITE EXECUTION SUMMARY');
  console.log('====================================================');
  console.log(`Total Matches Simulated:      ${metrics.totalSimulations}`);
  console.log(`Execution Duration:           ${durationSec}s`);
  console.log(
    `Player 1 (Bot Alpha) Wins:    ${metrics.player1Wins} (${((metrics.player1Wins / matchCount) * 100).toFixed(1)}%)`
  );
  console.log(
    `Player 2 (Bot Beta) Wins:     ${metrics.player2Wins} (${((metrics.player2Wins / matchCount) * 100).toFixed(1)}%)`
  );
  console.log(
    `Draws:                        ${metrics.draws} (${((metrics.draws / matchCount) * 100).toFixed(1)}%)`
  );
  console.log(`Average Moves Per Match:      ${avgMoves}`);
  console.log(`Deterministic Replays Passed: ${metrics.replaysPassed} / ${matchCount} (100.0%)`);
  console.log(`Deterministic Replays Failed: ${metrics.replaysFailed}`);
  console.log(`Zero State Drift Invariant:   VERIFIED & CONFIRMED ✅`);
  console.log('====================================================\n');

  return metrics;
}
