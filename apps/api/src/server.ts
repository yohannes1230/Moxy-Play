import fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { loadEnv } from '@moxy-play/config';
import { Redis } from 'ioredis';
import {
  type IPlayerRepository,
  type IRoomRepository,
  type IMatchRepository,
  type IMatchTimerScheduler,
  PostgresPlayerRepository,
  InMemoryPlayerRepository,
  PostgresRoomRepository,
  InMemoryRoomRepository,
  PostgresMatchRepository,
  InMemoryMatchRepository,
  ensureCanonicalGames,
} from '@moxy-play/shared';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { playerRoutes, lobbyRoutes } from './routes/players.js';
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

  // Ensure canonical games exist in PostgreSQL before accepting requests
  if (env.DATABASE_URL) {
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

  const app = fastify({
    logger: {
      level: env.LOG_LEVEL,
    },
  });

  await app.register(sensible);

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

  const matchmakingService =
    options.matchmakingService ||
    (env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new RedisMatchmakingService(env.REDIS_URL)
      : new InMemoryMatchmakingService());

  const presenceService =
    options.presenceService ||
    (env.REDIS_URL && env.NODE_ENV !== 'test'
      ? new RedisPresenceService(env.REDIS_URL)
      : new InMemoryPresenceService());

  app.decorate('playerRepo', playerRepo);
  app.decorate('roomRepo', roomRepo);
  app.decorate('matchRepo', matchRepo);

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

  // Register API routes
  await app.register(healthRoutes, { prefix: '/api/v1/health' });
  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(playerRoutes, { prefix: '/api/v1/players' });
  await app.register(lobbyRoutes, { prefix: '/api/v1/lobby' });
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

  app.addHook('onClose', async () => {
    if (ownedTimerScheduler) {
      await ownedTimerScheduler.close().catch(() => {});
    }
    if (ownedMatchEventSubscriber) {
      await ownedMatchEventSubscriber.quit().catch(() => {});
    }
  });

  return { app, io };
}
