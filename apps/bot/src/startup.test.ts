import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bot } from 'grammy';
import { initializeBot } from './bot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const botDir = path.resolve(__dirname, '..');
const entryPoint = path.resolve(__dirname, 'index.ts');

const baseProductionEnv = {
  ...process.env,
  NODE_ENV: 'production',
  ENABLE_DEV_MOCK_AUTH: 'false',
  TELEGRAM_BOT_TOKEN: '123456789:ABCdefGHIjklMNOpqrsTUVwxyz',
  TELEGRAM_BOT_USERNAME: 'MOXYPLAYBot',
  WEB_APP_URL: 'https://moxyplay.example.com',
  JWT_SECRET: 'a_very_secure_long_secret_key_32_characters',
  DATABASE_URL: 'postgresql://moxy:pass@localhost:5432/moxy',
  REDIS_URL: 'redis://localhost:6379',
  TELEGRAM_WEBHOOK_SECRET: 'super_secret_webhook_token_16_chars',
  BOT_PORT: '9876',
  HOST: '127.0.0.1',
};

describe('Telegram Bot Production Startup Enforcement', () => {
  it('SUBPROCESS: exits with code 1 when OFFLINE_DEV_MODE=1 is attempted in production', async () => {
    const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', entryPoint], {
      cwd: botDir,
      env: {
        ...baseProductionEnv,
        OFFLINE_DEV_MODE: '1',
      },
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on('close', (code) => resolve(code));
    });

    expect(exitCode).toBe(1);
    expect(stderr).toContain('[Bot:Fatal] OFFLINE_DEV_MODE cannot be enabled in production.');
  }, 15000);

  it('INITIALIZATION ERROR: initializeBot throws and propagates initialization failure', async () => {
    const bot = new Bot('123456789:ABCdefGHIjklMNOpqrsTUVwxyz');
    // Simulate failing Telegram API getMe
    bot.api.config.use(async (_prev, method) => {
      if (method === 'getMe') {
        throw new Error('Telegram API connection refused: 401 Unauthorized');
      }
      return { ok: false, description: 'Simulated network failure' } as never;
    });

    await expect(initializeBot(bot)).rejects.toThrow(
      /Telegram API connection refused: 401 Unauthorized/
    );
  });
});
