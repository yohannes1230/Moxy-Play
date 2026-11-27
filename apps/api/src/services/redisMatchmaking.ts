import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import type {
  IMatchmakingService,
  QueuedPlayer,
  ReadyCheckPlayer,
  ReadyCheckSession,
} from './matchmaking.js';

export const READY_CHECK_DURATION_MS = 5000;

export class RedisMatchmakingService implements IMatchmakingService {
  private readonly redis: Redis;
  private readonly ownsClient: boolean;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private closed = false;
  private timeoutHandler?: (session: ReadyCheckSession, requeuedPlayers: string[]) => void;

  constructor(redisOrUrl: Redis | string) {
    if (typeof redisOrUrl === 'string') {
      this.redis = new Redis(redisOrUrl, { maxRetriesPerRequest: null });
      this.ownsClient = true;
    } else {
      this.redis = redisOrUrl;
      this.ownsClient = false;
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

    // 1. Duplicate queue prevention: atomically set player key with NX
    // If key exists, player is already queued or in a ready-check session
    const setOk = await this.redis.set(playerKey, `queue:${gameSlug}`, 'EX', 3600, 'NX');
    if (!setOk) {
      return {
        queued: false,
        error: 'ALREADY_IN_QUEUE: Player is already waiting in a matchmaking queue',
      };
    }

    const queuedPlayer: QueuedPlayer = {
      userId,
      displayName,
      gameSlug,
      joinedAt: new Date(),
    };

    // 2. Push player to the FIFO list
    await this.redis.rpush(queueKey, JSON.stringify(queuedPlayer));

    // 3. Atomically check and pop requiredPlayers via Lua script
    const matchScript = `
      local queueKey = KEYS[1]
      local reqCount = tonumber(ARGV[1])
      local currentLen = redis.call('LLEN', queueKey)
      if currentLen >= reqCount then
        local matched = {}
        for i = 1, reqCount do
          local item = redis.call('LPOP', queueKey)
          table.insert(matched, item)
        end
        return matched
      else
        return nil
      end
    `;

    const matchedRaw = (await this.redis.eval(matchScript, 1, queueKey, requiredPlayers)) as
      string[] | null;

    if (!matchedRaw || matchedRaw.length < requiredPlayers) {
      // Not enough players yet, safely in queue
      return { queued: true };
    }

    // 4. Form ReadyCheckSession
    const matchedPlayers: QueuedPlayer[] = matchedRaw.map((r) => JSON.parse(r));
    const matchId = crypto.randomUUID();
    const now = Date.now();
    const deadlineMs = now + READY_CHECK_DURATION_MS;

    const readyCheckPlayers: ReadyCheckPlayer[] = matchedPlayers.map((p) => ({
      userId: p.userId,
      displayName: p.displayName,
      confirmed: false,
    }));

    const session: ReadyCheckSession = {
      matchId,
      gameSlug,
      players: readyCheckPlayers,
      createdAtMs: now,
      deadlineMs,
      status: 'PENDING',
    };

    // 5. Store session in Redis and update each player's status to ready:${matchId}
    const sessionKey = `mm:session:${matchId}`;
    const multi = this.redis.multi();
    multi.set(sessionKey, JSON.stringify(session), 'EX', 60);
    for (const p of matchedPlayers) {
      multi.set(`mm:player:${p.userId}`, `ready:${matchId}`, 'EX', 60);
    }
    await multi.exec();

    // 6. Schedule authoritative 5-second deadline
    const timer = setTimeout(async () => {
      if (this.closed) return;
      try {
        await this.resolveExpiredCheck(matchId);
      } catch {
        // Ignore errors if Redis connection closed during shutdown
      }
    }, READY_CHECK_DURATION_MS);
    this.timers.set(matchId, timer);

    return {
      queued: true,
      match: session,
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

    // Atomically remove from queue and delete player key
    const removeScript = `
      local queueKey = KEYS[1]
      local playerKey = KEYS[2]
      local targetUserId = ARGV[1]
      redis.call('DEL', playerKey)
      local items = redis.call('LRANGE', queueKey, 0, -1)
      for i, raw in ipairs(items) do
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

  public async confirmReady(params: {
    matchId: string;
    userId: string;
  }): Promise<{ session?: ReadyCheckSession; allReady: boolean; error?: string }> {
    const { matchId, userId } = params;
    const sessionKey = `mm:session:${matchId}`;

    const confirmScript = `
      local sessionKey = KEYS[1]
      local targetUserId = ARGV[1]
      local raw = redis.call('GET', sessionKey)
      if not raw then
        return cjson.encode({ err = 'READY_CHECK_NOT_FOUND' })
      end

      local session = cjson.decode(raw)
      if session.status ~= 'PENDING' then
        return cjson.encode({ err = 'INVALID_STATE', session = session })
      end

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

      if allReady then
        session.status = 'CONFIRMED'
        redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
        for _, p in ipairs(session.players) do
          redis.call('DEL', 'mm:player:' .. p.userId)
        end
      else
        redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      end

      return cjson.encode({ ok = true, allReady = allReady, session = session })
    `;

    const resRaw = (await this.redis.eval(confirmScript, 1, sessionKey, userId)) as string;
    const parsed = JSON.parse(resRaw) as {
      ok?: boolean;
      allReady?: boolean;
      session?: ReadyCheckSession;
      err?: string;
    };

    if (parsed.err === 'READY_CHECK_NOT_FOUND') {
      return {
        allReady: false,
        error: 'READY_CHECK_NOT_FOUND: Ready-check session expired or invalid',
      };
    }
    if (parsed.err === 'INVALID_STATE' && parsed.session) {
      return {
        session: parsed.session,
        allReady: parsed.session.status === 'CONFIRMED',
        error: `INVALID_STATE: Ready check is in ${parsed.session.status} state`,
      };
    }
    if (parsed.err === 'NOT_PARTICIPANT') {
      return { allReady: false, error: 'NOT_PARTICIPANT: User is not part of this ready check' };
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
  }> {
    const { matchId, userId } = params;
    const sessionKey = `mm:session:${matchId}`;
    const joinedAtIso = new Date().toISOString();

    const declineScript = `
      local sessionKey = KEYS[1]
      local declinerId = ARGV[1]
      local joinedAtIso = ARGV[2]
      local raw = redis.call('GET', sessionKey)
      if not raw then
        return cjson.encode({ err = 'READY_CHECK_NOT_FOUND' })
      end

      local session = cjson.decode(raw)
      if session.status ~= 'PENDING' then
        return cjson.encode({
          ok = true,
          alreadyResolved = true,
          cancelled = (session.status == 'CANCELLED'),
          session = session,
          requeued = {}
        })
      end

      session.status = 'CANCELLED'
      session.cancelReason = 'DECLINED'
      session.declinedByUserId = declinerId
      redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)
      redis.call('DEL', 'mm:player:' .. declinerId)

      local queueKey = 'mm:queue:' .. session.gameSlug
      local requeued = {}
      for _, p in ipairs(session.players) do
        if p.userId ~= declinerId then
          table.insert(requeued, p.userId)
          local playerObj = cjson.encode({
            userId = p.userId,
            displayName = p.displayName,
            gameSlug = session.gameSlug,
            joinedAt = joinedAtIso
          })
          redis.call('LPUSH', queueKey, playerObj)
          redis.call('SET', 'mm:player:' .. p.userId, 'queue:' .. session.gameSlug, 'EX', 3600)
        end
      end

      return cjson.encode({
        ok = true,
        alreadyResolved = false,
        cancelled = true,
        session = session,
        requeued = requeued
      })
    `;

    const resRaw = (await this.redis.eval(
      declineScript,
      1,
      sessionKey,
      userId,
      joinedAtIso
    )) as string;
    const parsed = JSON.parse(resRaw) as {
      err?: string;
      alreadyResolved?: boolean;
      cancelled?: boolean;
      session?: ReadyCheckSession;
      requeued?: string[];
    };

    if (parsed.err === 'READY_CHECK_NOT_FOUND') {
      return {
        cancelled: false,
        requeuedPlayers: [],
        error: 'READY_CHECK_NOT_FOUND: Ready-check session expired or invalid',
      };
    }

    if (!parsed.alreadyResolved) {
      const timer = this.timers.get(matchId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(matchId);
      }
    }

    return {
      session: parsed.session,
      cancelled: Boolean(parsed.cancelled),
      requeuedPlayers: Array.isArray(parsed.requeued) ? parsed.requeued : [],
    };
  }

  public async resolveExpiredCheck(matchId: string): Promise<ReadyCheckSession | null> {
    const sessionKey = `mm:session:${matchId}`;
    const joinedAtIso = new Date().toISOString();

    const expireScript = `
      local sessionKey = KEYS[1]
      local joinedAtIso = ARGV[1]
      local raw = redis.call('GET', sessionKey)
      if not raw then
        return nil
      end

      local session = cjson.decode(raw)
      if session.status ~= 'PENDING' then
        return cjson.encode({ alreadyResolved = true, session = session, requeued = {} })
      end

      session.status = 'CANCELLED'
      session.cancelReason = 'TIMEOUT'
      redis.call('SET', sessionKey, cjson.encode(session), 'EX', 60)

      local queueKey = 'mm:queue:' .. session.gameSlug
      local requeued = {}
      for _, p in ipairs(session.players) do
        if p.confirmed then
          table.insert(requeued, p.userId)
          local playerObj = cjson.encode({
            userId = p.userId,
            displayName = p.displayName,
            gameSlug = session.gameSlug,
            joinedAt = joinedAtIso
          })
          redis.call('LPUSH', queueKey, playerObj)
          redis.call('SET', 'mm:player:' .. p.userId, 'queue:' .. session.gameSlug, 'EX', 3600)
        else
          redis.call('DEL', 'mm:player:' .. p.userId)
        end
      end

      return cjson.encode({ alreadyResolved = false, session = session, requeued = requeued })
    `;

    const resRaw = (await this.redis.eval(expireScript, 1, sessionKey, joinedAtIso)) as
      string | null;
    if (!resRaw) return null;

    const parsed = JSON.parse(resRaw) as {
      alreadyResolved: boolean;
      session: ReadyCheckSession;
      requeued?: string[];
    };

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
    this.clear();
    if (this.ownsClient) {
      await this.redis.quit();
    }
  }
}
