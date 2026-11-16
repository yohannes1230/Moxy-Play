import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec, ActorType } from '@moxy-play/shared';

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
