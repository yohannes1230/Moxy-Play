import {
  xoEngine,
  type XOState,
  type XOAction,
  type XOPublicState,
  type ActionEnvelope,
} from '@moxy-play/game-engine';
import {
  type PlayerRef,
  type IMatchRepository,
  InMemoryMatchRepository,
  KNOWN_GAMES,
} from '@moxy-play/shared';

export class XOMatchCoordinator {
  private readonly matches = new Map<string, XOState>();
  private readonly matchRepo: IMatchRepository;

  constructor(matchRepo?: IMatchRepository) {
    this.matchRepo = matchRepo || new InMemoryMatchRepository();
  }

  public async startMatch(params: {
    matchId: string;
    roomId: string;
    gameId: string;
    players: readonly [PlayerRef, PlayerRef];
    startingPlayerSeat?: number;
    turnTimeoutSeconds?: number;
  }): Promise<XOState> {
    const { matchId, roomId, gameId, players, startingPlayerSeat, turnTimeoutSeconds } = params;

    if (!matchId || matchId === '00000000-0000-0000-0000-000000000000') {
      throw new Error('INVALID_MATCH_ID: Valid non-zero matchId is required');
    }
    if (!roomId || roomId === '00000000-0000-0000-0000-000000000000') {
      throw new Error(
        'INVALID_ROOM_ID: Valid non-zero roomId is required for durable match persistence'
      );
    }
    if (!gameId || gameId === '00000000-0000-0000-0000-000000000000') {
      throw new Error(
        'INVALID_GAME_ID: Valid non-zero canonical gameId is required for durable match persistence'
      );
    }
    if (gameId !== KNOWN_GAMES.xo.id) {
      throw new Error(
        `GAME_IDENTITY_MISMATCH: XOMatchCoordinator requires canonical XO gameId '${KNOWN_GAMES.xo.id}', but received '${gameId}'`
      );
    }

    const state = xoEngine.createInitialState(
      players,
      { rulesetVersion: 'v1', turnTimeoutSeconds: turnTimeoutSeconds || 15 },
      {
        matchId,
        startingPlayerSeat: startingPlayerSeat ?? 0,
        serverTimestampMs: Date.now(),
      }
    );

    // Atomically persist match record and initial snapshot in one transaction
    await this.matchRepo.createMatchWithInitialSnapshot(
      {
        id: matchId,
        roomId,
        gameId,
        rulesetVersion: 'v1',
        stateVersion: 0,
        activeDeadlineAt: new Date(state.deadlineAtMs),
      },
      state
    );

    this.matches.set(matchId, state);

    return state;
  }

  public getMatch(matchId: string): XOState | undefined {
    return this.matches.get(matchId);
  }

  /**
   * Restores match state from persisted database events (checkpoint/event reconstruction).
   * Verifies Requirement 3.1 (State reconstruction after API restart).
   */
  public async restoreMatch(
    matchId: string,
    players?: readonly [PlayerRef, PlayerRef]
  ): Promise<XOState | null> {
    if (this.matches.has(matchId)) {
      return this.matches.get(matchId)!;
    }

    const matchRecord = await this.matchRepo.getMatch(matchId);
    if (!matchRecord) {
      return null;
    }

    const snapshot = await this.matchRepo.getLatestSnapshot(matchId);
    let state: XOState;

    if (snapshot) {
      state = snapshot.stateJson as XOState;
    } else if (players) {
      state = xoEngine.createInitialState(
        players,
        { rulesetVersion: matchRecord.rulesetVersion, turnTimeoutSeconds: 15 },
        { matchId, startingPlayerSeat: 0, serverTimestampMs: matchRecord.startedAt.getTime() }
      );
    } else {
      return null;
    }

    // Replay any events since the snapshot
    const events = await this.matchRepo.getEvents(matchId);
    for (const evt of events) {
      if (evt.sequenceNumber > state.stateVersion) {
        const envelope: ActionEnvelope<XOAction> = {
          actionId: evt.actionId,
          actorType: evt.actorType,
          actorUserId: evt.actorUserId,
          clientAction: evt.payloadJson as XOAction,
          serverTimestampMs: evt.createdAt.getTime(),
          expectedVersion: evt.sequenceNumber - 1,
          entropy: [],
        };
        state = xoEngine.reduce(state, envelope);
      }
    }

    this.matches.set(matchId, state);
    return state;
  }

  public async handleAction(params: {
    matchId: string;
    actorUserId: string;
    actionId: string;
    expectedVersion: number;
    action: XOAction;
  }): Promise<{
    success: boolean;
    state?: XOState;
    publicState?: XOPublicState;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const { matchId, actorUserId, actionId, expectedVersion, action } = params;
    let state = this.matches.get(matchId);

    if (!state) {
      state = (await this.restoreMatch(matchId)) || undefined;
    }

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

    const sequenceNumber = state.stateVersion + 1;
    const serverTimestampMs = Date.now();

    // Persist event durably; enforces sequence uniqueness, action idempotency, and atomic version advancement
    try {
      await this.matchRepo.recordEvent({
        matchId,
        sequenceNumber,
        expectedVersion,
        actionId,
        actorType: 'PLAYER',
        actorUserId,
        eventType: action.type,
        payloadJson: action,
      });
    } catch (err: unknown) {
      const dbErr = err as {
        code?: string;
        constraint_name?: string;
        constraint?: string;
        message?: string;
      };
      if (dbErr.code === '23505') {
        const constraint = dbErr.constraint_name || dbErr.constraint || '';
        if (constraint.includes('uq_match_sequence')) {
          return {
            success: false,
            errorCode: 'STALE_STATE',
            errorMessage: `Concurrent or duplicate sequence ${sequenceNumber} for match ${matchId}`,
          };
        }
        return {
          success: false,
          errorCode: 'DUPLICATE_ACTION',
          errorMessage: `Action ${actionId} was already processed for match ${matchId}`,
        };
      }
      if (dbErr.code === 'STALE_VERSION') {
        return {
          success: false,
          errorCode: 'STALE_STATE',
          errorMessage: dbErr.message || `Stale state version for match ${matchId}`,
        };
      }
      throw err;
    }

    const envelope: ActionEnvelope<XOAction> = {
      actionId,
      actorType: 'PLAYER',
      actorUserId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy: [],
    };

    const nextState = xoEngine.reduce(state, envelope);
    this.matches.set(matchId, nextState);

    // If game ended, persist terminal status and snapshot
    if (nextState.status === 'COMPLETED') {
      await this.matchRepo.updateMatchStatus(
        matchId,
        nextState.stateVersion,
        'COMPLETED',
        nextState.outcome
      );
      await this.matchRepo.saveSnapshot(matchId, nextState.stateVersion, nextState);
    }

    const publicState = xoEngine.getPublicState(nextState, actorUserId);

    return {
      success: true,
      state: nextState,
      publicState,
    };
  }

  public async applyTimeout(params: {
    matchId: string;
    deadlineId: string;
    turnVersion: number;
    timedOutPlayerId?: string;
  }): Promise<{
    success: boolean;
    state?: XOState;
    errorCode?: string;
  }> {
    const { matchId, deadlineId, turnVersion } = params;
    const state = this.matches.get(matchId);

    if (!state || state.status !== 'IN_PROGRESS') {
      return { success: false, errorCode: 'MATCH_NOT_ACTIVE' };
    }

    if (state.stateVersion !== turnVersion) {
      // Turn already progressed before timeout job fired (idempotent / stale protection)
      return { success: false, errorCode: 'STALE_TIMEOUT' };
    }

    const sequenceNumber = state.stateVersion + 1;
    const actionId = `timeout_${matchId}_${turnVersion}`;

    try {
      await this.matchRepo.recordEvent({
        matchId,
        sequenceNumber,
        actionId,
        actorType: 'SYSTEM',
        eventType: 'TIMEOUT_EXPIRED',
        payloadJson: { deadlineId, turnVersion },
      });
    } catch (err: unknown) {
      const dbErr = err as { code?: string };
      if (dbErr.code === '23505') {
        return { success: false, errorCode: 'TIMEOUT_ALREADY_PROCESSED' };
      }
      throw err;
    }

    const envelope: ActionEnvelope<XOAction> = {
      actionId,
      actorType: 'SYSTEM',
      actorUserId: null,
      clientAction: {
        type: 'TIMEOUT_EXPIRED',
        matchId,
        deadlineId,
        turnVersion,
      },
      serverTimestampMs: Date.now(),
      expectedVersion: state.stateVersion,
      entropy: [],
    };

    const nextState = xoEngine.reduce(state, envelope);
    this.matches.set(matchId, nextState);

    await this.matchRepo.updateMatchStatus(
      matchId,
      nextState.stateVersion,
      'COMPLETED',
      nextState.outcome
    );

    return { success: true, state: nextState };
  }

  public clear(): void {
    this.matches.clear();
  }
}

export const xoCoordinator = new XOMatchCoordinator();
