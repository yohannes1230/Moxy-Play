import { xoEngine, type XOState, type XOAction, type XOPublicState } from '@moxy-play/game-engine';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '@moxy-play/game-engine';

export class XOMatchCoordinator {
  private readonly matches = new Map<string, XOState>();

  public startMatch(params: {
    matchId: string;
    players: readonly [PlayerRef, PlayerRef];
    startingPlayerSeat?: number;
    turnTimeoutSeconds?: number;
  }): XOState {
    const { matchId, players, startingPlayerSeat, turnTimeoutSeconds } = params;

    const state = xoEngine.createInitialState(
      players,
      { rulesetVersion: 'v1', turnTimeoutSeconds: turnTimeoutSeconds || 15 },
      {
        matchId,
        startingPlayerSeat: startingPlayerSeat ?? 0,
        serverTimestampMs: Date.now(),
      }
    );

    this.matches.set(matchId, state);
    return state;
  }

  public getMatch(matchId: string): XOState | undefined {
    return this.matches.get(matchId);
  }

  public handleAction(params: {
    matchId: string;
    actorUserId: string;
    actionId: string;
    expectedVersion: number;
    action: XOAction;
  }): {
    success: boolean;
    state?: XOState;
    publicState?: XOPublicState;
    errorCode?: string;
    errorMessage?: string;
  } {
    const { matchId, actorUserId, actionId, expectedVersion, action } = params;
    const state = this.matches.get(matchId);

    if (!state) {
      return {
        success: false,
        errorCode: 'MATCH_NOT_FOUND',
        errorMessage: `Active XO match ${matchId} was not found`,
      };
    }

    if (state.stateVersion !== expectedVersion) {
      return {
        success: false,
        errorCode: 'STALE_STATE',
        errorMessage: `Expected state version ${expectedVersion}, but current version is ${state.stateVersion}`,
      };
    }

    const validation = xoEngine.validateAction(state, actorUserId, action);
    if (!validation.valid) {
      return {
        success: false,
        errorCode: validation.errorCode || 'INVALID_ACTION',
        errorMessage: validation.errorMessage || 'Invalid action',
      };
    }

    const envelope: ActionEnvelope<XOAction> = {
      actionId,
      actorType: 'PLAYER',
      actorUserId,
      clientAction: action,
      serverTimestampMs: Date.now(),
      expectedVersion,
      entropy: [],
    };

    const nextState = xoEngine.reduce(state, envelope);
    this.matches.set(matchId, nextState);

    const publicState = xoEngine.getPublicState(nextState, actorUserId);

    return {
      success: true,
      state: nextState,
      publicState,
    };
  }

  public clear(): void {
    this.matches.clear();
  }
}

export const xoCoordinator = new XOMatchCoordinator();
