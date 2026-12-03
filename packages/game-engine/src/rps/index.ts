import { createHash } from 'node:crypto';
import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';

export type RPSChoice = 'ROCK' | 'PAPER' | 'SCISSORS';

export type RPSPhase = 'COMMIT' | 'REVEAL' | 'RESOLVED';

export interface RPSRoundResult {
  readonly roundNumber: number;
  readonly choices: { readonly [playerId: string]: RPSChoice | null };
  readonly winnerPlayerId: string | null; // null if tie
  readonly isTie: boolean;
}

export interface RPSPlayerState {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly score: number;
  readonly commitmentHash: string | null;
  readonly revealedChoice: RPSChoice | null;
}

export interface RPSState {
  readonly matchId: string;
  readonly rulesetVersion: string;
  readonly players: readonly [RPSPlayerState, RPSPlayerState];
  readonly phase: RPSPhase;
  readonly currentRound: number;
  readonly roundsToWin: number; // default 2 (Best of 3)
  readonly roundHistory: readonly RPSRoundResult[];
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly turnTimeoutSeconds: number;
  readonly deadlineAtMs: number;
}

export type RPSAction =
  | { readonly type: 'COMMIT_CHOICE'; readonly commitmentHash: string }
  | { readonly type: 'REVEAL_CHOICE'; readonly choice: RPSChoice; readonly nonce: string }
  | { readonly type: 'RESIGN' };

export interface RPSPublicPlayerState {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly score: number;
  readonly hasCommitted: boolean;
  // Revealed choice only exposed during or after REVEAL phase
  readonly revealedChoice: RPSChoice | null;
}

export interface RPSPublicState {
  readonly matchId: string;
  readonly phase: RPSPhase;
  readonly currentRound: number;
  readonly roundsToWin: number;
  readonly players: readonly RPSPublicPlayerState[];
  readonly roundHistory: readonly RPSRoundResult[];
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalActions: readonly RPSAction[];
}

export function computeRPSCommitment(choice: RPSChoice, nonce: string): string {
  return createHash('sha256').update(`${choice}:${nonce}`).digest('hex');
}

export function determineRPSWinner(choice1: RPSChoice, choice2: RPSChoice): 1 | 2 | 0 {
  if (choice1 === choice2) return 0; // Tie
  if (
    (choice1 === 'ROCK' && choice2 === 'SCISSORS') ||
    (choice1 === 'SCISSORS' && choice2 === 'PAPER') ||
    (choice1 === 'PAPER' && choice2 === 'ROCK')
  ) {
    return 1; // Player 1 wins
  }
  return 2; // Player 2 wins
}

export class RockPaperScissorsEngine implements GameDefinition<
  RPSState,
  RPSAction,
  RPSPublicState
> {
  public readonly id = 'rock-paper-scissors';
  public readonly rulesetVersion = 'standard-commit-reveal-v1';
  public readonly minPlayers = 2;
  public readonly maxPlayers = 2;

  public createInitialState(
    players: readonly PlayerRef[],
    setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): RPSState {
    if (players.length !== 2) {
      throw new Error(`RPS requires exactly 2 players, received ${players.length}`);
    }

    const p0 = players[0]!;
    const p1 = players[1]!;

    const player0: RPSPlayerState = {
      playerId: p0.id,
      displayName: p0.displayName,
      seat: 0,
      score: 0,
      commitmentHash: null,
      revealedChoice: null,
    };
    const player1: RPSPlayerState = {
      playerId: p1.id,
      displayName: p1.displayName,
      seat: 1,
      score: 0,
      commitmentHash: null,
      revealedChoice: null,
    };

    const roundsToWin = 2; // Best of 3 by default
    const turnTimeoutSeconds = setup?.turnTimeoutSeconds || 15;
    const serverTimestampMs = options?.serverTimestampMs || 0;

    return {
      matchId: options?.matchId || 'rps-match-initial',
      rulesetVersion: this.rulesetVersion,
      players: [player0, player1],
      phase: 'COMMIT',
      currentRound: 1,
      roundsToWin,
      roundHistory: [],
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winnerPlayerId: null,
      outcome: null,
      turnTimeoutSeconds,
      deadlineAtMs: serverTimestampMs + turnTimeoutSeconds * 1000,
    };
  }

  public validateAction(
    state: RPSState,
    actorUserId: string,
    action: RPSAction | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return { valid: false, errorCode: 'GAME_OVER', errorMessage: 'Match is already completed' };
    }

    if (action.type === 'TIMEOUT_EXPIRED') {
      return { valid: true };
    }

    const player = state.players.find((p) => p.playerId === actorUserId);
    if (!player) {
      return {
        valid: false,
        errorCode: 'NOT_A_PLAYER',
        errorMessage: 'Actor is not in this match',
      };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'COMMIT_CHOICE') {
      if (state.phase !== 'COMMIT') {
        return {
          valid: false,
          errorCode: 'INVALID_PHASE',
          errorMessage: `Cannot commit during ${state.phase} phase`,
        };
      }

      if (player.commitmentHash !== null) {
        return {
          valid: false,
          errorCode: 'ALREADY_COMMITTED',
          errorMessage: 'You have already submitted your commitment for this round',
        };
      }

      if (
        typeof action.commitmentHash !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(action.commitmentHash)
      ) {
        return {
          valid: false,
          errorCode: 'INVALID_COMMITMENT',
          errorMessage: 'Commitment must be a 64-character SHA-256 hex string',
        };
      }

      return { valid: true };
    }

    if (action.type === 'REVEAL_CHOICE') {
      if (state.phase !== 'REVEAL') {
        return {
          valid: false,
          errorCode: 'INVALID_PHASE',
          errorMessage: `Cannot reveal during ${state.phase} phase`,
        };
      }

      if (player.revealedChoice !== null) {
        return {
          valid: false,
          errorCode: 'ALREADY_REVEALED',
          errorMessage: 'You have already revealed your choice for this round',
        };
      }

      if (!player.commitmentHash) {
        return {
          valid: false,
          errorCode: 'NO_COMMITMENT_FOUND',
          errorMessage: 'Cannot reveal without prior commitment',
        };
      }

      const expectedHash = computeRPSCommitment(action.choice, action.nonce);
      if (expectedHash.toLowerCase() !== player.commitmentHash.toLowerCase()) {
        return {
          valid: false,
          errorCode: 'COMMITMENT_MISMATCH',
          errorMessage: 'Revealed choice and nonce do not match submitted commitment hash',
        };
      }

      return { valid: true };
    }

    return { valid: false, errorCode: 'UNKNOWN_ACTION' };
  }

  public reduce(state: RPSState, envelope: ActionEnvelope<RPSAction>): RPSState {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;
    const now = envelope.serverTimestampMs;
    const deadlineAtMs = now + state.turnTimeoutSeconds * 1000;

    // 1. Timeout Expiration
    if (action.type === 'TIMEOUT_EXPIRED') {
      // Determine which player failed to commit or reveal
      let forfeitedPlayer = state.players[0]!;
      if (state.phase === 'COMMIT') {
        const uncommitted = state.players.find((p) => p.commitmentHash === null);
        if (uncommitted) forfeitedPlayer = uncommitted;
      } else if (state.phase === 'REVEAL') {
        const unrevealed = state.players.find((p) => p.revealedChoice === null);
        if (unrevealed) forfeitedPlayer = unrevealed;
      }

      const winner = state.players.find((p) => p.playerId !== forfeitedPlayer.playerId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'TIMEOUT',
        completedAtMs: now,
      };

      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 2. Resignation
    if (action.type === 'RESIGN') {
      const winner = state.players.find((p) => p.playerId !== envelope.actorUserId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'RESIGN',
        completedAtMs: now,
      };

      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 3. Commit Phase Action
    if (action.type === 'COMMIT_CHOICE') {
      const updatedPlayers = state.players.map((p) =>
        p.playerId === envelope.actorUserId ? { ...p, commitmentHash: action.commitmentHash } : p
      ) as unknown as [RPSPlayerState, RPSPlayerState];

      // Check if both players have committed
      const bothCommitted = updatedPlayers.every((p) => p.commitmentHash !== null);

      return {
        ...state,
        players: updatedPlayers,
        phase: bothCommitted ? 'REVEAL' : 'COMMIT',
        stateVersion: nextVersion,
        deadlineAtMs: bothCommitted ? deadlineAtMs : state.deadlineAtMs,
      };
    }

    // 4. Reveal Phase Action
    if (action.type === 'REVEAL_CHOICE') {
      const updatedPlayers = state.players.map((p) =>
        p.playerId === envelope.actorUserId ? { ...p, revealedChoice: action.choice } : p
      ) as unknown as [RPSPlayerState, RPSPlayerState];

      // Check if both players have revealed
      const bothRevealed = updatedPlayers.every((p) => p.revealedChoice !== null);

      if (!bothRevealed) {
        return {
          ...state,
          players: updatedPlayers,
          stateVersion: nextVersion,
        };
      }

      // Both revealed: resolve round outcome
      const p1 = updatedPlayers[0]!;
      const p2 = updatedPlayers[1]!;
      const resultWinner = determineRPSWinner(p1.revealedChoice!, p2.revealedChoice!);

      let p1Score = p1.score;
      let p2Score = p2.score;
      let roundWinnerId: string | null = null;
      let isTie = false;

      if (resultWinner === 1) {
        p1Score++;
        roundWinnerId = p1.playerId;
      } else if (resultWinner === 2) {
        p2Score++;
        roundWinnerId = p2.playerId;
      } else {
        isTie = true;
      }

      const roundRecord: RPSRoundResult = {
        roundNumber: state.currentRound,
        choices: {
          [p1.playerId]: p1.revealedChoice,
          [p2.playerId]: p2.revealedChoice,
        },
        winnerPlayerId: roundWinnerId,
        isTie,
      };

      const nextHistory = [...state.roundHistory, roundRecord];

      // Check match win condition
      if (p1Score >= state.roundsToWin || p2Score >= state.roundsToWin) {
        const matchWinnerId = p1Score >= state.roundsToWin ? p1.playerId : p2.playerId;
        const outcome: GameOutcome = {
          winnerPlayerId: matchWinnerId,
          isDraw: false,
          reason: 'WIN',
          completedAtMs: now,
        };

        const finalPlayers: [RPSPlayerState, RPSPlayerState] = [
          { ...p1, score: p1Score },
          { ...p2, score: p2Score },
        ];

        return {
          ...state,
          players: finalPlayers,
          phase: 'RESOLVED',
          roundHistory: nextHistory,
          status: 'COMPLETED',
          winnerPlayerId: matchWinnerId,
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      // Advance to next round: reset commitments and revealed choices
      const nextRoundPlayers: [RPSPlayerState, RPSPlayerState] = [
        { ...p1, score: p1Score, commitmentHash: null, revealedChoice: null },
        { ...p2, score: p2Score, commitmentHash: null, revealedChoice: null },
      ];

      return {
        ...state,
        players: nextRoundPlayers,
        phase: 'COMMIT',
        currentRound: state.currentRound + 1,
        roundHistory: nextHistory,
        stateVersion: nextVersion,
        deadlineAtMs,
      };
    }

    return state;
  }

  public maskStateForPlayer(state: RPSState, playerId: string): RPSPublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: RPSState, viewerUserId: string): RPSPublicState {
    const publicPlayers: RPSPublicPlayerState[] = state.players.map((p) => ({
      playerId: p.playerId,
      displayName: p.displayName,
      seat: p.seat,
      score: p.score,
      hasCommitted: p.commitmentHash !== null,
      // Strictly hide secret choice unless it has been revealed in REVEAL/RESOLVED phase
      revealedChoice: state.phase === 'COMMIT' ? null : p.revealedChoice,
    }));

    return {
      matchId: state.matchId,
      phase: state.phase,
      currentRound: state.currentRound,
      roundsToWin: state.roundsToWin,
      players: publicPlayers,
      roundHistory: state.roundHistory,
      stateVersion: state.stateVersion,
      status: state.status,
      winnerPlayerId: state.winnerPlayerId,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalActions: this.getLegalActions(state, viewerUserId),
    };
  }

  public getLegalActions(state: RPSState, playerId: string): readonly RPSAction[] {
    if (state.status !== 'IN_PROGRESS') return [];

    const player = state.players.find((p) => p.playerId === playerId);
    if (!player) return [];

    if (state.phase === 'COMMIT' && player.commitmentHash === null) {
      // In COMMIT phase, player can submit any valid commitment
      return [{ type: 'COMMIT_CHOICE', commitmentHash: '' }, { type: 'RESIGN' }];
    }

    if (state.phase === 'REVEAL' && player.revealedChoice === null) {
      // In REVEAL phase, player can reveal their choice
      return [
        { type: 'REVEAL_CHOICE', choice: 'ROCK', nonce: '' },
        { type: 'REVEAL_CHOICE', choice: 'PAPER', nonce: '' },
        { type: 'REVEAL_CHOICE', choice: 'SCISSORS', nonce: '' },
        { type: 'RESIGN' },
      ];
    }

    return [{ type: 'RESIGN' }];
  }

  public getOutcome(state: RPSState): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: RPSState): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') return null;
    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('rps', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      policy: 'FORFEIT',
    };
  }
}

export const rockPaperScissorsEngine = new RockPaperScissorsEngine();
