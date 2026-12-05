import fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { loadEnv, parseTrustProxy } from '@moxy-play/config';
import { Redis } from 'ioredis';
import {
  type IPlayerRepository,
  type IRoomRepository,
  type IMatchRepository,
  type IAuthSessionRepository,
  type IMatchTimerScheduler,
  PostgresPlayerRepository,
  InMemoryPlayerRepository,
  PostgresRoomRepository,
  InMemoryRoomRepository,
  PostgresMatchRepository,
  InMemoryMatchRepository,
  PostgresAuthSessionRepository,
  InMemoryAuthSessionRepository,
  ensureCanonicalGames,
  postgres,
} from '@moxy-play/shared';
import { healthRoutes, type ReadinessChecker } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { playerRoutes, lobbyRoutes, gamesRoutes } from './routes/players.js';
import { roomRoutes } from './routes/rooms.js';
import { createAuthHooks } from './middleware/auth.js';
import { setupSocketIO } from './socket/index.js';
import { type IMatchmakingService, InMemoryMatchmakingService } from './services/matchmaking.js';
import { RedisMatchmakingService } from './services/redisMatchmaking.js';
import { type IPresenceService, InMemoryPresenceService } from './services/presence.js';
import { RedisPresenceService } from './services/redisPresence.js';
import { BullMQMatchTimerScheduler } from './services/timerScheduler.js';

export interface BuildServerOptions {
  playerRepo?: IPlayerRepository;
  roomRepo?: IRoomRepository;
  matchRepo?: IMatchRepository;
  authSessionRepo?: IAuthSessionRepository;
  matchmakingService?: IMatchmakingService;
  presenceService?: IPresenceService;
  timerScheduler?: IMatchTimerScheduler;
  matchEventSubscriber?: Redis;
}

export async function buildServer(options: BuildServerOptions = {}) {
  const env = loadEnv();

  // Fail safely in production if DATABASE_URL is missing
  if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
    throw new Error('PRODUCTION_DATABASE_REQUIRED: DATABASE_URL must be configured in production');
  }

  const usesDatabase =
    Boolean(env.DATABASE_URL) &&
    (!options.playerRepo || options.playerRepo instanceof PostgresPlayerRepository) &&
    (!options.roomRepo || options.roomRepo instanceof PostgresRoomRepository) &&
    (!options.matchRepo || options.matchRepo instanceof PostgresMatchRepository);

  // Ensure canonical games exist in PostgreSQL before accepting requests
  if (usesDatabase && env.DATABASE_URL) {
    try {
      await ensureCanonicalGames(env.DATABASE_URL);
    } catch (err) {
      if (env.NODE_ENV === 'production') {
        throw new Error(
          `DATABASE_INIT_FAILED: Failed to seed canonical games in production: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }
  }

  const trustProxy = parseTrustProxy(env.TRUST_PROXY);
  const app = fastify({
    trustProxy,
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers["x-telegram-bot-api-secret-token"]',
          '*.token',
          '*.refreshToken',
          '*.initData',
        ],
        censor: '[REDACTED]',
      },
    },
  });

  await app.register(sensible);

  // Security headers compatible with Telegram Mini App WebView
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Permitted-Cross-Domain-Policies', 'none');
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org"
    );
    if (env.NODE_ENV === 'production' && env.WEB_APP_URL.startsWith('https://')) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  const ownedRateLimitRedis =
    env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
      : null;
  if (ownedRateLimitRedis) {
    ownedRateLimitRedis.on('error', (err) => {
      app.log.warn({ err: err.message }, 'Rate-limit Redis connection warning');
    });
  }
  app.decorate('rateLimitRedis', ownedRateLimitRedis);

  // Initialize Repositories and Services
  const playerRepo =
    options.playerRepo ||
    (env.DATABASE_URL
      ? new PostgresPlayerRepository(env.DATABASE_URL)
      : new InMemoryPlayerRepository());

  const roomRepo =
    options.roomRepo ||
    (env.DATABASE_URL
      ? new PostgresRoomRepository(env.DATABASE_URL)
      : new InMemoryRoomRepository());

  const matchRepo =
    options.matchRepo ||
    (env.DATABASE_URL
      ? new PostgresMatchRepository(env.DATABASE_URL)
      : new InMemoryMatchRepository());

  const usePostgresAuthSessions =
    !options.authSessionRepo &&
    Boolean(env.DATABASE_URL) &&
    (!options.playerRepo || options.playerRepo instanceof PostgresPlayerRepository);
  const ownedAuthPgClient = usePostgresAuthSessions
    ? postgres(env.DATABASE_URL!, { max: 5 })
    : null;
  const authSessionRepo =
    options.authSessionRepo ||
    (ownedAuthPgClient
      ? new PostgresAuthSessionRepository(ownedAuthPgClient)
      : new InMemoryAuthSessionRepository());

  const ownedMatchmakingService =
    !options.matchmakingService && env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new RedisMatchmakingService(env.REDIS_URL, {
          recoveryIntervalMs: 5000,
          onRecoveryError: (err) => {
            app.log.error(
              {
                err:
                  err instanceof Error
                    ? { name: err.name, message: err.message }
                    : { message: String(err) },
                recoveryIntervalMs: 5000,
              },
              'Matchmaking periodic ready-check recovery failed'
            );
          },
        })
      : undefined;
  const matchmakingService =
    options.matchmakingService || ownedMatchmakingService || new InMemoryMatchmakingService();

  const ownedPresenceService =
    !options.presenceService && env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new RedisPresenceService(env.REDIS_URL)
      : undefined;
  const presenceService =
    options.presenceService || ownedPresenceService || new InMemoryPresenceService();

  app.decorate('playerRepo', playerRepo);
  app.decorate('roomRepo', roomRepo);
  app.decorate('matchRepo', matchRepo);
  app.decorate('authSessionRepo', authSessionRepo);

  // Attach Authentication and Authorization Hooks
  const { authenticate, requireActivePlayer } = createAuthHooks({
    jwtSecret: env.JWT_SECRET,
    nodeEnv: env.NODE_ENV,
  });

  app.decorate('authenticate', authenticate);
  app.decorate('requireActivePlayer', requireActivePlayer);

  // Production CORS Hardening: No wildcard allowed when credentials are true
  const allowedOrigins =
    env.CORS_ORIGIN === '*'
      ? env.NODE_ENV === 'production'
        ? false
        : true
      : env.CORS_ORIGIN.split(',').map((o) => o.trim());

  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });

  let totalHttpRequests = 0;
  let totalHttpErrors = 0;
  app.addHook('onResponse', async (_request, reply) => {
    totalHttpRequests += 1;
    if (reply.statusCode >= 500) {
      totalHttpErrors += 1;
    }
  });

  const readinessChecker: ReadinessChecker = {
    checkPostgres: ownedAuthPgClient
      ? async () => {
          const timeout = new Promise<never>((_res, rej) =>
            setTimeout(() => rej(new Error('PG_READY_TIMEOUT')), 1500)
          );
          await Promise.race([ownedAuthPgClient`SELECT 1`, timeout]);
          return true;
        }
      : undefined,
    checkRedis: ownedRateLimitRedis
      ? async () => {
          const timeout = new Promise<never>((_res, rej) =>
            setTimeout(() => rej(new Error('REDIS_READY_TIMEOUT')), 1500)
          );
          const pong = await Promise.race([ownedRateLimitRedis.ping(), timeout]);
          return pong === 'PONG';
        }
      : undefined,
    getMetrics: () => ({
      httpRequestsTotal: totalHttpRequests,
      http5xxTotal: totalHttpErrors,
    }),
  };
  app.decorate('readinessChecker', readinessChecker);

  // Register API routes
  await app.register(healthRoutes, { prefix: '/api/v1/health' });
  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(playerRoutes, { prefix: '/api/v1/players' });
  await app.register(lobbyRoutes, { prefix: '/api/v1/lobby' });
  await app.register(gamesRoutes, { prefix: '/api/v1/games' });
  await app.register(roomRoutes, { prefix: '/api/v1/rooms' });

  const ownedTimerScheduler =
    !options.timerScheduler && env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new BullMQMatchTimerScheduler(env.REDIS_URL)
      : undefined;
  const timerScheduler = options.timerScheduler || ownedTimerScheduler;

  const ownedMatchEventSubscriber =
    !options.matchEventSubscriber && env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })
      : undefined;
  const matchEventSubscriber = options.matchEventSubscriber || ownedMatchEventSubscriber;

  // Attach Socket.IO with hardened CORS origin, repositories, matchmaking, and timer scheduler
  const io = setupSocketIO(app.server, env.CORS_ORIGIN, {
    playerRepo,
    roomRepo,
    matchRepo,
    matchmakingService,
    presenceService,
    timerScheduler,
    matchEventSubscriber,
  });

  if (ownedMatchmakingService) {
    void ownedMatchmakingService.recoverExpiredReadyChecks().catch((err: unknown) => {
      app.log.error(
        {
          err:
            err instanceof Error
              ? { name: err.name, message: err.message }
              : { message: String(err) },
          phase: 'startup',
        },
        'Matchmaking startup ready-check recovery failed'
      );
    });
  }

  app.addHook('onClose', async () => {
    if (ownedMatchmakingService) {
      await ownedMatchmakingService.close().catch(() => {});
    }
    if (ownedTimerScheduler) {
      await ownedTimerScheduler.close().catch(() => {});
    }
    if (ownedMatchEventSubscriber) {
      await ownedMatchEventSubscriber.quit().catch(() => {});
    }
    if (ownedAuthPgClient) {
      await ownedAuthPgClient.end({ timeout: 2 }).catch(() => {});
    }
    if (ownedRateLimitRedis) {
      await ownedRateLimitRedis.quit().catch(() => {});
    }
  });

  return { app, io };
}
