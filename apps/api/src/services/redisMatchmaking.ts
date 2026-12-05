import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import type {
  IMatchmakingService,
  QueuedPlayer,
  ReadyCheckErrorCode,
  ReadyCheckSession,
} from './matchmaking.js';

export const READY_CHECK_DURATION_MS = 5000;
const DEADLINES_ZSET_KEY = 'mm:deadlines';

export interface RedisMatchmakingOptions {
  /** Optional deterministic clock override for tests; defaults to Redis server TIME in Lua. */
  nowMs?: () => number;
  /** Optional periodic recovery interval (ms) for missed ready-check deadlines. */
  recoveryIntervalMs?: number;
  /** Optional error hook for periodic ready-check recovery failures. */
  onRecoveryError?: (error: unknown) => void;
}

const LUA_READ_NOW_MS = `
  local nowMs
  if overrideNowMs and overrideNowMs ~= '' then
    nowMs = tonumber(overrideNowMs)
  else
    local t = redis.call('TIME')
    nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
  end
`;

export class RedisMatchmakingService implements IMatchmakingService {
  private readonly redis: Redis;
  private readonly ownsClient: boolean;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly nowMsOverride?: () => number;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private timeoutHandler?: (session: ReadyCheckSession, requeuedPlayers: string[]) => void;

  constructor(redisOrUrl: Redis | string, options: RedisMatchmakingOptions = {}) {
    if (typeof redisOrUrl === 'string') {
      this.redis = new Redis(redisOrUrl, { maxRetriesPerRequest: null });
      this.ownsClient = true;
    } else {
      this.redis = redisOrUrl;
      this.ownsClient = false;
    }
    this.nowMsOverride = options.nowMs;

    if (options.recoveryIntervalMs && options.recoveryIntervalMs > 0) {
      const recoveryIntervalMs = options.recoveryIntervalMs;
      this.recoveryTimer = setInterval(() => {
        if (!this.closed) {
          void this.recoverExpiredReadyChecks().catch((err: unknown) => {
            if (options.onRecoveryError) {
              options.onRecoveryError(err);
            } else {
              const message = err instanceof Error ? err.message : String(err);
              console.error(
                `[RedisMatchmaking:PeriodicRecoveryError] intervalMs=${recoveryIntervalMs}: ${message}`
              );
            }
          });
        }
      }, recoveryIntervalMs);
      this.recoveryTimer.unref?.();
    }
  }

  public getRedisClient(): Redis {
    return this.redis;
  }

  public setReadyCheckTimeoutHandler(
    handler: (session: ReadyCheckSession, requeuedPlayers: string[]) => void
  ): void {
    this.timeoutHandler = handler;
  }

  private getClockArg(): string {
    return this.nowMsOverride ? String(Math.floor(this.nowMsOverride())) : '';
  }

  private scheduleTimer(matchId: string, delayMs: number): void {
    const existing = this.timers.get(matchId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(matchId);
    }
    if (this.closed) return;

    const timer = setTimeout(
      async () => {
        this.timers.delete(matchId);
        if (this.closed) return;
        try {
          await this.resolveExpiredCheck(matchId);
        } catch {
          // Ignore errors if Redis connection closed during shutdown
        }
      },
      Math.max(0, delayMs)
    );
    timer.unref?.();
    this.timers.set(matchId, timer);
  }

  public async joinQueue(params: {
    userId: string;
    displayName: string;
    gameSlug: string;
    requiredPlayers?: number;
  }): Promise<{ queued: boolean; match?: ReadyCheckSession; error?: string }> {
    const { userId, displayName, gameSlug } = params;
    const requiredPlayers = params.requiredPlayers ?? 2;

    const playerKey = `mm:player:${userId}`;
    const queueKey = `mm:queue:${gameSlug}`;
    const matchId = crypto.randomUUID();
    const joinedAtIso = new Date(
      this.nowMsOverride ? this.nowMsOverride() : Date.now()
    ).toISOString();

    const queuedPlayer: Omit<QueuedPlayer, 'joinedAt'> & { joinedAt: string } = {
      userId,
      displayName,
      gameSlug,
      joinedAt: joinedAtIso,
    };

    // Single atomic Lua script:
    // 1. Check duplicate queue/ready-check membership (mm:player:<userId>)
    // 2. Mark player queued and RPUSH onto FIFO queue
    // 3. If LLEN >= requiredPlayers, LPOP requiredPlayers, persist mm:session:<matchId>,
    //    register deadline in mm:deadlines ZSET, and transition all matched mm:player:* keys.
    const joinAndMatchScript = `
      local playerKey = KEYS[1]
      local queueKey = KEYS[2]
      local deadlinesKey = KEYS[3]
      local gameSlug = ARGV[1]
      local queuedJson = ARGV[2]
      local reqCount = tonumber(ARGV[3])
      local matchId = ARGV[4]
      local durationMs = tonumber(ARGV[5])
      local overrideNowMs = ARGV[6]
      ${LUA_READ_NOW_MS}

      if redis.call('EXISTS', playerKey) == 1 then
        return cjson.encode({ err = 'ALREADY_IN_QUEUE' })
      end

      redis.call('SET', playerKey, 'queue:' .. gameSlug, 'EX', 3600)
      redis.call('RPUSH', queueKey, queuedJson)

      local currentLen = redis.call('LLEN', queueKey)
      if currentLen < reqCount then
        return cjson.encode({ ok = true, matched = false })
      end

      local readyPlayers = {}
      for i = 1, reqCount do
        local rawItem = redis.call('LPOP', queueKey)
        if not rawItem then
          return cjson.encode({ ok = true, matched = false })
        end
        local item = cjson.decode(rawItem)
        table.insert(readyPlayers, {
          userId = item.userId,
          displayName = item.displayName,
          confirmed = false
        })
      end

      local deadlineMs = nowMs + durationMs
      local session = {
        matchId = matchId,
        gameSlug = gameSlug,
        players = readyPlayers,
        createdAtMs = nowMs,
        deadlineMs = deadlineMs,
        status = 'PENDING'
      }

      local sessionKey = 'mm:session:' .. matchId
      redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      redis.call('ZADD', deadlinesKey, deadlineMs, matchId)
      for _, p in ipairs(readyPlayers) do
        redis.call('SET', 'mm:player:' .. p.userId, 'ready:' .. matchId, 'EX', 60)
      end

      return cjson.encode({ ok = true, matched = true, session = session })
    `;

    const resRaw = (await this.redis.eval(
      joinAndMatchScript,
      3,
      playerKey,
      queueKey,
      DEADLINES_ZSET_KEY,
      gameSlug,
      JSON.stringify(queuedPlayer),
      String(requiredPlayers),
      matchId,
      String(READY_CHECK_DURATION_MS),
      this.getClockArg()
    )) as string;

    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      matched?: boolean;
      session?: ReadyCheckSession;
      err?: string;
    };

    if (parsed.err === 'ALREADY_IN_QUEUE') {
      return {
        queued: false,
        error: 'ALREADY_IN_QUEUE: Player is already waiting in a matchmaking queue',
      };
    }

    if (!parsed.matched || !parsed.session) {
      return { queued: true };
    }

    this.scheduleTimer(parsed.session.matchId, READY_CHECK_DURATION_MS);

    return {
      queued: true,
      match: parsed.session,
    };
  }

  public async leaveQueue(params: {
    userId: string;
  }): Promise<{ success: boolean; gameSlug?: string }> {
    const { userId } = params;
    const playerKey = `mm:player:${userId}`;

    const playerState = await this.redis.get(playerKey);
    if (!playerState || !playerState.startsWith('queue:')) {
      return { success: false };
    }

    const gameSlug = playerState.replace('queue:', '');
    const queueKey = `mm:queue:${gameSlug}`;

    const removeScript = `
      local queueKey = KEYS[1]
      local playerKey = KEYS[2]
      local targetUserId = ARGV[1]
      local stateVal = redis.call('GET', playerKey)
      if not stateVal or string.sub(stateVal, 1, 6) ~= 'queue:' then
        return 0
      end
      redis.call('DEL', playerKey)
      local items = redis.call('LRANGE', queueKey, 0, -1)
      for _, raw in ipairs(items) do
        local p = cjson.decode(raw)
        if p.userId == targetUserId then
          redis.call('LREM', queueKey, 1, raw)
          return 1
        end
      end
      return 0
    `;

    await this.redis.eval(removeScript, 2, queueKey, playerKey, userId);

    return { success: true, gameSlug };
  }

  public async confirmReady(params: { matchId: string; userId: string }): Promise<{
    session?: ReadyCheckSession;
    allReady: boolean;
    error?: string;
    errorCode?: ReadyCheckErrorCode;
  }> {
    const { matchId, userId } = params;
    const sessionKey = `mm:session:${matchId}`;

    const confirmScript = `
      local sessionKey = KEYS[1]
      local deadlinesKey = KEYS[2]
      local targetUserId = ARGV[1]
      local overrideNowMs = ARGV[2]
      ${LUA_READ_NOW_MS}

      local raw = redis.call('GET', sessionKey)
      if not raw then
        return cjson.encode({ err = 'READY_CHECK_NOT_FOUND' })
      end

      local session = cjson.decode(raw)

      local found = false
      local allReady = true
      for _, p in ipairs(session.players) do
        if p.userId == targetUserId then
          found = true
          p.confirmed = true
        end
        if not p.confirmed then
          allReady = false
        end
      end

      if not found then
        return cjson.encode({ err = 'NOT_PARTICIPANT' })
      end

      if session.status ~= 'PENDING' then
        return cjson.encode({ err = 'ALREADY_RESOLVED', session = session })
      end

      if nowMs >= tonumber(session.deadlineMs) then
        return cjson.encode({ err = 'READY_CHECK_EXPIRED', session = session })
      end

      if allReady then
        session.status = 'CONFIRMED'
        redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
        redis.call('ZREM', deadlinesKey, session.matchId)
        for _, p in ipairs(session.players) do
          redis.call('DEL', 'mm:player:' .. p.userId)
        end
      else
        redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      end

      return cjson.encode({ ok = true, allReady = allReady, session = session })
    `;

    const resRaw = (await this.redis.eval(
      confirmScript,
      2,
      sessionKey,
      DEADLINES_ZSET_KEY,
      userId,
      this.getClockArg()
    )) as string;
    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      allReady?: boolean;
      session?: ReadyCheckSession;
      err?: ReadyCheckErrorCode;
    };

    if (parsed.err === 'READY_CHECK_NOT_FOUND') {
      return {
        allReady: false,
        errorCode: 'READY_CHECK_NOT_FOUND',
        error: 'READY_CHECK_NOT_FOUND: Ready-check session expired or invalid',
      };
    }
    if (parsed.err === 'NOT_PARTICIPANT') {
      return {
        allReady: false,
        errorCode: 'NOT_PARTICIPANT',
        error: 'NOT_PARTICIPANT: User is not part of this ready check',
      };
    }
    if (parsed.err === 'ALREADY_RESOLVED' && parsed.session) {
      return {
        session: parsed.session,
        allReady: parsed.session.status === 'CONFIRMED',
        errorCode: 'ALREADY_RESOLVED',
        error: `INVALID_STATE: Ready check is in ${parsed.session.status} state`,
      };
    }
    if (parsed.err === 'READY_CHECK_EXPIRED' && parsed.session) {
      return {
        session: parsed.session,
        allReady: false,
        errorCode: 'READY_CHECK_EXPIRED',
        error: 'READY_CHECK_EXPIRED: Ready-check deadline has already passed',
      };
    }

    if (parsed.allReady) {
      const timer = this.timers.get(matchId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(matchId);
      }
    }

    return {
      session: parsed.session,
      allReady: Boolean(parsed.allReady),
    };
  }

  public async declineReady(params: { matchId: string; userId: string }): Promise<{
    session?: ReadyCheckSession;
    cancelled: boolean;
    requeuedPlayers: string[];
    error?: string;
    errorCode?: ReadyCheckErrorCode;
  }> {
    const { matchId, userId } = params;
    const sessionKey = `mm:session:${matchId}`;
    const joinedAtIso = new Date(
      this.nowMsOverride ? this.nowMsOverride() : Date.now()
    ).toISOString();

    const declineScript = `
      local sessionKey = KEYS[1]
      local deadlinesKey = KEYS[2]
      local declinerId = ARGV[1]
      local joinedAtIso = ARGV[2]
      local overrideNowMs = ARGV[3]
      ${LUA_READ_NOW_MS}

      local raw = redis.call('GET', sessionKey)
      if not raw then
        return cjson.encode({ err = 'READY_CHECK_NOT_FOUND' })
      end

      local session = cjson.decode(raw)

      -- 1. Verify requester is a participant BEFORE checking/mutating any state
      local isParticipant = false
      for _, p in ipairs(session.players) do
        if p.userId == declinerId then
          isParticipant = true
          break
        end
      end
      if not isParticipant then
        return cjson.encode({ err = 'NOT_PARTICIPANT' })
      end

      -- 2. Verify session is still PENDING
      if session.status ~= 'PENDING' then
        return cjson.encode({
          err = 'ALREADY_RESOLVED',
          cancelled = (session.status == 'CANCELLED'),
          session = session,
          requeued = {}
        })
      end

      -- 3. Enforce authoritative deadline
      if nowMs >= tonumber(session.deadlineMs) then
        return cjson.encode({
          err = 'READY_CHECK_EXPIRED',
          cancelled = false,
          session = session,
          requeued = {}
        })
      end

      -- 4. Transition session to CANCELLED, clear deadline, update queue states
      session.status = 'CANCELLED'
      session.cancelReason = 'DECLINED'
      session.declinedByUserId = declinerId
      redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      redis.call('ZREM', deadlinesKey, session.matchId)
      redis.call('DEL', 'mm:player:' .. declinerId)

      local queueKey = 'mm:queue:' .. session.gameSlug
      local toRequeue = {}
      local requeuedIds = {}
      for _, p in ipairs(session.players) do
        if p.userId ~= declinerId then
          table.insert(toRequeue, p)
          table.insert(requeuedIds, p.userId)
        end
      end

      -- LPUSH in reverse order so earlier players stay closer to the head (LPOP)
      for i = #toRequeue, 1, -1 do
        local p = toRequeue[i]
        local playerObj = cjson.encode({
          userId = p.userId,
          displayName = p.displayName,
          gameSlug = session.gameSlug,
          joinedAt = joinedAtIso
        })
        redis.call('LPUSH', queueKey, playerObj)
        redis.call('SET', 'mm:player:' .. p.userId, 'queue:' .. session.gameSlug, 'EX', 3600)
      end

      return cjson.encode({
        ok = true,
        cancelled = true,
        session = session,
        requeued = requeuedIds
      })
    `;

    const resRaw = (await this.redis.eval(
      declineScript,
      2,
      sessionKey,
      DEADLINES_ZSET_KEY,
      userId,
      joinedAtIso,
      this.getClockArg()
    )) as string;
    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      err?: ReadyCheckErrorCode;
      cancelled?: boolean;
      session?: ReadyCheckSession;
      requeued?: string[];
    };

    if (parsed.err === 'READY_CHECK_NOT_FOUND') {
      return {
        cancelled: false,
        requeuedPlayers: [],
        errorCode: 'READY_CHECK_NOT_FOUND',
        error: 'READY_CHECK_NOT_FOUND: Ready-check session expired or invalid',
      };
    }
    if (parsed.err === 'NOT_PARTICIPANT') {
      return {
        cancelled: false,
        requeuedPlayers: [],
        errorCode: 'NOT_PARTICIPANT',
        error: 'NOT_PARTICIPANT: User is not part of this ready check',
      };
    }
    if (parsed.err === 'ALREADY_RESOLVED') {
      return {
        session: parsed.session,
        cancelled: false,
        requeuedPlayers: [],
        errorCode: 'ALREADY_RESOLVED',
        error: `ALREADY_RESOLVED: Ready check is already ${parsed.session?.status || 'resolved'}`,
      };
    }
    if (parsed.err === 'READY_CHECK_EXPIRED') {
      return {
        session: parsed.session,
        cancelled: false,
        requeuedPlayers: [],
        errorCode: 'READY_CHECK_EXPIRED',
        error: 'READY_CHECK_EXPIRED: Ready-check deadline has already passed',
      };
    }

    const timer = this.timers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(matchId);
    }

    return {
      session: parsed.session,
      cancelled: Boolean(parsed.cancelled),
      requeuedPlayers: Array.isArray(parsed.requeued) ? parsed.requeued : [],
    };
  }

  public async resolveExpiredCheck(matchId: string): Promise<ReadyCheckSession | null> {
    const sessionKey = `mm:session:${matchId}`;
    const joinedAtIso = new Date(
      this.nowMsOverride ? this.nowMsOverride() : Date.now()
    ).toISOString();

    const expireScript = `
      local sessionKey = KEYS[1]
      local deadlinesKey = KEYS[2]
      local matchId = ARGV[1]
      local joinedAtIso = ARGV[2]
      local overrideNowMs = ARGV[3]
      ${LUA_READ_NOW_MS}

      local raw = redis.call('GET', sessionKey)
      if not raw then
        redis.call('ZREM', deadlinesKey, matchId)
        return nil
      end

      local session = cjson.decode(raw)
      if session.status ~= 'PENDING' then
        redis.call('ZREM', deadlinesKey, matchId)
        return cjson.encode({ alreadyResolved = true, session = session, requeued = {} })
      end

      -- Enforce authoritative deadline: never cancel a valid session before deadlineMs
      if nowMs < tonumber(session.deadlineMs) then
        return cjson.encode({ notExpiredYet = true, session = session })
      end

      session.status = 'CANCELLED'
      session.cancelReason = 'TIMEOUT'
      redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      redis.call('ZREM', deadlinesKey, matchId)

      local queueKey = 'mm:queue:' .. session.gameSlug
      local toRequeue = {}
      local requeuedIds = {}
      for _, p in ipairs(session.players) do
        if p.confirmed then
          table.insert(toRequeue, p)
          table.insert(requeuedIds, p.userId)
        else
          redis.call('DEL', 'mm:player:' .. p.userId)
        end
      end

      -- LPUSH in reverse order so earlier confirmed players preserve FIFO priority
      for i = #toRequeue, 1, -1 do
        local p = toRequeue[i]
        local playerObj = cjson.encode({
          userId = p.userId,
          displayName = p.displayName,
          gameSlug = session.gameSlug,
          joinedAt = joinedAtIso
        })
        redis.call('LPUSH', queueKey, playerObj)
        redis.call('SET', 'mm:player:' .. p.userId, 'queue:' .. session.gameSlug, 'EX', 3600)
      end

      return cjson.encode({ alreadyResolved = false, session = session, requeued = requeuedIds })
    `;

    const resRaw = (await this.redis.eval(
      expireScript,
      2,
      sessionKey,
      DEADLINES_ZSET_KEY,
      matchId,
      joinedAtIso,
      this.getClockArg()
    )) as string | null;
    if (!resRaw) return null;

    const parsed = JSON.parse(resRaw) as {
      alreadyResolved?: boolean;
      notExpiredYet?: boolean;
      session: ReadyCheckSession;
      requeued?: string[];
    };

    if (parsed.notExpiredYet) {
      return parsed.session;
    }

    const timer = this.timers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(matchId);
    }

    if (parsed.alreadyResolved) {
      return parsed.session;
    }

    const requeued = Array.isArray(parsed.requeued) ? parsed.requeued : [];

    if (this.timeoutHandler) {
      this.timeoutHandler(parsed.session, requeued);
    }

    return parsed.session;
  }

  /**
   * Recovers ready-check deadlines after an API/worker restart without extending or
   * resetting any session's original deadlineMs.
   */
  public async recoverExpiredReadyChecks(): Promise<{ expired: number; rescheduled: number }> {
    const nowMs = this.nowMsOverride ? Math.floor(this.nowMsOverride()) : Date.now();
    const dueMatchIds = await this.redis.zrangebyscore(DEADLINES_ZSET_KEY, 0, nowMs);

    let expired = 0;
    for (const matchId of dueMatchIds) {
      const res = await this.resolveExpiredCheck(matchId);
      if (res && res.status === 'CANCELLED' && res.cancelReason === 'TIMEOUT') {
        expired++;
      }
    }

    const upcoming = await this.redis.zrangebyscore(
      DEADLINES_ZSET_KEY,
      `(${nowMs}`,
      '+inf',
      'WITHSCORES'
    );
    let rescheduled = 0;
    for (let i = 0; i + 1 < upcoming.length; i += 2) {
      const matchId = upcoming[i]!;
      const deadlineMs = Number(upcoming[i + 1]);
      if (!this.timers.has(matchId) && Number.isFinite(deadlineMs)) {
        this.scheduleTimer(matchId, Math.max(0, deadlineMs - nowMs));
        rescheduled++;
      }
    }

    return { expired, rescheduled };
  }

  public async getQueueStatus(gameSlug: string): Promise<{
    gameSlug: string;
    playersInQueue: number;
    waitTimeSec: number;
  }> {
    const queueKey = `mm:queue:${gameSlug}`;
    const playersInQueue = await this.redis.llen(queueKey);
    const waitTimeSec = Math.max(5, playersInQueue * 10);
    return { gameSlug, playersInQueue, waitTimeSec };
  }

  public async getReadyCheck(matchId: string): Promise<ReadyCheckSession | null> {
    const raw = await this.redis.get(`mm:session:${matchId}`);
    return raw ? JSON.parse(raw) : null;
  }

  public clear(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  public async close(): Promise<void> {
    this.closed = true;
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    this.clear();
    if (this.ownsClient) {
      await this.redis.quit().catch(() => {});
    }
  }
}
