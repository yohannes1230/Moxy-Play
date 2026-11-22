import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

  it('SUBPROCESS: terminates with exit code 1 on Telegram init failure in production and webhook server never starts', async () => {
    // 1. Create isolated local mock endpoint that rejects getMe with 401 Unauthorized
    const mockTelegramServer = http.createServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: false,
          error_code: 401,
          description: 'Unauthorized: test token rejected',
        })
      );
    });

    const mockPort = await new Promise<number>((resolve) => {
      mockTelegramServer.listen(0, '127.0.0.1', () => {
        resolve((mockTelegramServer.address() as net.AddressInfo).port);
      });
    });

    const targetBotPort = 9889;

    // 2. Start actual bot application entry point as genuine subprocess in production
    const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', entryPoint], {
      cwd: botDir,
      env: {
        ...baseProductionEnv,
        BOT_PORT: String(targetBotPort),
        OFFLINE_DEV_MODE: '0',
        TELEGRAM_API_ROOT: `http://127.0.0.1:${mockPort}`,
      },
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on('close', (code) => resolve(code));
    });

    await new Promise<void>((resolve) => {
      mockTelegramServer.close(() => resolve());
    });

    // 3. Verify application terminated with exit code 1
    expect(exitCode).toBe(1);

    // 4. Verify expected fatal startup message
    expect(stderr).toContain(
      '[Bot:Fatal] Telegram bot initialization failed in production. Server startup aborted.'
    );
    expect(stderr).toContain("Call to 'getMe' failed");

    // 5. Prove webhook server does not start after initialization failure (port is not listening)
    let connectionRefused = false;
    try {
      await fetch(`http://127.0.0.1:${targetBotPort}/health`);
    } catch {
      connectionRefused = true;
    }
    expect(connectionRefused).toBe(true);
  }, 15000);
});
