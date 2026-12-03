import { randomInt } from 'node:crypto';
import { getGameEngine } from './index.js';
import { buildDeadlineId, type GameDefinition, type ActionEnvelope } from './types.js';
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
  deadlineScheduled: boolean;
}

export class PermanentTimeoutError extends Error {
  public readonly errorCode: string;
  constructor(errorCode: string, message: string) {
    super(message);
    this.name = 'PermanentTimeoutError';
    this.errorCode = errorCode;
  }
}

export class MultiGameMatchCoordinator {
  private readonly matches = new Map<string, ActiveMatchEntry>();
  private readonly matchRepo: IMatchRepository;
  private readonly timerScheduler?: IMatchTimerScheduler;
  private readonly restoreFailureCodes = new Map<string, string>();
  private readonly pendingActivationCleanups = new Map<string, string>();
  private readonly evictionTimers = new Map<string, NodeJS.Timeout>();
  private readonly maxTerminalCachedMatches = 200;
  private readonly maxTrackedFailures = 500;

  constructor(matchRepo?: IMatchRepository, timerScheduler?: IMatchTimerScheduler) {
    this.matchRepo = matchRepo || new InMemoryMatchRepository();
    this.timerScheduler = timerScheduler;
  }

  private setBoundedFailure(map: Map<string, string>, key: string, value: string): void {
    if (map.has(key)) {
      map.delete(key);
    }
    map.set(key, value);
    while (map.size > this.maxTrackedFailures) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  private cancelPendingEviction(matchId: string): void {
    const existing = this.evictionTimers.get(matchId);
    if (existing) {
      clearTimeout(existing);
      this.evictionTimers.delete(matchId);
    }
  }

  public finalizeMatch(matchId: string, graceMs = 5 * 60 * 1000): void {
    this.cancelPendingEviction(matchId);
    const timer = setTimeout(() => {
      this.evictionTimers.delete(matchId);
      this.matches.delete(matchId);
    }, graceMs);
    timer.unref?.();
    this.evictionTimers.set(matchId, timer);
  }

  public cacheStats(): {
    activeMatches: number;
    pendingEvictions: number;
    restoreFailureCodes: number;
    pendingActivationCleanups: number;
  } {
    return {
      activeMatches: this.matches.size,
      pendingEvictions: this.evictionTimers.size,
      restoreFailureCodes: this.restoreFailureCodes.size,
      pendingActivationCleanups: this.pendingActivationCleanups.size,
    };
  }

  private evictTerminalMatchesIfNeeded(): void {
    if (this.matches.size <= this.maxTerminalCachedMatches) return;
    for (const [id, entry] of this.matches.entries()) {
      if (entry.state?.status && entry.state.status !== 'IN_PROGRESS') {
        this.cancelPendingEviction(id);
        this.matches.delete(id);
        if (this.matches.size <= this.maxTerminalCachedMatches) {
          break;
        }
      }
    }
  }

  private async syncDeadlineTimer(
    entry: ActiveMatchEntry,
    options: { throwOnScheduleFailure?: boolean } = {}
  ): Promise<{ scheduled: boolean; error?: string }> {
    if (!this.timerScheduler) {
      entry.deadlineScheduled = false;
      return { scheduled: false };
    }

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
          entry.deadlineScheduled = true;
          return { scheduled: true };
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          entry.deadlineScheduled = false;
          console.error(
            `[MatchCoordinator:TimerScheduleFailed] Failed to schedule timer for match ${entry.matchId} (version ${entry.state.stateVersion}):`,
            errorMsg
          );
          if (options.throwOnScheduleFailure) {
            this.matches.delete(entry.matchId);
            throw new Error(`TIMER_SCHEDULING_FAILED: ${errorMsg}`);
          }
          return { scheduled: false, error: errorMsg };
        }
      }
    }

    entry.deadlineScheduled = false;
    return { scheduled: false };
  }

  public async ensureDeadlineScheduled(matchId: string): Promise<{
    scheduled: boolean;
    alreadyScheduled: boolean;
    deadlineId?: string;
    turnVersion?: number;
    error?: string;
  }> {
    let entry = this.matches.get(matchId);
    if (!entry) {
      entry = (await this.restoreMatch(matchId)) || undefined;
    }
    if (!entry || entry.state?.status !== 'IN_PROGRESS') {
      return { scheduled: false, alreadyScheduled: false };
    }
    if (!this.timerScheduler) {
      return { scheduled: false, alreadyScheduled: false, error: 'NO_TIMER_SCHEDULER' };
    }
    const nextDeadline =
      typeof entry.engine.getNextDeadline === 'function'
        ? entry.engine.getNextDeadline(entry.state)
        : null;
    if (!nextDeadline || nextDeadline.deadlineAtMs <= 0) {
      return { scheduled: false, alreadyScheduled: false };
    }
    if (this.timerScheduler.hasTimer) {
      const exists = await this.timerScheduler.hasTimer(
        nextDeadline.matchId,
        nextDeadline.deadlineId,
        entry.state.stateVersion
      );
      if (exists) {
        entry.deadlineScheduled = true;
        entry.lastDeadline = {
          deadlineId: nextDeadline.deadlineId,
          turnVersion: entry.state.stateVersion,
        };
        return {
          scheduled: true,
          alreadyScheduled: true,
          deadlineId: nextDeadline.deadlineId,
          turnVersion: entry.state.stateVersion,
        };
      }
    }
    const res = await this.syncDeadlineTimer(entry, { throwOnScheduleFailure: false });
    return {
      scheduled: res.scheduled,
      alreadyScheduled: false,
      deadlineId: nextDeadline.deadlineId,
      turnVersion: entry.state.stateVersion,
      error: res.error,
    };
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
      deadlineScheduled: false,
    };
    this.cancelPendingEviction(matchId);
    this.matches.set(matchId, entry);

    try {
      await this.syncDeadlineTimer(entry, { throwOnScheduleFailure: true });
    } catch (scheduleErr) {
      this.matches.delete(matchId);
      const errMsg = scheduleErr instanceof Error ? scheduleErr.message : String(scheduleErr);
      try {
        await this.matchRepo.markActivationFailed?.(matchId, errMsg);
      } catch (cleanupErr) {
        this.setBoundedFailure(this.pendingActivationCleanups, matchId, errMsg);
        console.error(
          `[MatchCoordinator:ActivationCleanupDeferred] Failed to mark match ${matchId} as FAILED_ACTIVATION (will retry):`,
          cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)
        );
      }
      throw scheduleErr;
    }

    return state;
  }

  public async retryPendingActivationCleanups(): Promise<number> {
    let cleaned = 0;
    for (const [matchId, reason] of this.pendingActivationCleanups.entries()) {
      try {
        const updated = await this.matchRepo.markActivationFailed?.(matchId, reason);
        this.pendingActivationCleanups.delete(matchId);
        if (updated) cleaned++;
      } catch (err) {
        console.warn(
          `[MatchCoordinator:ActivationCleanupRetryFailed] Match ${matchId} cleanup still pending:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
    return cleaned;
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
      this.setBoundedFailure(this.restoreFailureCodes, matchId, 'MATCH_NOT_FOUND');
      return null;
    }

    let resolvedSlug = gameSlug;
    if (!resolvedSlug) {
      const gameEntry = Object.values(KNOWN_GAMES).find((g) => g.id === matchRecord.gameId);
      if (!gameEntry) {
        this.setBoundedFailure(this.restoreFailureCodes, matchId, 'UNSUPPORTED_GAME');
        console.error(
          `[MatchCoordinator] Recovery rejected: unsupported canonical gameId '${matchRecord.gameId}' for match '${matchId}'`
        );
        return null;
      }
      resolvedSlug = gameEntry.slug;
    }

    const canonicalGame = resolveCanonicalGame(resolvedSlug);
    if (!canonicalGame || canonicalGame.id !== matchRecord.gameId) {
      this.setBoundedFailure(this.restoreFailureCodes, matchId, 'GAME_IDENTITY_MISMATCH');
      console.error(
        `[MatchCoordinator] Recovery rejected: gameSlug '${resolvedSlug}' does not match canonical gameId '${matchRecord.gameId}' for match '${matchId}'`
      );
      return null;
    }

    let engine: GameDefinition<unknown, unknown, unknown>;
    try {
      engine = getGameEngine(resolvedSlug, matchRecord.rulesetVersion);
    } catch (err) {
      this.restoreFailureCodes.set(matchId, 'UNSUPPORTED_GAME');
      console.error(
        `[MatchCoordinator] Recovery rejected: engine resolution failed for match '${matchId}':`,
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
    this.restoreFailureCodes.delete(matchId);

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

    // Replay only delta events since the latest snapshot
    const events = await this.matchRepo.getEvents(
      matchId,
      snapshot ? state.stateVersion : undefined
    );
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

    // Ensure durable terminal/failed-activation status is reflected in restored state
    if (matchRecord.status !== 'IN_PROGRESS' && state && typeof state === 'object') {
      state = { ...state, status: matchRecord.status };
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
      deadlineScheduled: false,
    };

    this.matches.set(matchId, entry);
    if (entry.state?.status && entry.state.status !== 'IN_PROGRESS') {
      this.finalizeMatch(matchId);
      this.evictTerminalMatchesIfNeeded();
    } else {
      this.cancelPendingEviction(matchId);
    }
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
    deadlineScheduled?: boolean;
    timerScheduleError?: string;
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
    const timerSync = await this.syncDeadlineTimer(entry, { throwOnScheduleFailure: false });
    if (nextState.status !== 'IN_PROGRESS') {
      this.finalizeMatch(matchId);
      this.evictTerminalMatchesIfNeeded();
    }

    const publicState = this.getPublicState(matchId, actorUserId);

    return {
      success: true,
      state: nextState,
      publicState,
      outcome,
      deadlineScheduled: timerSync.scheduled,
      ...(timerSync.error ? { timerScheduleError: timerSync.error } : {}),
    };
  }

  public async applyTimeout(params: {
    matchId: string;
    deadlineId: string;
    turnVersion: number;
    timedOutUserId?: string;
    expectedPolicy?: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
  }): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    state?: any;
    outcome?: GameOutcome | null;
    permanent?: boolean;
    deadlineScheduled?: boolean;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const { matchId, deadlineId, turnVersion, timedOutUserId, expectedPolicy } = params;

    // Always verify cached state against authoritative PostgreSQL match record so a long-lived
    // worker coordinator never evaluates a timeout against stale cached state after API advances.
    let entry = this.matches.get(matchId);
    const dbMatch = await this.matchRepo.getMatch(matchId);
    if (!dbMatch) {
      this.matches.delete(matchId);
      const failureCode = this.restoreFailureCodes.get(matchId) || 'MATCH_NOT_FOUND';
      return {
        success: false,
        permanent: false,
        errorCode: failureCode,
        errorMessage: `Match ${matchId} could not be resolved (${failureCode})`,
      };
    }

    if (
      !entry ||
      entry.state?.stateVersion !== dbMatch.stateVersion ||
      entry.state?.status !== dbMatch.status
    ) {
      entry = (await this.reloadMatchFromRepository(matchId)) || undefined;
    }

    if (!entry) {
      const failureCode = this.restoreFailureCodes.get(matchId) || 'MATCH_NOT_FOUND';
      const permanent =
        failureCode === 'UNSUPPORTED_GAME' || failureCode === 'GAME_IDENTITY_MISMATCH';
      return {
        success: false,
        permanent,
        errorCode: failureCode,
        errorMessage: `Match ${matchId} could not be resolved (${failureCode})`,
      };
    }

    const { engine } = entry;
    const currentState = entry.state;

    if (currentState.status === 'FAILED_ACTIVATION') {
      return {
        success: false,
        permanent: true,
        errorCode: 'MATCH_FAILED_ACTIVATION',
        errorMessage: `Match ${matchId} failed initial activation and cannot process timeouts`,
      };
    }

    // Prevent duplicate or stale timeouts
    if (currentState.status !== 'IN_PROGRESS' || currentState.stateVersion !== turnVersion) {
      return {
        success: false,
        errorCode: 'TIMEOUT_SUPERSEDED',
        errorMessage: `Match version ${currentState.stateVersion} does not match timeout version ${turnVersion}`,
      };
    }

    // Authoritative policy validation: reject jobs whose policy contradicts the engine's deadline spec
    if (expectedPolicy && typeof engine.getNextDeadline === 'function') {
      const currentDeadline = engine.getNextDeadline(currentState);
      if (currentDeadline && currentDeadline.policy !== expectedPolicy) {
        return {
          success: false,
          permanent: true,
          errorCode: 'POLICY_MISMATCH',
          errorMessage: `Timeout job policy '${expectedPolicy}' contradicts engine deadline policy '${currentDeadline.policy}'`,
        };
      }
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
    // Deterministic reducer / invalid-state failures are permanent (do not retry indefinitely).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let nextState: any;
    try {
      nextState = engine.reduce(currentState, envelope);
    } catch (err: unknown) {
      return {
        success: false,
        permanent: true,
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
    const timerSync = await this.syncDeadlineTimer(entry, { throwOnScheduleFailure: false });
    if (nextState.status !== 'IN_PROGRESS') {
      this.finalizeMatch(matchId);
      this.evictTerminalMatchesIfNeeded();
    }

    return {
      success: true,
      state: nextState,
      outcome,
      deadlineScheduled: timerSync.scheduled,
    };
  }

  public clear(): void {
    for (const timer of this.evictionTimers.values()) {
      clearTimeout(timer);
    }
    this.evictionTimers.clear();
    this.matches.clear();
    this.restoreFailureCodes.clear();
    this.pendingActivationCleanups.clear();
  }
}

export function getExpectedDeadlineIdForMatch(
  gameId: string,
  matchId: string,
  stateVersion: number
): string | null {
  return buildDeadlineId(gameId, matchId, stateVersion);
}

export interface DeadlineReconciliationResult {
  scanned: number;
  alreadyScheduled: number;
  scheduled: number;
  completedSkipped: number;
  failedActivationCleaned: number;
  disputed: number;
  rejected: number;
  budgetExceeded: boolean;
}

/**
 * Incrementally scans active IN_PROGRESS matches in PostgreSQL in bounded batches and execution budget:
 * - Cleans up pending/orphaned failed activations without aborting reconciliation on cleanup errors.
 * - Checks BullMQ job status using lightweight deterministic job IDs before replaying match history.
 * - Detects permanently failed timeout jobs, transitions affected matches to DISPUTED, and notifies listeners.
 * - Reconstructs only matches with missing timers using snapshot + delta events and schedules missing jobs.
 */
export async function reconcileMissingDeadlines(params: {
  matchRepo: IMatchRepository;
  timerScheduler: IMatchTimerScheduler;
  coordinator?: MultiGameMatchCoordinator;
  batchSize?: number;
  budgetMs?: number;
  onMatchDisputed?: (event: MatchTimeoutPubSubEvent) => Promise<void> | void;
}): Promise<DeadlineReconciliationResult> {
  const coordinator =
    params.coordinator || new MultiGameMatchCoordinator(params.matchRepo, params.timerScheduler);
  const batchSize = Math.max(1, params.batchSize ?? 100);
  const budgetMs = Math.max(50, params.budgetMs ?? 15_000);
  const startedAtMs = Date.now();

  let retriedCleanups = 0;
  try {
    retriedCleanups = await coordinator.retryPendingActivationCleanups();
  } catch (err) {
    console.error(
      '[DeadlineReconciler] Failed to retry pending activation cleanups:',
      err instanceof Error ? err.message : String(err)
    );
  }

  let orphanedCleaned = 0;
  try {
    orphanedCleaned = (await params.matchRepo.cleanupOrphanedFailedActivations?.()) ?? 0;
  } catch (err) {
    console.error(
      '[DeadlineReconciler] Failed to cleanup orphaned failed activations:',
      err instanceof Error ? err.message : String(err)
    );
  }

  const summary: DeadlineReconciliationResult = {
    scanned: 0,
    alreadyScheduled: 0,
    scheduled: 0,
    completedSkipped: 0,
    failedActivationCleaned: retriedCleanups + orphanedCleaned,
    disputed: 0,
    rejected: 0,
    budgetExceeded: false,
  };

  let cursor: { afterStartedAt?: Date; afterId?: string } | undefined;

  while (true) {
    if (Date.now() - startedAtMs >= budgetMs) {
      summary.budgetExceeded = true;
      break;
    }

    const batch = await params.matchRepo.listActiveMatches(batchSize, cursor);
    if (!batch || batch.length === 0) {
      break;
    }

    summary.scanned += batch.length;

    for (const record of batch) {
      if (Date.now() - startedAtMs >= budgetMs) {
        summary.budgetExceeded = true;
        break;
      }

      try {
        const expectedDeadlineId = getExpectedDeadlineIdForMatch(
          record.gameId,
          record.id,
          record.stateVersion
        );

        if (expectedDeadlineId && typeof params.timerScheduler.getTimerJobState === 'function') {
          const jobState = await params.timerScheduler.getTimerJobState(
            record.id,
            expectedDeadlineId,
            record.stateVersion
          );

          if (jobState === 'active_or_pending') {
            summary.alreadyScheduled++;
            continue;
          }

          if (jobState === 'failed') {
            const failedInfo = await params.timerScheduler.getFailedTimerInfo?.(
              record.id,
              expectedDeadlineId,
              record.stateVersion
            );
            const isPermanent = Boolean(
              failedInfo?.isUnrecoverable || failedInfo?.reason?.startsWith('PERMANENT:')
            );

            if (!isPermanent && typeof params.timerScheduler.requeueFailedTimer === 'function') {
              const reqRes = await params.timerScheduler.requeueFailedTimer(
                record.id,
                expectedDeadlineId,
                record.stateVersion,
                { maxGenerations: 5 }
              );
              if (reqRes.requeued) {
                console.warn(
                  `[DeadlineReconciler:TransientRetry] Requeued failed timer job (${expectedDeadlineId}@v${record.stateVersion}, gen=${reqRes.generation}/5): ${failedInfo?.reason || 'TRANSIENT_FAILURE'}`
                );
                summary.scheduled++;
                continue;
              }
            }

            console.error(
              `[DeadlineReconciler:FailedJobDetected] Match ${record.id} has permanently failed timer job (${expectedDeadlineId}@v${record.stateVersion}): ${failedInfo?.reason || 'UNKNOWN_FAILURE'}`
            );
            await params.matchRepo.markMatchDisputed?.(record.id, {
              reason: isPermanent
                ? 'TIMEOUT_JOB_PERMANENTLY_FAILED'
                : 'TIMEOUT_JOB_TRANSIENT_EXHAUSTED',
              errorCode: 'TIMER_JOB_FAILED',
              deadlineId: expectedDeadlineId,
              turnVersion: record.stateVersion,
              message: failedInfo?.reason || 'Timeout job failed in worker queue',
            });
            if (params.onMatchDisputed) {
              await params.onMatchDisputed({
                type: 'MATCH_DISPUTED',
                matchId: record.id,
                stateVersion: record.stateVersion,
                status: 'DISPUTED',
                outcome: null,
              });
            }
            summary.disputed++;
            continue;
          }
        }

        const entry = await coordinator.reloadMatchFromRepository(record.id);
        if (!entry) {
          summary.rejected++;
          continue;
        }
        if (entry.state?.status !== 'IN_PROGRESS') {
          summary.completedSkipped++;
          continue;
        }

        const ensureRes = await coordinator.ensureDeadlineScheduled(record.id);
        if (ensureRes.alreadyScheduled) {
          summary.alreadyScheduled++;
        } else if (ensureRes.scheduled) {
          summary.scheduled++;
        } else {
          summary.rejected++;
        }
      } catch (err) {
        console.error(
          `[DeadlineReconciler] Failed to reconcile match ${record.id}:`,
          err instanceof Error ? err.message : String(err)
        );
        summary.rejected++;
      }
    }

    if (summary.budgetExceeded || batch.length < batchSize) {
      break;
    }

    const last = batch[batch.length - 1]!;
    cursor = { afterStartedAt: last.startedAt, afterId: last.id };
  }

  return summary;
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
 * Restores match from PostgreSQL if not in memory, validates policy, invokes coordinator.applyTimeout(),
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
      expectedPolicy: jobData.policy,
    });

    if (!result.success) {
      if (result.permanent) {
        throw new PermanentTimeoutError(
          result.errorCode || 'PERMANENT_TIMEOUT_ERROR',
          result.errorMessage || `Permanent timeout failure for match ${jobData.matchId}`
        );
      }
      console.log(
        `[TimerHandler] Timeout ignored cleanly for match=${jobData.matchId}, turnVersion=${jobData.turnVersion}: ${result.errorCode}`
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
