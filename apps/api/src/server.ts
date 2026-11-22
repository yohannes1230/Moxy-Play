import fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { loadEnv } from '@moxy-play/config';
import {
  type IPlayerRepository,
  PostgresPlayerRepository,
  InMemoryPlayerRepository,
} from '@moxy-play/shared';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { playerRoutes, lobbyRoutes } from './routes/players.js';
import { createAuthHooks } from './middleware/auth.js';
import { setupSocketIO } from './socket/index.js';

export interface BuildServerOptions {
  playerRepo?: IPlayerRepository;
}

export async function buildServer(options: BuildServerOptions = {}) {
  const env = loadEnv();

  const app = fastify({
    logger: {
      level: env.LOG_LEVEL,
    },
  });

  await app.register(sensible);

  // Initialize Player Repository
  const playerRepo =
    options.playerRepo ||
    (env.DATABASE_URL
      ? new PostgresPlayerRepository(env.DATABASE_URL)
      : new InMemoryPlayerRepository());

  app.decorate('playerRepo', playerRepo);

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

  // Attach Socket.IO with hardened CORS origin and server-authoritative playerRepo
  const io = setupSocketIO(app.server, env.CORS_ORIGIN, playerRepo);

  return { app, io };
}
