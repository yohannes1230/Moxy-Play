import fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { loadEnv } from '@moxy-play/config';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { setupSocketIO } from './socket/index.js';

export async function buildServer() {
  const env = loadEnv();

  const app = fastify({
    logger: {
      level: env.LOG_LEVEL,
    },
  });

  await app.register(sensible);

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

  // Attach Socket.IO with hardened CORS origin
  const io = setupSocketIO(app.server, env.CORS_ORIGIN);

  return { app, io };
}
