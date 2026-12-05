import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { loadEnv } from '@moxy-play/config';
import { devMockAuthQuerySchema } from '@moxy-play/validation';
import {
  type IPlayerRepository,
  type IAuthSessionRepository,
  InMemoryPlayerRepository,
  InMemoryAuthSessionRepository,
  toPlayerProfileDto,
} from '@moxy-play/shared';
import { createRateLimiter } from '../utils/rateLimiter.js';

export const telegramUserSchema = z.object({
  id: z.number().int().positive({ message: 'User ID must be a positive integer' }),
  first_name: z.string().min(1, { message: 'first_name must be non-empty' }),
  last_name: z.string().optional(),
  username: z.string().optional(),
  language_code: z.string().optional(),
  photo_url: z.string().optional(),
});

export type TelegramUserData = z.infer<typeof telegramUserSchema>;

export function validateTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 300
): { valid: boolean; user?: TelegramUserData; error?: string } {
  try {
    if (!initData || typeof initData !== 'string') {
      return { valid: false, error: 'initData must be a non-empty string' };
    }

    const params = new URLSearchParams(initData);

    // 1. Guard against duplicate parameters across every parameter name
    const seenKeys = new Set<string>();
    for (const key of params.keys()) {
      if (seenKeys.has(key)) {
        return { valid: false, error: `Duplicate ${key} parameter detected in initData` };
      }
      seenKeys.add(key);
    }

    const hash = params.get('hash');
    if (!hash) {
      return { valid: false, error: 'Missing hash in initData' };
    }

    const authDateStr = params.get('auth_date');
    if (!authDateStr) {
      return { valid: false, error: 'Missing auth_date in initData' };
    }

    // 2. Strict integer validation for auth_date
    if (!/^\d+$/.test(authDateStr)) {
      return { valid: false, error: 'auth_date must be an integer Unix timestamp' };
    }

    const authDate = parseInt(authDateStr, 10);
    const now = Math.floor(Date.now() / 1000);

    // 3. Reject future-dated authentication data (allowing max 30s clock drift)
    if (authDate > now + 30) {
      return { valid: false, error: 'auth_date is in the future' };
    }

    // 4. Reject expired authentication data
    if (now - authDate > maxAgeSeconds) {
      return { valid: false, error: 'initData has expired (exceeds freshness window)' };
    }

    // 5. Build data-check-string (all keys sorted alphabetically except hash)
    const pairs: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') {
        pairs.push(`${key}=${value}`);
      }
    });
    pairs.sort();
    const dataCheckString = pairs.join('\n');

    // 6. Cryptographic HMAC-SHA256 signature verification
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    const calculatedBuffer = Buffer.from(calculatedHash, 'utf8');
    const providedBuffer = Buffer.from(hash, 'utf8');

    if (calculatedBuffer.length !== providedBuffer.length) {
      return { valid: false, error: 'Invalid hash length' };
    }

    const isMatch = crypto.timingSafeEqual(calculatedBuffer, providedBuffer);
    if (!isMatch) {
      return { valid: false, error: 'Hash verification failed' };
    }

    // 7. Parse and validate Telegram user object
    const userRaw = params.get('user');
    if (!userRaw) {
      return { valid: false, error: 'Missing user in initData' };
    }

    let parsedUserJson: unknown;
    try {
      parsedUserJson = JSON.parse(userRaw);
    } catch {
      return { valid: false, error: 'Malformed user JSON in initData' };
    }

    const userValidation = telegramUserSchema.safeParse(parsedUserJson);
    if (!userValidation.success) {
      const issueMsg = userValidation.error.issues.map((i) => i.message).join(', ');
      return { valid: false, error: `Invalid or incomplete user object in initData: ${issueMsg}` };
    }

    return { valid: true, user: userValidation.data };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Unknown validation error' };
  }
}

const refreshBodySchema = z.object({
  refreshToken: z.string().min(16).max(256),
});

const logoutBodySchema = z.object({
  refreshToken: z.string().min(16).max(256).optional(),
  revokeAll: z.boolean().optional(),
});

export const authRoutes: FastifyPluginAsync<{
  playerRepo?: IPlayerRepository;
  authSessionRepo?: IAuthSessionRepository;
}> = async (fastify, options) => {
  const env = loadEnv();
  const repo = options.playerRepo || fastify.playerRepo || new InMemoryPlayerRepository();
  const sessionRepo =
    options.authSessionRepo ||
    (fastify as { authSessionRepo?: IAuthSessionRepository }).authSessionRepo ||
    new InMemoryAuthSessionRepository();
  const authRateLimiter = createRateLimiter({
    redis: (fastify as { rateLimitRedis?: import('ioredis').Redis | null }).rateLimitRedis ?? null,
    windowMs: 60_000,
    maxAttempts: 20,
    prefix: 'auth_session',
  });

  function signAccessToken(
    player: { id: string; telegramUsername: string | null; displayName: string; status: string },
    isDevMock = false
  ): string {
    return jwt.sign(
      {
        sub: player.id,
        username: player.telegramUsername,
        displayName: player.displayName,
        status: player.status,
        ...(isDevMock ? { isDevMock: true } : {}),
      },
      env.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: env.SESSION_EXPIRY_SECONDS,
      }
    );
  }

  // POST /api/v1/auth/telegram
  fastify.post<{ Body: { initData?: string } }>('/telegram', async (request, reply) => {
    const rate = await authRateLimiter.consume(`telegram:${request.ip || 'unknown'}`);
    if (!rate.allowed) {
      return reply
        .header('Retry-After', String(rate.retryAfterSeconds))
        .status(429)
        .send({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many authentication attempts. Please try again shortly.',
          },
        });
    }

    let initData = request.body?.initData;

    // Also accept Bearer token in Authorization header
    if (!initData) {
      const authHeader = request.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        initData = authHeader.slice(7);
      }
    }

    if (!initData) {
      return reply.status(400).send({
        error: {
          code: 'AUTH_MISSING_INIT_DATA',
          message: 'Telegram initData must be provided in body or Authorization header',
        },
      });
    }

    const validation = validateTelegramInitData(initData, env.TELEGRAM_BOT_TOKEN);
    if (!validation.valid || !validation.user) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_INVALID_CREDENTIALS',
          message: validation.error || 'Invalid Telegram authentication payload',
        },
      });
    }

    // Bootstrap or retrieve persistent player account in database
    const { player, isNew } = await repo.bootstrapPlayer(validation.user);
    const token = signAccessToken(player, false);
    const { refreshToken } = await sessionRepo.createSession({ userId: player.id });

    return reply.status(200).send({
      token,
      refreshToken,
      expiresIn: env.SESSION_EXPIRY_SECONDS,
      user: toPlayerProfileDto(player),
      isNew,
    });
  });

  // POST /api/v1/auth/refresh — Rotate single-use refresh token and issue fresh session JWT
  fastify.post('/refresh', async (request, reply) => {
    const rate = await authRateLimiter.consume(`refresh:${request.ip || 'unknown'}`);
    if (!rate.allowed) {
      return reply
        .header('Retry-After', String(rate.retryAfterSeconds))
        .status(429)
        .send({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many refresh attempts. Please try again shortly.',
          },
        });
    }

    const parsed = refreshBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid refreshToken is required',
        },
      });
    }

    const rotated = await sessionRepo.rotateSession({
      refreshToken: parsed.data.refreshToken,
    });

    if (!rotated.success || !rotated.userId || !rotated.newRefreshToken) {
      const code =
        rotated.errorCode === 'TOKEN_REUSED'
          ? 'AUTH_REFRESH_REUSE_DETECTED'
          : rotated.errorCode === 'SESSION_EXPIRED'
            ? 'AUTH_SESSION_EXPIRED'
            : rotated.errorCode === 'SESSION_REVOKED'
              ? 'AUTH_SESSION_REVOKED'
              : 'AUTH_INVALID_REFRESH_TOKEN';
      return reply.status(401).send({
        error: {
          code,
          message: 'Session refresh failed; please re-authenticate',
        },
      });
    }

    const player = await repo.findById(rotated.userId);
    if (!player || ['SUSPENDED', 'DELETION_PENDING', 'DELETED'].includes(player.status)) {
      await sessionRepo.revokeAllUserSessions(rotated.userId);
      return reply.status(403).send({
        error: {
          code: 'ACCOUNT_RESTRICTED',
          message: 'Account is not eligible for session refresh',
        },
      });
    }

    const token = signAccessToken(player, false);
    return reply.status(200).send({
      token,
      refreshToken: rotated.newRefreshToken,
      expiresIn: env.SESSION_EXPIRY_SECONDS,
      user: toPlayerProfileDto(player),
    });
  });

  // POST /api/v1/auth/logout — Revoke current refresh token family or all user sessions
  fastify.post('/logout', async (request, reply) => {
    const rate = await authRateLimiter.consume(`logout:${request.ip || 'unknown'}`);
    if (!rate.allowed) {
      return reply
        .header('Retry-After', String(rate.retryAfterSeconds))
        .status(429)
        .send({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many logout attempts. Please try again shortly.',
          },
        });
    }

    const parsed = logoutBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid logout request',
        },
      });
    }

    let revoked = false;
    if (parsed.data.refreshToken) {
      revoked = await sessionRepo.revokeSessionByRefreshToken(parsed.data.refreshToken);
    }

    const authHeader = request.headers.authorization;
    if (parsed.data.revokeAll && authHeader?.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(authHeader.slice(7).trim(), env.JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: 'moxy-play-api',
          audience: 'moxy-play-client',
        }) as { sub?: string };
        if (decoded.sub) {
          await sessionRepo.revokeAllUserSessions(decoded.sub);
          revoked = true;
        }
      } catch {
        // Ignore expired/invalid access token when revoking by refresh token
      }
    }

    return reply.status(200).send({ success: true, revoked });
  });

  // POST /api/v1/auth/dev-mock
  // FATAL SECURITY GUARD: Must be completely blocked in production!
  fastify.post('/dev-mock', async (request, reply) => {
    if (env.NODE_ENV !== 'development' || !env.ENABLE_DEV_MOCK_AUTH) {
      return reply.status(404).send({
        error: {
          code: 'NOT_FOUND',
          message: 'Route not available in this environment',
        },
      });
    }

    const parseResult = devMockAuthQuerySchema.safeParse(request.query);
    const mockUserIndex = parseResult.success ? parseResult.data.mockUser : 1;

    const mockTelegramUsers = [
      { id: 10001, first_name: 'Test Player 1', username: 'test_player_1' },
      { id: 10002, first_name: 'Test Player 2', username: 'test_player_2' },
      { id: 10003, first_name: 'Test Player 3', username: 'test_player_3' },
      { id: 10004, first_name: 'Test Player 4', username: 'test_player_4' },
    ];

    const selectedTelegramUser = mockTelegramUsers[mockUserIndex - 1] ?? mockTelegramUsers[0]!;

    const { player, isNew } = await repo.bootstrapPlayer(selectedTelegramUser);
    const token = signAccessToken(player, true);
    const { refreshToken } = await sessionRepo.createSession({ userId: player.id });

    return reply.status(200).send({
      token,
      refreshToken,
      expiresIn: env.SESSION_EXPIRY_SECONDS,
      user: toPlayerProfileDto(player),
      isNew,
      isDevMock: true,
    });
  });
};
