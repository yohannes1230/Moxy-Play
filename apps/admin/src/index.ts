import fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { loadEnv } from '@moxy-play/config';

export async function buildAdminServer() {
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

  app.get('/health', async (_req, reply) => {
    return reply.status(200).send({
      status: 'ok',
      service: 'moxy-play-admin',
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}

async function main() {
  const env = loadEnv();
  const app = await buildAdminServer();

  try {
    const port = env.ADMIN_PORT;
    const address = await app.listen({ port, host: env.HOST });
    app.log.info(`Moxy Play Admin portal listening on ${address}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((err) => {
    console.error('Fatal error starting admin app:', err);
    process.exit(1);
  });
}
