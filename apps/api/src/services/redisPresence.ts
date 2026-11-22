import { Redis } from 'ioredis';
import type { IPresenceService, PlayerPresence } from './presence.js';

export const GRACE_PERIOD_MS = 60000; // 60 seconds grace period for network dropouts

export class RedisPresenceService implements IPresenceService {
  private readonly redis: Redis;
  private readonly ownsClient: boolean;
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();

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

  public async registerConnection(userId: string, socketId: string): Promise<void> {
    // 1. Cancel in-memory grace period timer if running
    const existingTimer = this.graceTimers.get(userId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.graceTimers.delete(userId);
    }

    const now = new Date();
    const playerKey = `presence:player:${userId}`;
    const socketsKey = `presence:user_sockets:${userId}`;
    const socketUserKey = `presence:socket_user:${socketId}`;

    // 2. Add socketId to set and store presence hash atomically
    const multi = this.redis.multi();
    multi.sadd(socketsKey, socketId);
    multi.expire(socketsKey, 86400); // 24h safety TTL
    multi.set(socketUserKey, userId, 'EX', 86400);

    multi.hset(playerKey, {
      userId,
      socketId, // Primary or latest socket
      status: 'ONLINE',
      connectedAt: now.toISOString(),
    });
    multi.hdel(playerKey, 'disconnectedAt', 'graceExpiresAt');
    multi.expire(playerKey, 86400);

    await multi.exec();
  }

  public async registerDisconnection(
    userId: string,
    socketId: string,
    onGracePeriodExpired?: (userId: string) => void | Promise<void>
  ): Promise<void> {
    const playerKey = `presence:player:${userId}`;
    const socketsKey = `presence:user_sockets:${userId}`;
    const socketUserKey = `presence:socket_user:${socketId}`;

    // 1. Remove socket from set and remove socket_user mapping
    const multi = this.redis.multi();
    multi.srem(socketsKey, socketId);
    multi.del(socketUserKey);
    await multi.exec();

    // 2. Check if the user has any other active sockets
    const remainingSockets = await this.redis.scard(socketsKey);
    if (remainingSockets > 0) {
      // User has other active sockets, remain ONLINE with another socketId
      const otherSocket = await this.redis.srandmember(socketsKey);
      if (otherSocket) {
        await this.redis.hset(playerKey, 'socketId', otherSocket);
      }
      return;
    }

    // 3. User has 0 active sockets: enter DISCONNECTED state with 60-second grace period
    const now = new Date();
    const graceExpiresAt = new Date(now.getTime() + GRACE_PERIOD_MS);

    await this.redis.hset(playerKey, {
      status: 'DISCONNECTED',
      disconnectedAt: now.toISOString(),
      graceExpiresAt: graceExpiresAt.toISOString(),
    });

    // 4. In-memory timer for the 60-second grace period
    const timer = setTimeout(async () => {
      this.graceTimers.delete(userId);
      const presence = await this.getPlayerPresence(userId);
      if (presence && presence.status === 'DISCONNECTED') {
        // Expired grace period: clean up presence records
        await this.redis.del(playerKey, socketsKey);
        if (onGracePeriodExpired) {
          try {
            await onGracePeriodExpired(userId);
          } catch (err) {
            console.error(`[RedisPresence] Error in onGracePeriodExpired for user ${userId}:`, err);
          }
        }
      }
    }, GRACE_PERIOD_MS);

    this.graceTimers.set(userId, timer);
  }

  public async isPlayerOnline(userId: string): Promise<boolean> {
    const status = await this.redis.hget(`presence:player:${userId}`, 'status');
    return status === 'ONLINE';
  }

  public async getPlayerPresence(userId: string): Promise<PlayerPresence | null> {
    const raw = await this.redis.hgetall(`presence:player:${userId}`);
    if (!raw || !raw.userId || !raw.status || !raw.socketId || !raw.connectedAt) {
      return null;
    }

    // Check if grace period already expired based on timestamp (e.g. after server restart)
    if (raw.status === 'DISCONNECTED' && raw.graceExpiresAt) {
      const expiresAt = new Date(raw.graceExpiresAt).getTime();
      if (Date.now() > expiresAt) {
        // Expired: cleanup
        await this.redis.del(`presence:player:${userId}`, `presence:user_sockets:${userId}`);
        return null;
      }
    }

    return {
      userId: raw.userId,
      socketId: raw.socketId,
      status: raw.status as 'ONLINE' | 'DISCONNECTED',
      connectedAt: new Date(raw.connectedAt),
      disconnectedAt: raw.disconnectedAt ? new Date(raw.disconnectedAt) : undefined,
      graceExpiresAt: raw.graceExpiresAt ? new Date(raw.graceExpiresAt) : undefined,
    };
  }

  public clear(): void {
    for (const timer of this.graceTimers.values()) {
      clearTimeout(timer);
    }
    this.graceTimers.clear();
  }

  public async close(): Promise<void> {
    this.clear();
    if (this.ownsClient) {
      await this.redis.quit();
    }
  }
}
