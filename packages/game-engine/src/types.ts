import {
  KNOWN_GAMES,
  type PlayerRef,
  type GameSetup,
  type GameOutcome,
  type DeadlineSpec,
  type ActorType,
} from '@moxy-play/shared';

/**
 * Single authoritative deadline ID builder shared by all game engines, the coordinator,
 * and the periodic deadline reconciler.
 */
export function buildDeadlineId(
  gameIdOrSlug: string,
  matchId: string,
  stateVersion: number
): string | null {
  if (gameIdOrSlug === KNOWN_GAMES.xo.id || gameIdOrSlug === 'xo') {
    return `deadline-${stateVersion}`;
  }
  if (
    gameIdOrSlug === KNOWN_GAMES.ludo.id ||
    gameIdOrSlug === 'ludo' ||
    gameIdOrSlug === KNOWN_GAMES.chess.id ||
    gameIdOrSlug === 'chess' ||
    gameIdOrSlug === KNOWN_GAMES['connect-four'].id ||
    gameIdOrSlug === 'connect-four' ||
    gameIdOrSlug === KNOWN_GAMES.rps.id ||
    gameIdOrSlug === 'rps' ||
    gameIdOrSlug === KNOWN_GAMES.trivia.id ||
    gameIdOrSlug === 'trivia' ||
    gameIdOrSlug === 'quick-trivia'
  ) {
    return `deadline_${matchId}_${stateVersion}`;
  }
  return null;
}

export type SystemAction =
  | {
      readonly type: 'TIMEOUT_EXPIRED';
      readonly matchId: string;
      readonly deadlineId: string;
      readonly turnVersion: number;
    }
  | {
      readonly type: 'ROOM_EXPIRED';
      readonly roomId: string;
    };

export interface EntropyEntry {
  readonly purpose: string;
  readonly values: readonly number[];
}

export interface ActionEnvelope<A = unknown> {
  readonly actionId: string;
  readonly actorType: ActorType;
  readonly actorUserId: string | null; // NULL for SYSTEM actions
  readonly clientAction: A | SystemAction;
  readonly serverTimestampMs: number;
  readonly expectedVersion: number;
  readonly entropy: readonly EntropyEntry[];
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface GameDefinition<State, Action, PublicState> {
  readonly id: string;
  readonly rulesetVersion: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  createInitialState(players: readonly PlayerRef[], setup?: GameSetup): State;
  validateAction(
    state: State,
    actorUserId: string,
    action: Action | SystemAction
  ): ValidationResult;
  reduce(state: State, envelope: ActionEnvelope<Action>): State;
  getPublicState(state: State, viewerUserId: string): PublicState;
  getLegalActions(state: State, playerId: string): readonly Action[];
  getOutcome(state: State): GameOutcome | null;
  getNextDeadline(state: State): DeadlineSpec | null;
}
