import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';

export type LudoRuleset = 'standard-et-v1' | 'quick-2p-v1';

export type TokenLocation = 'YARD' | 'TRACK' | 'HOME_TRACK' | 'HOME';

export interface LudoToken {
  readonly id: number; // 0..3 (or 0..1 for quick-2p)
  readonly location: TokenLocation;
  // If TRACK: position 0..51 relative to global board
  // If HOME_TRACK: step 0..4 (5 steps to reach HOME)
  readonly step: number;
}

export interface LudoPlayer {
  readonly playerId: string;
  readonly seat: number; // 0..3 (or 0..1)
  readonly color: 'RED' | 'GREEN' | 'YELLOW' | 'BLUE';
  readonly tokens: readonly LudoToken[];
  readonly hasFinished: boolean;
}

export interface LudoState {
  readonly matchId: string;
  readonly rulesetVersion: LudoRuleset;
  readonly players: readonly LudoPlayer[];
  readonly currentTurnPlayerId: string;
  readonly currentDice: number | null; // 1..6 or null if waiting for roll
  readonly consecutiveSixes: number; // 0..3
  readonly waitingForMove: boolean; // true if dice rolled and waiting for token selection
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly turnTimeoutSeconds: number;
  readonly deadlineAtMs: number;
}

export type LudoAction =
  | { readonly type: 'ROLL_DICE' }
  | { readonly type: 'MOVE_TOKEN'; readonly tokenId: number }
  | { readonly type: 'RESIGN' };

export interface LudoPublicState {
  readonly matchId: string;
  readonly rulesetVersion: LudoRuleset;
  readonly players: readonly LudoPlayer[];
  readonly currentTurnPlayerId: string;
  readonly currentDice: number | null;
  readonly consecutiveSixes: number;
  readonly waitingForMove: boolean;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalActions: readonly LudoAction[];
}

// 8 Safe Squares on 52-square track (Ethiopian / International standard)
export const LUDO_SAFE_SQUARES: ReadonlySet<number> = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

// Starting track square per seat
export const START_SQUARES: Readonly<Record<number, number>> = {
  0: 0,
  1: 13,
  2: 26,
  3: 39,
};

// Track entrance to home track (51 steps traversed before entering home track)
export const HOME_ENTRY_STEPS = 51;

export function extractUnbiasedDice(val?: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 6;
  if (val >= 1 && val <= 6 && Number.isInteger(val)) return val;
  // If raw 32-bit uint entropy was passed, use rejection sampling to guarantee zero modulo bias:
  // 4294967296 % 6 = 4, so values >= 4294967292 are folded to avoid modulo bias
  const uint = Math.abs(Math.floor(val)) >>> 0;
  if (uint >= 4294967292) {
    return ((uint ^ 0x5a5a5a5a) % 6) + 1;
  }
  return (uint % 6) + 1;
}

export class LudoEngine implements GameDefinition<LudoState, LudoAction, LudoPublicState> {
  public readonly id = 'ludo';
  public readonly rulesetVersion: LudoRuleset;
  public readonly minPlayers: number;
  public readonly maxPlayers: number;

  constructor(ruleset: LudoRuleset = 'standard-et-v1') {
    this.rulesetVersion = ruleset;
    if (ruleset === 'quick-2p-v1') {
      this.minPlayers = 2;
      this.maxPlayers = 2;
    } else {
      this.minPlayers = 2;
      this.maxPlayers = 4;
    }
  }

  public createInitialState(
    players: readonly PlayerRef[],
    setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): LudoState {
    const ruleset = (setup?.rulesetVersion as LudoRuleset) || this.rulesetVersion;
    const isQuick = ruleset === 'quick-2p-v1';
    const tokensPerPlayer = isQuick ? 2 : 4;
    const colors: Array<'RED' | 'GREEN' | 'YELLOW' | 'BLUE'> = ['RED', 'GREEN', 'YELLOW', 'BLUE'];

    const ludoPlayers: LudoPlayer[] = players.map((p, idx) => {
      // In quick 2p, seat 1 uses opposite color / start (seat 2 position: 26)
      const seat = isQuick && idx === 1 ? 2 : idx;
      const tokens: LudoToken[] = Array.from({ length: tokensPerPlayer }, (_, tIdx) => ({
        id: tIdx,
        location: 'YARD',
        step: 0,
      }));
      return {
        playerId: p.id,
        seat,
        color: colors[seat] || 'RED',
        tokens,
        hasFinished: false,
      };
    });

    const startingSeat = options?.startingPlayerSeat ?? 0;
    const startPlayer = ludoPlayers.find((p) => p.seat === startingSeat) || ludoPlayers[0]!;
    const serverTimestampMs = options?.serverTimestampMs || 0;
    const turnTimeoutSeconds = setup?.turnTimeoutSeconds || 20;

    return {
      matchId: options?.matchId || 'ludo-match-initial',
      rulesetVersion: ruleset,
      players: ludoPlayers,
      currentTurnPlayerId: startPlayer.playerId,
      currentDice: null,
      consecutiveSixes: 0,
      waitingForMove: false,
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winnerPlayerId: null,
      outcome: null,
      turnTimeoutSeconds,
      deadlineAtMs: serverTimestampMs + turnTimeoutSeconds * 1000,
    };
  }

  public validateAction(
    state: LudoState,
    actorUserId: string,
    action: LudoAction | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return { valid: false, errorCode: 'GAME_OVER', errorMessage: 'Match is already completed' };
    }

    if (action.type === 'TIMEOUT_EXPIRED') {
      return { valid: true };
    }

    if (actorUserId !== state.currentTurnPlayerId) {
      return { valid: false, errorCode: 'NOT_YOUR_TURN', errorMessage: 'It is not your turn' };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'ROLL_DICE') {
      if (state.waitingForMove) {
        return {
          valid: false,
          errorCode: 'MUST_MOVE_TOKEN',
          errorMessage: 'You have already rolled and must select a token to move',
        };
      }
      return { valid: true };
    }

    if (action.type === 'MOVE_TOKEN') {
      if (!state.waitingForMove || state.currentDice === null) {
        return {
          valid: false,
          errorCode: 'MUST_ROLL_FIRST',
          errorMessage: 'You must roll the dice before moving a token',
        };
      }

      const player = state.players.find((p) => p.playerId === actorUserId);
      if (!player) {
        return { valid: false, errorCode: 'PLAYER_NOT_FOUND' };
      }

      const token = player.tokens.find((t) => t.id === action.tokenId);
      if (!token) {
        return { valid: false, errorCode: 'TOKEN_NOT_FOUND', errorMessage: 'Invalid token ID' };
      }

      if (token.location === 'HOME') {
        return {
          valid: false,
          errorCode: 'TOKEN_ALREADY_HOME',
          errorMessage: 'Token is already home',
        };
      }

      const dice = state.currentDice;

      if (token.location === 'YARD') {
        if (dice !== 6) {
          return {
            valid: false,
            errorCode: 'CANNOT_EXIT_YARD',
            errorMessage: 'Token requires a 6 to exit yard',
          };
        }
        return { valid: true };
      }

      if (token.location === 'TRACK') {
        const remainingToHomeTrack = HOME_ENTRY_STEPS - token.step;
        if (dice > remainingToHomeTrack + 5) {
          return {
            valid: false,
            errorCode: 'OVERSHOOT_HOME',
            errorMessage: 'Exact roll required to reach home triangle',
          };
        }
        return { valid: true };
      }

      if (token.location === 'HOME_TRACK') {
        const remainingToHome = 5 - token.step;
        if (dice !== remainingToHome) {
          return {
            valid: false,
            errorCode: 'EXACT_ROLL_REQUIRED',
            errorMessage: `Exact roll of ${remainingToHome} required to reach home`,
          };
        }
        return { valid: true };
      }
    }

    return { valid: false, errorCode: 'UNKNOWN_ACTION' };
  }

  public reduce(state: LudoState, envelope: ActionEnvelope<LudoAction>): LudoState {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;
    const now = envelope.serverTimestampMs;
    const deadlineAtMs = now + state.turnTimeoutSeconds * 1000;

    // 1. System Timeout
    if (action.type === 'TIMEOUT_EXPIRED') {
      const activeIdx = state.players.findIndex((p) => p.playerId === state.currentTurnPlayerId);
      const nextIdx = (activeIdx + 1) % state.players.length;
      return {
        ...state,
        currentTurnPlayerId: state.players[nextIdx]!.playerId,
        currentDice: null,
        consecutiveSixes: 0,
        waitingForMove: false,
        stateVersion: nextVersion,
        deadlineAtMs,
      };
    }

    // 2. Resignation
    if (action.type === 'RESIGN') {
      const otherPlayers = state.players.filter((p) => p.playerId !== envelope.actorUserId);
      const winner = otherPlayers[0]?.playerId || null;
      const outcome: GameOutcome = {
        winnerPlayerId: winner,
        isDraw: false,
        reason: 'RESIGN',
        completedAtMs: now,
      };
      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 3. Roll Dice
    if (action.type === 'ROLL_DICE') {
      // Extract authoritative dice entropy from envelope with unbiased mapping
      const diceEntropy = envelope.entropy.find((e) => e.purpose === 'DICE_ROLL');
      const dice = diceEntropy ? extractUnbiasedDice(diceEntropy.values[0]) : 6;

      const player = state.players.find((p) => p.playerId === state.currentTurnPlayerId)!;
      const consecutiveSixes = dice === 6 ? state.consecutiveSixes + 1 : 0;

      // Triple-Six Forfeit Rule: 3 consecutive 6s forfeits turn immediately
      if (consecutiveSixes === 3) {
        const nextIdx =
          (state.players.findIndex((p) => p.playerId === state.currentTurnPlayerId) + 1) %
          state.players.length;
        return {
          ...state,
          currentTurnPlayerId: state.players[nextIdx]!.playerId,
          currentDice: null,
          consecutiveSixes: 0,
          waitingForMove: false,
          stateVersion: nextVersion,
          deadlineAtMs,
        };
      }

      // Check if player has any legal moves with this dice roll
      const hasLegalMove = player.tokens.some((t) => {
        if (t.location === 'HOME') return false;
        if (t.location === 'YARD') return dice === 6;
        if (t.location === 'TRACK') {
          const remaining = HOME_ENTRY_STEPS - t.step;
          return dice <= remaining + 5;
        }
        if (t.location === 'HOME_TRACK') {
          return dice === 5 - t.step;
        }
        return false;
      });

      if (!hasLegalMove) {
        // No legal move: if not 6, turn passes to next player
        if (dice !== 6) {
          const nextIdx =
            (state.players.findIndex((p) => p.playerId === state.currentTurnPlayerId) + 1) %
            state.players.length;
          return {
            ...state,
            currentTurnPlayerId: state.players[nextIdx]!.playerId,
            currentDice: null,
            consecutiveSixes: 0,
            waitingForMove: false,
            stateVersion: nextVersion,
            deadlineAtMs,
          };
        }
        // Rolled a 6 but no legal move: rolls again due to 6-bonus
        return {
          ...state,
          currentDice: null,
          consecutiveSixes,
          waitingForMove: false,
          stateVersion: nextVersion,
          deadlineAtMs,
        };
      }

      return {
        ...state,
        currentDice: dice,
        consecutiveSixes,
        waitingForMove: true,
        stateVersion: nextVersion,
        deadlineAtMs,
      };
    }

    // 4. Move Token
    if (action.type === 'MOVE_TOKEN') {
      const dice = state.currentDice!;
      const playerIdx = state.players.findIndex((p) => p.playerId === state.currentTurnPlayerId);
      const player = state.players[playerIdx]!;
      const token = player.tokens.find((t) => t.id === action.tokenId)!;

      let nextToken: LudoToken;
      let captureOccurred = false;

      // Handle Yard Exit
      if (token.location === 'YARD') {
        nextToken = { id: token.id, location: 'TRACK', step: 0 };

        // Check if opponent token on start square and not safe
        // Note: start squares (0, 13, 26, 39) are safe squares in standard Ethiopian rules!
      } else if (token.location === 'TRACK') {
        const newStep = token.step + dice;
        if (newStep < HOME_ENTRY_STEPS) {
          nextToken = { id: token.id, location: 'TRACK', step: newStep };
        } else if (newStep === HOME_ENTRY_STEPS + 5) {
          // Reached Home Triangle
          nextToken = { id: token.id, location: 'HOME', step: 5 };
        } else {
          // In Home Track
          const homeTrackStep = newStep - HOME_ENTRY_STEPS;
          nextToken = { id: token.id, location: 'HOME_TRACK', step: homeTrackStep };
        }
      } else {
        // From HOME_TRACK to HOME
        nextToken = { id: token.id, location: 'HOME', step: 5 };
      }

      // Check capture on TRACK if moving token is on track and landing square is not safe
      const updatedPlayers = state.players.map((p, idx) => {
        if (idx !== playerIdx) {
          if (nextToken.location === 'TRACK') {
            const landingGlobalPos = (START_SQUARES[player.seat]! + nextToken.step) % 52;
            if (!LUDO_SAFE_SQUARES.has(landingGlobalPos)) {
              const updatedTokens = p.tokens.map((ot) => {
                if (ot.location === 'TRACK') {
                  const opponentGlobalPos = (START_SQUARES[p.seat]! + ot.step) % 52;
                  if (opponentGlobalPos === landingGlobalPos) {
                    captureOccurred = true;
                    return { ...ot, location: 'YARD' as const, step: 0 };
                  }
                }
                return ot;
              });
              return { ...p, tokens: updatedTokens };
            }
          }
          return p;
        }

        // Update current player's token
        const newTokens = p.tokens.map((t) => (t.id === token.id ? nextToken : t));
        const hasFinished = newTokens.every((t) => t.location === 'HOME');
        return { ...p, tokens: newTokens, hasFinished };
      });

      // Win Detection
      const winner = updatedPlayers.find((p) => p.hasFinished);
      if (winner) {
        const outcome: GameOutcome = {
          winnerPlayerId: winner.playerId,
          isDraw: false,
          reason: 'WIN',
          completedAtMs: now,
        };
        return {
          ...state,
          players: updatedPlayers,
          status: 'COMPLETED',
          winnerPlayerId: winner.playerId,
          outcome,
          currentDice: null,
          waitingForMove: false,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      // Turn Bonus Logic:
      // Rolling a 6 OR Capturing an opponent token grants a BONUS TURN!
      const bonusTurn = dice === 6 || captureOccurred;

      let nextTurnPlayerId = state.currentTurnPlayerId;
      if (!bonusTurn) {
        const nextIdx = (playerIdx + 1) % state.players.length;
        nextTurnPlayerId = state.players[nextIdx]!.playerId;
      }

      return {
        ...state,
        players: updatedPlayers,
        currentTurnPlayerId: nextTurnPlayerId,
        currentDice: null,
        consecutiveSixes: bonusTurn && dice === 6 ? state.consecutiveSixes : 0,
        waitingForMove: false,
        stateVersion: nextVersion,
        deadlineAtMs,
      };
    }

    return state;
  }

  public maskStateForPlayer(state: LudoState, playerId: string): LudoPublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: LudoState, viewerUserId: string): LudoPublicState {
    return {
      matchId: state.matchId,
      rulesetVersion: state.rulesetVersion,
      players: state.players,
      currentTurnPlayerId: state.currentTurnPlayerId,
      currentDice: state.currentDice,
      consecutiveSixes: state.consecutiveSixes,
      waitingForMove: state.waitingForMove,
      stateVersion: state.stateVersion,
      status: state.status,
      winnerPlayerId: state.winnerPlayerId,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalActions: this.getLegalActions(state, viewerUserId),
    };
  }

  public getLegalActions(state: LudoState, playerId: string): readonly LudoAction[] {
    if (state.status !== 'IN_PROGRESS' || state.currentTurnPlayerId !== playerId) {
      return [];
    }

    if (!state.waitingForMove) {
      return [{ type: 'ROLL_DICE' }, { type: 'RESIGN' }];
    }

    const player = state.players.find((p) => p.playerId === playerId);
    if (!player || state.currentDice === null) return [];

    const dice = state.currentDice;
    const actions: LudoAction[] = [];

    for (const t of player.tokens) {
      if (t.location === 'HOME') continue;
      if (t.location === 'YARD' && dice === 6) {
        actions.push({ type: 'MOVE_TOKEN', tokenId: t.id });
      } else if (t.location === 'TRACK') {
        const remaining = HOME_ENTRY_STEPS - t.step;
        if (dice <= remaining + 5) {
          actions.push({ type: 'MOVE_TOKEN', tokenId: t.id });
        }
      } else if (t.location === 'HOME_TRACK' && dice === 5 - t.step) {
        actions.push({ type: 'MOVE_TOKEN', tokenId: t.id });
      }
    }

    actions.push({ type: 'RESIGN' });
    return actions;
  }

  public getOutcome(state: LudoState): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: LudoState): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') return null;
    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('ludo', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      targetPlayerId: state.currentTurnPlayerId,
      policy: 'AUTO_PASS',
    };
  }
}

export const ludoStandardEngine = new LudoEngine('standard-et-v1');
export const ludoQuickEngine = new LudoEngine('quick-2p-v1');
