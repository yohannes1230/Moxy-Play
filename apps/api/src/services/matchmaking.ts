import crypto from 'node:crypto';

export interface QueuedPlayer {
  userId: string;
  displayName: string;
  gameSlug: string;
  joinedAt: Date;
}

export interface ReadyCheckPlayer {
  userId: string;
  displayName: string;
  confirmed: boolean;
}

export interface ReadyCheckSession {
  matchId: string;
  gameSlug: string;
  players: ReadyCheckPlayer[];
  createdAtMs: number;
  deadlineMs: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  cancelReason?: 'DECLINED' | 'TIMEOUT';
  declinedByUserId?: string;
}

export type ReadyCheckErrorCode =
  'READY_CHECK_NOT_FOUND' | 'NOT_PARTICIPANT' | 'ALREADY_RESOLVED' | 'READY_CHECK_EXPIRED';

export interface IMatchmakingService {
  joinQueue(params: {
    userId: string;
    displayName: string;
    gameSlug: string;
    requiredPlayers?: number;
  }): Promise<{ queued: boolean; match?: ReadyCheckSession; error?: string }>;

  leaveQueue(params: { userId: string }): Promise<{ success: boolean; gameSlug?: string }>;

  confirmReady(params: { matchId: string; userId: string }): Promise<{
    session?: ReadyCheckSession;
    allReady: boolean;
    error?: string;
    errorCode?: ReadyCheckErrorCode;
  }>;

  declineReady(params: { matchId: string; userId: string }): Promise<{
    session?: ReadyCheckSession;
    cancelled: boolean;
    requeuedPlayers: string[];
    error?: string;
    errorCode?: ReadyCheckErrorCode;
  }>;

  getQueueStatus(gameSlug: string): Promise<{
    gameSlug: string;
    playersInQueue: number;
    waitTimeSec: number;
  }>;

  getReadyCheck(matchId: string): Promise<ReadyCheckSession | null>;

  setReadyCheckTimeoutHandler(
    handler: (session: ReadyCheckSession, requeuedPlayers: string[]) => void
  ): void;

  clear(): void;
}

export const READY_CHECK_DURATION_MS = 5000; // Authoritative 5-second ready-check window

export class InMemoryMatchmakingService implements IMatchmakingService {
  // gameSlug -> FIFO QueuedPlayer array
  private readonly queues = new Map<string, QueuedPlayer[]>();
  // userId -> gameSlug
  private readonly playerIndex = new Map<string, string>();
  // matchId -> ReadyCheckSession
  private readonly activeChecks = new Map<string, ReadyCheckSession>();
  // matchId -> NodeJS.Timeout
  private readonly timers = new Map<string, NodeJS.Timeout>();

  private timeoutHandler?: (session: ReadyCheckSession, requeuedPlayers: string[]) => void;

  public setReadyCheckTimeoutHandler(
    handler: (session: ReadyCheckSession, requeuedPlayers: string[]) => void
  ): void {
    this.timeoutHandler = handler;
  }

  public async joinQueue(params: {
    userId: string;
    displayName: string;
    gameSlug: string;
    requiredPlayers?: number;
  }): Promise<{ queued: boolean; match?: ReadyCheckSession; error?: string }> {
    const { userId, displayName, gameSlug } = params;
    const requiredPlayers = params.requiredPlayers ?? 2;

    // 1. Guard against duplicate queueing
    if (this.playerIndex.has(userId)) {
      return {
        queued: false,
        error: 'ALREADY_IN_QUEUE: Player is already waiting in a matchmaking queue',
      };
    }

    // 2. Guard against active ready-check
    for (const session of this.activeChecks.values()) {
      if (session.status === 'PENDING' && session.players.some((p) => p.userId === userId)) {
        return {
          queued: false,
          error: 'ACTIVE_READY_CHECK: Player is currently participating in an active ready check',
        };
      }
    }

    // 3. Add to game queue
    const queue = this.queues.get(gameSlug) || [];
    queue.push({
      userId,
      displayName,
      gameSlug,
      joinedAt: new Date(),
    });
    this.queues.set(gameSlug, queue);
    this.playerIndex.set(userId, gameSlug);

    // 4. Check if matchmaking requirements are met
    if (queue.length >= requiredPlayers) {
      // Pop top `requiredPlayers`
      const matched = queue.splice(0, requiredPlayers);
      for (const p of matched) {
        this.playerIndex.delete(p.userId);
      }

      const matchId = crypto.randomUUID();
      const now = Date.now();
      const deadlineMs = now + READY_CHECK_DURATION_MS;

      const session: ReadyCheckSession = {
        matchId,
        gameSlug,
        players: matched.map((p) => ({
          userId: p.userId,
          displayName: p.displayName,
          confirmed: false,
        })),
        createdAtMs: now,
        deadlineMs,
        status: 'PENDING',
      };

      this.activeChecks.set(matchId, session);

      // Start authoritative 5-second countdown timer
      const timer = setTimeout(() => {
        this.handleTimeout(matchId);
      }, READY_CHECK_DURATION_MS);

      this.timers.set(matchId, timer);

      return {
        queued: true,
        match: session,
      };
    }

    return { queued: true };
  }

  public async leaveQueue(params: {
    userId: string;
  }): Promise<{ success: boolean; gameSlug?: string }> {
    const gameSlug = this.playerIndex.get(params.userId);
    if (!gameSlug) {
      return { success: false };
    }

    this.playerIndex.delete(params.userId);
    const queue = this.queues.get(gameSlug);
    if (queue) {
      const filtered = queue.filter((p) => p.userId !== params.userId);
      this.queues.set(gameSlug, filtered);
    }

    return { success: true, gameSlug };
  }

  public async confirmReady(params: {
    matchId: string;
    userId: string;
  }): Promise<{ session?: ReadyCheckSession; allReady: boolean; error?: string }> {
    const session = this.activeChecks.get(params.matchId);
    if (!session) {
      return { allReady: false, error: 'SESSION_NOT_FOUND: Ready check session not found' };
    }

    if (session.status !== 'PENDING') {
      return {
        session,
        allReady: false,
        error: `INVALID_STATE: Ready check is already ${session.status}`,
      };
    }

    if (Date.now() > session.deadlineMs) {
      return { session, allReady: false, error: 'TIMEOUT: Ready check has expired' };
    }

    const player = session.players.find((p) => p.userId === params.userId);
    if (!player) {
      return { session, allReady: false, error: 'NOT_PARTICIPANT: Player is not in this match' };
    }

    player.confirmed = true;

    // Check if all players confirmed
    const allReady = session.players.every((p) => p.confirmed);
    if (allReady) {
      session.status = 'CONFIRMED';
      const timer = this.timers.get(params.matchId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(params.matchId);
      }
    }

    return { session, allReady };
  }

  public async declineReady(params: { matchId: string; userId: string }): Promise<{
    session?: ReadyCheckSession;
    cancelled: boolean;
    requeuedPlayers: string[];
    error?: string;
    errorCode?: ReadyCheckErrorCode;
  }> {
    const session = this.activeChecks.get(params.matchId);
    if (!session) {
      return {
        cancelled: false,
        requeuedPlayers: [],
        error: 'SESSION_NOT_FOUND: Ready check session not found',
        errorCode: 'READY_CHECK_NOT_FOUND',
      };
    }

    const isParticipant = session.players.some((p) => p.userId === params.userId);
    if (!isParticipant) {
      return {
        cancelled: false,
        requeuedPlayers: [],
        error: 'NOT_PARTICIPANT: User is not part of this ready check',
        errorCode: 'NOT_PARTICIPANT',
      };
    }

    if (session.status !== 'PENDING') {
      return {
        session,
        cancelled: false,
        requeuedPlayers: [],
        error: `INVALID_STATE: Ready check is already ${session.status}`,
        errorCode: 'ALREADY_RESOLVED',
      };
    }

    if (Date.now() >= session.deadlineMs) {
      return {
        session,
        cancelled: false,
        requeuedPlayers: [],
        error: 'READY_CHECK_EXPIRED: Ready check deadline has passed',
        errorCode: 'READY_CHECK_EXPIRED',
      };
    }

    const timer = this.timers.get(params.matchId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(params.matchId);
    }

    session.status = 'CANCELLED';
    session.cancelReason = 'DECLINED';
    session.declinedByUserId = params.userId;

    // Put non-declining players back to the FRONT of the queue
    const requeuedPlayers: string[] = [];
    const queue = this.queues.get(session.gameSlug) || [];

    for (const p of session.players) {
      if (p.userId !== params.userId) {
        // Prepend to queue
        queue.unshift({
          userId: p.userId,
          displayName: p.displayName,
          gameSlug: session.gameSlug,
          joinedAt: new Date(),
        });
        this.playerIndex.set(p.userId, session.gameSlug);
        requeuedPlayers.push(p.userId);
      }
    }
    this.queues.set(session.gameSlug, queue);

    return {
      session,
      cancelled: true,
      requeuedPlayers,
    };
  }

  public async getQueueStatus(gameSlug: string): Promise<{
    gameSlug: string;
    playersInQueue: number;
    waitTimeSec: number;
  }> {
    const queue = this.queues.get(gameSlug) || [];
    const playersInQueue = queue.length;
    // Estimated wait time heuristic (e.g. 5 seconds per queued pair)
    const waitTimeSec = Math.max(2, Math.round(playersInQueue * 2.5));
    return { gameSlug, playersInQueue, waitTimeSec };
  }

  public async getReadyCheck(matchId: string): Promise<ReadyCheckSession | null> {
    return this.activeChecks.get(matchId) || null;
  }

  private handleTimeout(matchId: string): void {
    const session = this.activeChecks.get(matchId);
    if (!session || session.status !== 'PENDING') {
      return;
    }

    this.timers.delete(matchId);
    session.status = 'CANCELLED';
    session.cancelReason = 'TIMEOUT';

    // Requeue players who DID confirm; unconfirmed players are dropped from queue
    const requeuedPlayers: string[] = [];
    const queue = this.queues.get(session.gameSlug) || [];

    for (const p of session.players) {
      if (p.confirmed) {
        queue.unshift({
          userId: p.userId,
          displayName: p.displayName,
          gameSlug: session.gameSlug,
          joinedAt: new Date(),
        });
        this.playerIndex.set(p.userId, session.gameSlug);
        requeuedPlayers.push(p.userId);
      }
    }
    this.queues.set(session.gameSlug, queue);

    if (this.timeoutHandler) {
      try {
        this.timeoutHandler(session, requeuedPlayers);
      } catch (err) {
        console.error(`[Matchmaking] Error in timeout handler for match ${matchId}:`, err);
      }
    }
  }

  public clear(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.queues.clear();
    this.playerIndex.clear();
    this.activeChecks.clear();
  }
}
