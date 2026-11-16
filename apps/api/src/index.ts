import { loadEnv } from '@moxy-play/config';
import { buildServer } from './server.js';

async function main() {
  const env = loadEnv();
  const { app } = await buildServer();

  try {
    const address = await app.listen({
      port: env.PORT,
      host: env.HOST,
    });
    app.log.info(`MOXY PLAY API server listening on ${address}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((err) => {
    console.error('Fatal error during server startup:', err);
    process.exit(1);
  });
}
