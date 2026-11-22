import {
  RockPaperScissorsEngine,
  computeRPSCommitment,
  type RPSState,
  type RPSAction,
  type RPSChoice,
} from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface RPSSimulationResult {
  readonly matchId: string;
  readonly movesCount: number;
  readonly winnerPlayerId: string | null;
  readonly roundsPlayed: number;
  readonly replayPassed: boolean;
  readonly envelopes: readonly ActionEnvelope<RPSAction>[];
  readonly finalState: RPSState;
}

export interface RPSSimulationSuiteReport {
  readonly totalMatches: number;
  readonly durationSeconds: number;
  readonly replayPassedCount: number;
  readonly replayFailedCount: number;
  readonly zeroDriftConfirmed: boolean;
  readonly p1Wins: number;
  readonly p2Wins: number;
  readonly averageRounds: number;
}

export function simulateSingleRPSMatch(matchSeed: number = 1): RPSSimulationResult {
  const engine = new RockPaperScissorsEngine();
  const matchId = `rps-sim-${matchSeed}`;

  const players: readonly [PlayerRef, PlayerRef] = [
    { id: 'bot-rps-p1', displayName: 'RPS Bot 1', seat: 0 },
    { id: 'bot-rps-p2', displayName: 'RPS Bot 2', seat: 1 },
  ];

  let state = engine.createInitialState(players, undefined, {
    matchId,
    serverTimestampMs: 1000,
    startingPlayerSeat: 0,
  });

  const recordedEnvelopes: ActionEnvelope<RPSAction>[] = [];
  let moveCounter = 0;
  const maxActions = 50;

  const choices: RPSChoice[] = ['ROCK', 'PAPER', 'SCISSORS'];

  let rngState = matchSeed * 134775813 + 1;
  function nextRandom(): number {
    rngState = (rngState * 134775813 + 1) >>> 0;
    return rngState / 4294967296;
  }

  // Pre-generate choices and nonces per round for both players
  const botSecrets: Record<string, { choice: RPSChoice; nonce: string; hash: string }> = {};

  while (state.status === 'IN_PROGRESS' && moveCounter < maxActions) {
    const serverTimestampMs = 1000 + moveCounter * 500;

    if (state.phase === 'COMMIT') {
      // Find players who haven't committed yet
      for (const p of state.players) {
        if (p.commitmentHash === null) {
          moveCounter++;
          const choice = choices[Math.floor(nextRandom() * 3)]!;
          const nonce = `nonce-${matchSeed}-${state.currentRound}-${p.playerId}-${moveCounter}`;
          const hash = computeRPSCommitment(choice, nonce);
          botSecrets[`${state.currentRound}-${p.playerId}`] = { choice, nonce, hash };

          const action: RPSAction = { type: 'COMMIT_CHOICE', commitmentHash: hash };
          const envelope: ActionEnvelope<RPSAction> = {
            actionId: `rps-act-${matchId}-${moveCounter}`,
            actorType: 'PLAYER',
            actorUserId: p.playerId,
            clientAction: action,
            serverTimestampMs,
            expectedVersion: state.stateVersion,
            entropy: [],
          };

          recordedEnvelopes.push(envelope);
          state = engine.reduce(state, envelope);
          break; // Process one action envelope per cycle
        }
      }
    } else if (state.phase === 'REVEAL') {
      // Find players who haven't revealed yet
      for (const p of state.players) {
        if (p.revealedChoice === null) {
          moveCounter++;
          const secret = botSecrets[`${state.currentRound}-${p.playerId}`]!;
          const action: RPSAction = {
            type: 'REVEAL_CHOICE',
            choice: secret.choice,
            nonce: secret.nonce,
          };

          const envelope: ActionEnvelope<RPSAction> = {
            actionId: `rps-act-${matchId}-${moveCounter}`,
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
    replayState.phase === state.phase &&
    replayState.players[0]?.score === state.players[0]?.score &&
    replayState.players[1]?.score === state.players[1]?.score &&
    JSON.stringify(replayState.roundHistory) === JSON.stringify(state.roundHistory);

  return {
    matchId,
    movesCount: moveCounter,
    winnerPlayerId: state.winnerPlayerId,
    roundsPlayed: state.roundHistory.length,
    replayPassed,
    envelopes: recordedEnvelopes,
    finalState: state,
  };
}

export function simulateRPSSuite(matchCount: number = 100): RPSSimulationSuiteReport {
  const startTime = Date.now();
  let replayPassedCount = 0;
  let replayFailedCount = 0;
  let p1Wins = 0;
  let p2Wins = 0;
  let totalRounds = 0;

  for (let i = 1; i <= matchCount; i++) {
    const res = simulateSingleRPSMatch(i * 43 + 23);
    totalRounds += res.roundsPlayed;

    if (res.replayPassed) {
      replayPassedCount++;
    } else {
      replayFailedCount++;
    }

    if (res.winnerPlayerId === 'bot-rps-p1') {
      p1Wins++;
    } else if (res.winnerPlayerId === 'bot-rps-p2') {
      p2Wins++;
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
    averageRounds: parseFloat((totalRounds / matchCount).toFixed(2)),
  };
}
