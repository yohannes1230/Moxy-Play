import type { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string): Promise<RateLimitResult>;
}

/**
 * Fixed-window rate limiter backed by Redis when available, with an in-memory
 * fallback for isolated unit tests. Uses zero external dependencies.
 */
export function createRateLimiter(options: {
  redis?: Redis | null;
  windowMs: number;
  maxAttempts: number;
  prefix: string;
}): RateLimiter {
  const { redis, windowMs, maxAttempts, prefix } = options;
  const memoryBuckets = new Map<string, { count: number; resetAtMs: number }>();

  return {
    async consume(key: string): Promise<RateLimitResult> {
      const fullKey = `rl:${prefix}:${key}`;
      if (redis && redis.status === 'ready') {
        const script = `
          local current = redis.call('INCR', KEYS[1])
          if current == 1 then
            redis.call('PEXPIRE', KEYS[1], ARGV[1])
          end
          local ttl = redis.call('PTTL', KEYS[1])
          return { current, ttl }
        `;
        const res = (await redis.eval(script, 1, fullKey, windowMs)) as [number, number];
        const count = Number(res[0] || 1);
        const ttlMs = Math.max(0, Number(res[1] || windowMs));
        return {
          allowed: count <= maxAttempts,
          remaining: Math.max(0, maxAttempts - count),
          retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
        };
      }

      const now = Date.now();
      const existing = memoryBuckets.get(fullKey);
      if (!existing || existing.resetAtMs <= now) {
        memoryBuckets.set(fullKey, { count: 1, resetAtMs: now + windowMs });
        if (memoryBuckets.size > 10_000) {
          for (const [k, v] of memoryBuckets.entries()) {
            if (v.resetAtMs <= now) memoryBuckets.delete(k);
          }
        }
        return {
          allowed: true,
          remaining: Math.max(0, maxAttempts - 1),
          retryAfterSeconds: Math.ceil(windowMs / 1000),
        };
      }

      existing.count += 1;
      return {
        allowed: existing.count <= maxAttempts,
        remaining: Math.max(0, maxAttempts - existing.count),
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
      };
    },
  };
}
