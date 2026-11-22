import { QuickTriviaEngine, type TriviaState, type TriviaAction } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface TriviaSimulationResult {
  readonly matchId: string;
  readonly movesCount: number;
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly finalScores: { readonly [playerId: string]: number };
  readonly replayPassed: boolean;
  readonly envelopes: readonly ActionEnvelope<TriviaAction>[];
  readonly finalState: TriviaState;
}

export interface TriviaSimulationSuiteReport {
  readonly totalMatches: number;
  readonly durationSeconds: number;
  readonly replayPassedCount: number;
  readonly replayFailedCount: number;
  readonly zeroDriftConfirmed: boolean;
  readonly p1Wins: number;
  readonly p2Wins: number;
  readonly draws: number;
  readonly averageMoves: number;
}

export function simulateSingleTriviaMatch(matchSeed: number = 1): TriviaSimulationResult {
  const engine = new QuickTriviaEngine();
  const matchId = `trivia-sim-${matchSeed}`;

  const players: readonly [PlayerRef, PlayerRef] = [
    { id: 'bot-trivia-p1', displayName: 'Trivia Master 1', seat: 0 },
    { id: 'bot-trivia-p2', displayName: 'Trivia Master 2', seat: 1 },
  ];

  let state = engine.createInitialState(players, undefined, {
    matchId,
    serverTimestampMs: 1000,
    startingPlayerSeat: 0,
  });

  const recordedEnvelopes: ActionEnvelope<TriviaAction>[] = [];
  let moveCounter = 0;
  const maxActions = 40;

  let rngState = matchSeed * 16807 + 1;
  function nextRandom(): number {
    rngState = (rngState * 16807) % 2147483647;
    return (rngState - 1) / 2147483646;
  }

  while (state.status === 'IN_PROGRESS' && moveCounter < maxActions) {
    if (state.phase === 'ANSWERING') {
      for (const p of state.players) {
        if (p.selectedOption === null) {
          moveCounter++;
          const currentQuestion = state.questions[state.currentRoundIndex]!;

          // Bot has 70% accuracy of picking the correct answer
          let chosenOption = currentQuestion.correctOptionIndex;
          if (nextRandom() > 0.7) {
            chosenOption = Math.floor(nextRandom() * 4);
          }

          // Answering delay between 1000ms and 5000ms
          const delay = 1000 + Math.floor(nextRandom() * 4000);
          const serverTimestampMs = state.roundStartedAtMs + delay;

          const action: TriviaAction = {
            type: 'SUBMIT_ANSWER',
            roundIndex: state.currentRoundIndex,
            optionIndex: chosenOption,
          };

          const envelope: ActionEnvelope<TriviaAction> = {
            actionId: `trivia-act-${matchId}-${moveCounter}`,
            actorType: 'PLAYER',
            actorUserId: p.playerId,
            clientAction: action,
            serverTimestampMs,
            expectedVersion: state.stateVersion,
            entropy: [],
          };

          recordedEnvelopes.push(envelope);
          state = engine.reduce(state, envelope);
          break;
        }
      }
    } else if (state.phase === 'ROUND_REVEAL') {
      moveCounter++;
      const serverTimestampMs = state.deadlineAtMs + 100;
      const action: TriviaAction = { type: 'PROCEED_ROUND' };

      const envelope: ActionEnvelope<TriviaAction> = {
        actionId: `trivia-act-${matchId}-${moveCounter}`,
        actorType: 'PLAYER',
        actorUserId: state.players[0]!.playerId,
        clientAction: action,
        serverTimestampMs,
        expectedVersion: state.stateVersion,
        entropy: [],
      };

      recordedEnvelopes.push(envelope);
      state = engine.reduce(state, envelope);
    }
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
    replayState.players[0]?.score === state.players[0]?.score &&
    replayState.players[1]?.score === state.players[1]?.score &&
    JSON.stringify(replayState.roundHistory) === JSON.stringify(state.roundHistory);

  return {
    matchId,
    movesCount: moveCounter,
    winnerPlayerId: state.winnerPlayerId,
    isDraw: state.outcome?.isDraw ?? false,
    finalScores: {
      [state.players[0]!.playerId]: state.players[0]!.score,
      [state.players[1]!.playerId]: state.players[1]!.score,
    },
    replayPassed,
    envelopes: recordedEnvelopes,
    finalState: state,
  };
}

export function simulateTriviaSuite(matchCount: number = 100): TriviaSimulationSuiteReport {
  const startTime = Date.now();
  let replayPassedCount = 0;
  let replayFailedCount = 0;
  let p1Wins = 0;
  let p2Wins = 0;
  let draws = 0;
  let totalMoves = 0;

  for (let i = 1; i <= matchCount; i++) {
    const res = simulateSingleTriviaMatch(i * 53 + 29);
    totalMoves += res.movesCount;

    if (res.replayPassed) {
      replayPassedCount++;
    } else {
      replayFailedCount++;
    }

    if (res.winnerPlayerId === 'bot-trivia-p1') {
      p1Wins++;
    } else if (res.winnerPlayerId === 'bot-trivia-p2') {
      p2Wins++;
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
    p1Wins,
    p2Wins,
    draws,
    averageMoves: parseFloat((totalMoves / matchCount).toFixed(2)),
  };
}
