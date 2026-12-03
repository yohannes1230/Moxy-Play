import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    fileParallelism: false,
    testTimeout: 120000,
    teardownTimeout: 120000,
    include: ['**/*.test.ts', '**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    alias: {
      '@moxy-play/config': path.resolve(__dirname, 'packages/config/src/index.ts'),
      '@moxy-play/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@moxy-play/validation': path.resolve(__dirname, 'packages/validation/src/index.ts'),
      '@moxy-play/game-engine': path.resolve(__dirname, 'packages/game-engine/src/index.ts'),
      '@moxy-play/game-ui': path.resolve(__dirname, 'packages/game-ui/src/index.ts'),
    },
    env: {
      NODE_ENV: 'test',
      PORT: '3000',
      BOT_PORT: '3001',
      HOST: '0.0.0.0',
      DATABASE_URL:
        process.env.DATABASE_URL ||
        'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev',
      REDIS_URL: process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@localhost:6379',
      TELEGRAM_BOT_TOKEN: '123456789:ABCdefGHIjklMNOpqrsTUVwxyz',
      TELEGRAM_BOT_USERNAME: 'MOXYPLAYBot',
      TELEGRAM_BOT_NAME: 'Moxy Play',
      TELEGRAM_BOT_URL: 'https://t.me/MOXYPLAYBot',
      TELEGRAM_WEBHOOK_SECRET: 'test_webhook_secret_at_least_16_chars',
      JWT_SECRET: 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars',
      CORS_ORIGIN: 'http://localhost:5173',
      WEB_APP_URL: 'http://localhost:5173',
      ENABLE_DEV_MOCK_AUTH: 'true',
    },
  },
});
