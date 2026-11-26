import { randomInt } from 'node:crypto';
import { getGameEngine } from './index.js';
import type { GameDefinition, ActionEnvelope } from './types.js';
import {
  type PlayerRef,
  type IMatchRepository,
  type IMatchTimerScheduler,
  type GameOutcome,
  type MatchTimeoutPubSubEvent,
  InMemoryMatchRepository,
  KNOWN_GAMES,
  resolveCanonicalGame,
} from '@moxy-play/shared';

export interface ActiveMatchEntry {
  readonly matchId: string;
  readonly gameSlug: string;
  readonly rulesetVersion: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly engine: GameDefinition<any, any, any>;
  readonly players: readonly PlayerRef[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: any;
  lastDeadline?: { deadlineId: string; turnVersion: number };
}

export class MultiGameMatchCoordinator {
  private readonly matches = new Map<string, ActiveMatchEntry>();
  private readonly matchRepo: IMatchRepository;
  private readonly timerScheduler?: IMatchTimerScheduler;

  constructor(matchRepo?: IMatchRepository, timerScheduler?: IMatchTimerScheduler) {
    this.matchRepo = matchRepo || new InMemoryMatchRepository();
    this.timerScheduler = timerScheduler;
  }

  private async syncDeadlineTimer(entry: ActiveMatchEntry): Promise<void> {
    if (!this.timerScheduler) return;

    if (entry.lastDeadline) {
      try {
        await this.timerScheduler.cancelTimer(
          entry.matchId,
          entry.lastDeadline.deadlineId,
          entry.lastDeadline.turnVersion
        );
      } catch (err) {
        console.warn(
          `[MatchCoordinator] Failed to cancel superseded timer for match ${entry.matchId}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
      entry.lastDeadline = undefined;
    }

    if (
      entry.state?.status === 'IN_PROGRESS' &&
      typeof entry.engine.getNextDeadline === 'function'
    ) {
      const nextDeadline = entry.engine.getNextDeadline(entry.state);
      if (nextDeadline && nextDeadline.deadlineAtMs > 0) {
        try {
          await this.timerScheduler.scheduleTimer({
            matchId: nextDeadline.matchId,
            deadlineId: nextDeadline.deadlineId,
            turnVersion: entry.state.stateVersion,
            deadlineAtMs: nextDeadline.deadlineAtMs,
            targetPlayerId: nextDeadline.targetPlayerId,
            policy: nextDeadline.policy,
          });
          entry.lastDeadline = {
            deadlineId: nextDeadline.deadlineId,
            turnVersion: entry.state.stateVersion,
          };
        } catch (err) {
          console.error(
            `[MatchCoordinator] Failed to schedule timer for match ${entry.matchId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }
  }

  public async startMatch(params: {
    matchId: string;
    gameSlug: string;
    rulesetVersion?: string;
    players: readonly PlayerRef[];
    roomId: string;
    gameId: string;
    startingPlayerSeat?: number;
    turnTimeoutSeconds?: number;
  }): Promise<unknown> {
    const {
      matchId,
      gameSlug,
      rulesetVersion = 'v1',
      players,
      roomId,
      gameId,
      startingPlayerSeat,
      turnTimeoutSeconds,
    } = params;

    // Strict validation
    if (
      !matchId ||
      typeof matchId !== 'string' ||
      matchId === '00000000-0000-0000-0000-000000000000'
    ) {
      throw new Error('INVALID_MATCH_ID: Valid non-zero matchId is required');
    }
    if (
      !roomId ||
      typeof roomId !== 'string' ||
      roomId === '00000000-0000-0000-0000-000000000000'
    ) {
      throw new Error(
        'INVALID_ROOM_ID: Valid non-zero roomId is required for durable match persistence'
      );
    }
    if (
      !gameId ||
      typeof gameId !== 'string' ||
      gameId === '00000000-0000-0000-0000-000000000000'
    ) {
      throw new Error(
        'INVALID_GAME_ID: Valid non-zero canonical gameId is required for durable match persistence'
      );
    }
    if (!gameSlug || typeof gameSlug !== 'string') {
      throw new Error('INVALID_GAME_SLUG: Valid gameSlug string is required');
    }
    if (!Array.isArray(players) || players.length === 0) {
      throw new Error('INVALID_PLAYERS: At least one player is required');
    }

    const canonicalGame = resolveCanonicalGame(gameSlug);
    if (!canonicalGame) {
      throw new Error(`UNSUPPORTED_GAME: Unknown game slug '${gameSlug}'`);
    }
    if (canonicalGame.id !== gameId) {
      throw new Error(
        `GAME_IDENTITY_MISMATCH: gameSlug '${gameSlug}' resolves to canonical gameId '${canonicalGame.id}', but received '${gameId}'`
      );
    }

    const engine = getGameEngine(gameSlug, rulesetVersion);
    if (!engine) {
      throw new Error(`Unsupported game slug or ruleset: ${gameSlug} (ruleset: ${rulesetVersion})`);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = (engine as any).createInitialState(
      players,
      { rulesetVersion, turnTimeoutSeconds: turnTimeoutSeconds || 15 },
      {
        matchId,
        startingPlayerSeat: startingPlayerSeat ?? 0,
        serverTimestampMs: Date.now(),
      }
    );

    const activeDeadlineAt =
      state &&
      typeof state === 'object' &&
      'deadlineAtMs' in state &&
      typeof (state as Record<string, unknown>).deadlineAtMs === 'number'
        ? new Date((state as Record<string, unknown>).deadlineAtMs as number)
        : new Date(Date.now() + (turnTimeoutSeconds || 15) * 1000);

    // Atomically persist match record and initial snapshot in one transaction
    await this.matchRepo.createMatchWithInitialSnapshot(
      {
        id: matchId,
        roomId,
        gameId,
        rulesetVersion,
        stateVersion: 0,
        activeDeadlineAt,
      },
      state
    );

    // Only register in active in-memory match map after durable persistence succeeds
    const entry: ActiveMatchEntry = {
      matchId,
      gameSlug,
      rulesetVersion,
      engine,
      players,
      state,
    };
    this.matches.set(matchId, entry);

    await this.syncDeadlineTimer(entry);

    return state;
  }

  public getMatch(matchId: string): ActiveMatchEntry | undefined {
    return this.matches.get(matchId);
  }

  public getPublicState(matchId: string, viewerUserId: string): unknown {
    const entry = this.matches.get(matchId);
    if (!entry) return null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (typeof (entry.engine as any).maskStateForPlayer === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (entry.engine as any).maskStateForPlayer(entry.state, viewerUserId);
    }
    return entry.engine.getPublicState(entry.state, viewerUserId);
  }

  /**
   * Forces reload of match state from the durable repository (e.g. after worker timeout).
   */
  public async reloadMatchFromRepository(matchId: string): Promise<ActiveMatchEntry | null> {
    this.matches.delete(matchId);
    return await this.restoreMatch(matchId);
  }

  /**
   * Restores match state from persisted database events (checkpoint/event reconstruction).
   * Strictly resolves canonical game identity; never falls back to XO on unknown game IDs.
   */
  public async restoreMatch(
    matchId: string,
    gameSlug?: string,
    players?: readonly PlayerRef[]
  ): Promise<ActiveMatchEntry | null> {
    if (this.matches.has(matchId)) {
      return this.matches.get(matchId)!;
    }

    const matchRecord = await this.matchRepo.getMatch(matchId);
    if (!matchRecord) {
      return null;
    }

    let resolvedSlug = gameSlug;
    if (!resolvedSlug) {
      const gameEntry = Object.values(KNOWN_GAMES).find((g) => g.id === matchRecord.gameId);
      if (!gameEntry) {
        console.error(
          `[MatchCoordinator] Recovery rejected: unsupported canonical gameId '${matchRecord.gameId}' for match '${matchId}'`
        );
        return null;
      }
      resolvedSlug = gameEntry.slug;
    }

    const canonicalGame = resolveCanonicalGame(resolvedSlug);
    if (!canonicalGame || canonicalGame.id !== matchRecord.gameId) {
      console.error(
        `[MatchCoordinator] Recovery rejected: gameSlug '${resolvedSlug}' does not match canonical gameId '${matchRecord.gameId}' for match '${matchId}'`
      );
      return null;
    }

    let engine: GameDefinition<unknown, unknown, unknown>;
    try {
      engine = getGameEngine(resolvedSlug, matchRecord.rulesetVersion);
    } catch (err) {
      console.error(
        `[MatchCoordinator] Recovery rejected: engine resolution failed for match '${matchId}':`,
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }

    const snapshot = await this.matchRepo.getLatestSnapshot(matchId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let state: any;

    if (snapshot) {
      state = snapshot.stateJson;
    } else if (players) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      state = (engine as any).createInitialState(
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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawPayload = evt.payloadJson as any;
        const clientAction =
          rawPayload && typeof rawPayload === 'object' && 'action' in rawPayload
            ? rawPayload.action
            : evt.payloadJson;
        const serverTimestampMs =
          rawPayload &&
          typeof rawPayload === 'object' &&
          typeof rawPayload.serverTimestampMs === 'number'
            ? rawPayload.serverTimestampMs
            : evt.createdAt.getTime();
        const expectedVersion =
          rawPayload &&
          typeof rawPayload === 'object' &&
          typeof rawPayload.expectedVersion === 'number'
            ? rawPayload.expectedVersion
            : evt.sequenceNumber - 1;
        const entropy =
          rawPayload && typeof rawPayload === 'object' && Array.isArray(rawPayload.entropy)
            ? rawPayload.entropy
            : [];

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const envelope: ActionEnvelope<any> = {
          actionId: evt.actionId,
          actorType: evt.actorType,
          actorUserId: evt.actorUserId,
          clientAction,
          serverTimestampMs,
          expectedVersion,
          entropy,
        };
        state = engine.reduce(state, envelope);
      }
    }

    const resolvedPlayers: readonly PlayerRef[] =
      players ||
      (Array.isArray(state?.players)
        ? state.players.map(
            (
              p: {
                id?: string;
                playerId?: string;
                seat?: number;
                displayName?: string;
                name?: string;
              },
              idx: number
            ) => ({
              id: p.id || p.playerId || `p-${idx + 1}`,
              seat: typeof p.seat === 'number' ? p.seat : idx,
              displayName: p.displayName || p.name || `Player ${idx + 1}`,
            })
          )
        : []);

    const entry: ActiveMatchEntry = {
      matchId,
      gameSlug: resolvedSlug,
      rulesetVersion: matchRecord.rulesetVersion,
      engine,
      players: resolvedPlayers,
      state,
    };

    this.matches.set(matchId, entry);
    return entry;
  }

  public async handleAction(params: {
    matchId: string;
    actorUserId: string;
    actionId: string;
    expectedVersion: number;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    action: any;
  }): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    state?: any;
    publicState?: unknown;
    outcome?: GameOutcome | null;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const { matchId, actorUserId, actionId, expectedVersion, action } = params;
    let entry = this.matches.get(matchId);

    if (!entry) {
      entry = (await this.restoreMatch(matchId)) || undefined;
    }

    if (!entry) {
      return {
        success: false,
        errorCode: 'MATCH_NOT_FOUND',
        errorMessage: `Active match ${matchId} was not found`,
      };
    }

    const { engine } = entry;
    const currentState = entry.state;

    if (currentState.stateVersion !== expectedVersion) {
      return {
        success: false,
        errorCode: 'STALE_STATE',
        errorMessage: `Expected state version ${expectedVersion}, but current version is ${currentState.stateVersion}`,
      };
    }

    const validation = engine.validateAction(currentState, actorUserId, action);
    if (!validation.valid) {
      return {
        success: false,
        errorCode: validation.errorCode || 'INVALID_ACTION',
        errorMessage: validation.errorMessage || 'Invalid action',
      };
    }

    const sequenceNumber = currentState.stateVersion + 1;
    const serverTimestampMs = Date.now();

    // Generate authoritative server entropy if required (e.g. Ludo dice roll)
    const entropy: { purpose: string; values: number[] }[] = [];
    if (action.type === 'ROLL_DICE') {
      const roll = randomInt(1, 7);
      entropy.push({ purpose: 'DICE_ROLL', values: [roll] });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const envelope: ActionEnvelope<any> = {
      actionId,
      actorType: 'PLAYER',
      actorUserId,
      clientAction: action,
      serverTimestampMs,
      expectedVersion,
      entropy,
    };

    // Execute state reduction first; if reducer fails, do NOT record event or update state!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let nextState: any;
    try {
      nextState = engine.reduce(currentState, envelope);
    } catch (err: unknown) {
      return {
        success: false,
        errorCode: 'REDUCER_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Reducer execution failed',
      };
    }

    const outcome = engine.getOutcome ? engine.getOutcome(nextState) : nextState.outcome;
    const eventInput = {
      matchId,
      sequenceNumber,
      expectedVersion,
      actionId,
      actorType: 'PLAYER' as const,
      actorUserId,
      eventType: action.type || 'ACTION',
      payloadJson: {
        action,
        expectedVersion,
        serverTimestampMs,
        entropy,
      },
    };

    // Persist event durably (and terminal status + final snapshot atomically if COMPLETED)
    try {
      if (nextState.status === 'COMPLETED') {
        await this.matchRepo.recordTerminalEvent(eventInput, {
          status: 'COMPLETED',
          result: outcome || null,
          finalSnapshotState: nextState,
        });
      } else {
        await this.matchRepo.recordEvent(eventInput);
      }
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

    entry.state = nextState;
    await this.syncDeadlineTimer(entry);

    const publicState = this.getPublicState(matchId, actorUserId);

    return {
      success: true,
      state: nextState,
      publicState,
      outcome,
    };
  }

  public async applyTimeout(params: {
    matchId: string;
    deadlineId: string;
    turnVersion: number;
    timedOutUserId?: string;
  }): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    state?: any;
    outcome?: GameOutcome | null;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const { matchId, deadlineId, turnVersion, timedOutUserId } = params;
    let entry = this.matches.get(matchId);
    if (!entry) {
      entry = (await this.restoreMatch(matchId)) || undefined;
    }
    if (!entry) {
      return {
        success: false,
        errorCode: 'MATCH_NOT_FOUND',
        errorMessage: `Match ${matchId} not found`,
      };
    }

    const { engine } = entry;
    const currentState = entry.state;

    // Prevent duplicate or stale timeouts
    if (currentState.status !== 'IN_PROGRESS' || currentState.stateVersion !== turnVersion) {
      return {
        success: false,
        errorCode: 'TIMEOUT_SUPERSEDED',
        errorMessage: `Match version ${currentState.stateVersion} does not match timeout version ${turnVersion}`,
      };
    }

    const sequenceNumber = currentState.stateVersion + 1;
    const serverTimestampMs = Date.now();
    const actionId = `sys-timeout-${deadlineId}`;

    const timeoutAction = {
      type: 'TIMEOUT_EXPIRED',
      userId: timedOutUserId || currentState.currentTurnPlayerId || '',
      deadlineId,
    };

    // 1. Construct complete authoritative SYSTEM ActionEnvelope before reducer & persistence
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const envelope: ActionEnvelope<any> = {
      actionId,
      actorType: 'SYSTEM',
      actorUserId: null,
      clientAction: timeoutAction,
      serverTimestampMs,
      expectedVersion: turnVersion,
      entropy: [],
    };

    // 2. Execute reducer BEFORE attempting to persist event; if reducer fails, do not persist!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let nextState: any;
    try {
      nextState = engine.reduce(currentState, envelope);
    } catch (err: unknown) {
      return {
        success: false,
        errorCode: 'REDUCER_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Timeout reducer execution failed',
      };
    }

    const outcome = engine.getOutcome ? engine.getOutcome(nextState) : nextState.outcome;
    const eventInput = {
      matchId,
      sequenceNumber,
      expectedVersion: turnVersion,
      actionId,
      actorType: 'SYSTEM' as const,
      actorUserId: null,
      eventType: 'TIMEOUT_EXPIRED',
      payloadJson: {
        action: timeoutAction,
        expectedVersion: turnVersion,
        serverTimestampMs,
        entropy: [],
      },
    };

    // 3. Persist complete envelope durably (and terminal status + final snapshot atomically if COMPLETED)
    try {
      if (nextState.status === 'COMPLETED') {
        await this.matchRepo.recordTerminalEvent(eventInput, {
          status: 'COMPLETED',
          result: outcome || null,
          finalSnapshotState: nextState,
        });
      } else {
        await this.matchRepo.recordEvent(eventInput);
      }
    } catch (err: unknown) {
      const dbErr = err as {
        code?: string;
        constraint_name?: string;
        constraint?: string;
        message?: string;
      };
      if (dbErr.code === '23505' || dbErr.code === 'STALE_VERSION') {
        return {
          success: false,
          errorCode: 'TIMEOUT_SUPERSEDED',
          errorMessage:
            dbErr.message || `Timeout ${actionId} superseded by concurrent or duplicate action`,
        };
      }
      throw err;
    }

    // 4. Update in-memory state ONLY after durable persistence succeeds, then sync next/cancel timer
    entry.state = nextState;
    await this.syncDeadlineTimer(entry);

    return {
      success: true,
      state: nextState,
      outcome,
    };
  }

  public clear(): void {
    this.matches.clear();
  }
}

export interface MatchTimeoutJobPayload {
  matchId: string;
  deadlineId: string;
  turnVersion: number;
  targetPlayerId?: string;
  policy: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
}

export interface MatchTimeoutHandlerOptions {
  matchRepo: IMatchRepository;
  timerScheduler?: IMatchTimerScheduler;
  coordinator?: MultiGameMatchCoordinator;
  onTimeoutApplied?: (event: MatchTimeoutPubSubEvent) => Promise<void> | void;
}

/**
 * Authoritative match timeout processor shared by BullMQ workers.
 * Restores match from PostgreSQL if not in memory, invokes coordinator.applyTimeout(),
 * persists durable state/terminal snapshot atomically, and emits pub/sub notification.
 */
export function createMatchTimeoutHandler(options: MatchTimeoutHandlerOptions) {
  const coordinator =
    options.coordinator || new MultiGameMatchCoordinator(options.matchRepo, options.timerScheduler);

  return async (jobData: MatchTimeoutJobPayload): Promise<void> => {
    const result = await coordinator.applyTimeout({
      matchId: jobData.matchId,
      deadlineId: jobData.deadlineId,
      turnVersion: jobData.turnVersion,
      timedOutUserId: jobData.targetPlayerId,
    });

    if (!result.success) {
      console.log(
        `[TimerHandler] Timeout ignored for match=${jobData.matchId}, turnVersion=${jobData.turnVersion}: ${result.errorCode}`
      );
      return;
    }

    if (result.state && options.onTimeoutApplied) {
      await options.onTimeoutApplied({
        type: 'TIMEOUT_APPLIED',
        matchId: jobData.matchId,
        stateVersion: result.state.stateVersion,
        status: result.state.status,
        outcome: result.outcome ?? null,
      });
    }
  };
}
