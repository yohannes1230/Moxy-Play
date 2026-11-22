import { LudoEngine, type LudoState, type LudoAction, type LudoRuleset } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

export interface LudoSimulationResult {
  readonly matchId: string;
  readonly ruleset: LudoRuleset;
  readonly movesCount: number;
  readonly winnerPlayerId: string | null;
  readonly replayPassed: boolean;
  readonly envelopes: readonly ActionEnvelope<LudoAction>[];
  readonly finalState: LudoState;
}

export interface LudoSimulationSuiteReport {
  readonly ruleset: LudoRuleset;
  readonly totalMatches: number;
  readonly durationSeconds: number;
  readonly replayPassedCount: number;
  readonly replayFailedCount: number;
  readonly zeroDriftConfirmed: boolean;
  readonly winsByPlayer: Record<string, number>;
  readonly averageMoves: number;
}

export function simulateSingleLudoMatch(
  ruleset: LudoRuleset = 'standard-et-v1',
  matchSeed: number = 1
): LudoSimulationResult {
  const engine = new LudoEngine(ruleset);
  const matchId = `ludo-sim-${ruleset}-${matchSeed}`;

  const numPlayers = ruleset === 'quick-2p-v1' ? 2 : 4;
  const players: PlayerRef[] = Array.from({ length: numPlayers }, (_, i) => ({
    id: `bot-${ruleset}-p${i + 1}`,
    displayName: `LudoBot ${i + 1}`,
    seat: i,
  }));

  let state = engine.createInitialState(
    players,
    { rulesetVersion: ruleset, turnTimeoutSeconds: 20 },
    {
      matchId,
      serverTimestampMs: 1000,
      startingPlayerSeat: 0,
    }
  );

  const recordedEnvelopes: ActionEnvelope<LudoAction>[] = [];
  let moveCounter = 0;
  const maxMoves = 600; // Safeguard against infinite matches

  // PRNG for pseudo-random dice and moves in bot simulation
  let rngState = matchSeed * 1664525 + 1013904223;
  function nextRandom(): number {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  }

  while (state.status === 'IN_PROGRESS' && moveCounter < maxMoves) {
    moveCounter++;
    const currentUserId = state.currentTurnPlayerId;
    const expectedVersion = state.stateVersion;
    const serverTimestampMs = 1000 + moveCounter * 500;

    let action: LudoAction;
    const entropyList: { purpose: string; values: number[] }[] = [];

    if (!state.waitingForMove) {
      action = { type: 'ROLL_DICE' };
      // Authoritative server entropy for dice roll (1 to 6)
      const roll = Math.floor(nextRandom() * 6) + 1;
      entropyList.push({ purpose: 'DICE_ROLL', values: [roll] });
    } else {
      const legalActions = engine.getLegalActions(state, currentUserId);
      const moveActions = legalActions.filter((a) => a.type === 'MOVE_TOKEN');

      if (moveActions.length === 0) {
        // Fallback: should not happen if waitingForMove
        break;
      }

      // Pick a legal token move (heuristic: prefer moving token already on track over yard)
      const selected = moveActions[Math.floor(nextRandom() * moveActions.length)]!;
      action = selected;
    }

    const envelope: ActionEnvelope<LudoAction> = {
      actionId: `act-${matchId}-${moveCounter}`,
      actorType: 'PLAYER',
      actorUserId: currentUserId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy: entropyList,
    };

    recordedEnvelopes.push(envelope);
    state = engine.reduce(state, envelope);
  }

  // --- REPLAY VERIFICATION ---
  let replayState = engine.createInitialState(
    players,
    { rulesetVersion: ruleset, turnTimeoutSeconds: 20 },
    {
      matchId,
      serverTimestampMs: 1000,
      startingPlayerSeat: 0,
    }
  );

  for (const env of recordedEnvelopes) {
    replayState = engine.reduce(replayState, env);
  }

  const replayPassed =
    replayState.stateVersion === state.stateVersion &&
    replayState.status === state.status &&
    replayState.winnerPlayerId === state.winnerPlayerId &&
    replayState.currentTurnPlayerId === state.currentTurnPlayerId &&
    JSON.stringify(replayState.players) === JSON.stringify(state.players);

  return {
    matchId,
    ruleset,
    movesCount: moveCounter,
    winnerPlayerId: state.winnerPlayerId,
    replayPassed,
    envelopes: recordedEnvelopes,
    finalState: state,
  };
}

export function simulateLudoSuite(
  ruleset: LudoRuleset,
  matchCount: number = 100
): LudoSimulationSuiteReport {
  const startTime = Date.now();
  let replayPassedCount = 0;
  let replayFailedCount = 0;
  let totalMoves = 0;
  const winsByPlayer: Record<string, number> = {};

  for (let i = 1; i <= matchCount; i++) {
    const res = simulateSingleLudoMatch(ruleset, i * 37 + 11);
    totalMoves += res.movesCount;
    if (res.replayPassed) {
      replayPassedCount++;
    } else {
      replayFailedCount++;
    }

    if (res.winnerPlayerId) {
      winsByPlayer[res.winnerPlayerId] = (winsByPlayer[res.winnerPlayerId] || 0) + 1;
    }
  }

  const durationSeconds = (Date.now() - startTime) / 1000;

  return {
    ruleset,
    totalMatches: matchCount,
    durationSeconds,
    replayPassedCount,
    replayFailedCount,
    zeroDriftConfirmed: replayFailedCount === 0 && replayPassedCount === matchCount,
    winsByPlayer,
    averageMoves: parseFloat((totalMoves / matchCount).toFixed(2)),
  };
}
