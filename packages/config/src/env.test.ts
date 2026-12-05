import { describe, it, expect } from 'vitest';
import { envSchema } from './env.js';

describe('Environment Schema Validation', () => {
  const baseValidDevEnv = {
    NODE_ENV: 'development',
    PORT: '3000',
    BOT_PORT: '3001',
    ADMIN_PORT: '3002',
    HOST: '0.0.0.0',
    DATABASE_URL: 'postgresql://moxy:moxy_dev_password@localhost:5432/moxy_play_dev',
    REDIS_URL: 'redis://:moxy_redis_dev_secret@localhost:6379',
    TELEGRAM_BOT_TOKEN: '123456789:ABCdefGHIjklMNOpqrsTUVwxyz',
    TELEGRAM_BOT_USERNAME: 'MOXYPLAYBot',
    TELEGRAM_BOT_NAME: 'Moxy Play',
    TELEGRAM_BOT_URL: 'https://t.me/MOXYPLAYBot',
    TELEGRAM_WEBHOOK_SECRET: 'super_secret_webhook_token_123456',
    JWT_SECRET: 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars',
    CORS_ORIGIN: 'http://localhost:5173',
    LOG_LEVEL: 'info',
    WEB_APP_URL: 'http://localhost:5173',
    ENABLE_DEV_MOCK_AUTH: 'true',
  };

  const baseValidProdEnv = {
    NODE_ENV: 'production',
    PORT: '3000',
    BOT_PORT: '3001',
    ADMIN_PORT: '3002',
    HOST: '0.0.0.0',
    DATABASE_URL: 'postgresql://moxy_prod:strong_secret@db.prod.internal:5432/moxy_play_prod',
    REDIS_URL: 'redis://:prod_redis_secret@redis.prod.internal:6379',
    TELEGRAM_BOT_TOKEN: '123456789:ABCdefGHIjklMNOpqrsTUVwxyz',
    TELEGRAM_BOT_USERNAME: 'MOXYPLAYBot',
    TELEGRAM_BOT_NAME: 'Moxy Play',
    TELEGRAM_BOT_URL: 'https://t.me/MOXYPLAYBot',
    TELEGRAM_WEBHOOK_SECRET: 'production_secret_webhook_token_at_least_16_chars',
    JWT_SECRET: 'production_secure_jwt_secret_minimum_32_chars_long',
    CORS_ORIGIN: 'https://moxyplay.com,https://app.moxyplay.com',
    LOG_LEVEL: 'info',
    WEB_APP_URL: 'https://app.moxyplay.com',
    ENABLE_DEV_MOCK_AUTH: 'false',
  };

  it('validates a correct development configuration successfully', () => {
    const result = envSchema.safeParse(baseValidDevEnv);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.TELEGRAM_BOT_USERNAME).toBe('MOXYPLAYBot');
      expect(result.data.ENABLE_DEV_MOCK_AUTH).toBe(true);
      expect(result.data.WEB_APP_URL).toBe('http://localhost:5173');
      expect(result.data.ADMIN_PORT).toBe(3002);
    }
  });

  it('validates a correct production configuration successfully', () => {
    const result = envSchema.safeParse(baseValidProdEnv);
    expect(result.success).toBe(true);
  });

  it('FATAL CONFIGURATION GUARD: requires explicit NODE_ENV (no implicit default)', () => {
    const { NODE_ENV: _, ...envWithoutNodeEnv } = baseValidDevEnv;
    const result = envSchema.safeParse(envWithoutNodeEnv);
    expect(result.success).toBe(false);
    if (!result.success) {
      const nodeEnvError = result.error.issues.find((issue) => issue.path.includes('NODE_ENV'));
      expect(nodeEnvError).toBeDefined();
    }
  });

  it('FATAL CONFIGURATION GUARD: requires TELEGRAM_WEBHOOK_SECRET in development', () => {
    const devEnvWithoutSecret = {
      ...baseValidDevEnv,
      TELEGRAM_WEBHOOK_SECRET: '',
    };
    const result = envSchema.safeParse(devEnvWithoutSecret);
    expect(result.success).toBe(false);
    if (!result.success) {
      const secretError = result.error.issues.find((i) =>
        i.path.includes('TELEGRAM_WEBHOOK_SECRET')
      );
      expect(secretError).toBeDefined();
    }
  });

  it('FATAL SECURITY GUARD: rejects ENABLE_DEV_MOCK_AUTH=true in production', () => {
    const prodEnvWithMockAuth = {
      ...baseValidProdEnv,
      ENABLE_DEV_MOCK_AUTH: 'true',
    };

    const result = envSchema.safeParse(prodEnvWithMockAuth);
    expect(result.success).toBe(false);
    if (!result.success) {
      const mockAuthError = result.error.issues.find((issue) =>
        issue.path.includes('ENABLE_DEV_MOCK_AUTH')
      );
      expect(mockAuthError).toBeDefined();
      expect(mockAuthError?.message).toContain('FATAL SECURITY VIOLATION');
    }
  });

  it('FATAL SECURITY GUARD: rejects wildcard CORS_ORIGIN in production', () => {
    const prodEnvWithWildcardCors = {
      ...baseValidProdEnv,
      CORS_ORIGIN: '*',
    };

    const result = envSchema.safeParse(prodEnvWithWildcardCors);
    expect(result.success).toBe(false);
    if (!result.success) {
      const corsError = result.error.issues.find((issue) => issue.path.includes('CORS_ORIGIN'));
      expect(corsError).toBeDefined();
      expect(corsError?.message).toContain(
        'Wildcard CORS origin (*) is strictly prohibited in production'
      );
    }
  });

  it('FATAL SECURITY GUARD: rejects non-HTTPS WEB_APP_URL in production', () => {
    const prodEnvWithHttpWebUrl = {
      ...baseValidProdEnv,
      WEB_APP_URL: 'http://insecure-domain.com',
    };

    const result = envSchema.safeParse(prodEnvWithHttpWebUrl);
    expect(result.success).toBe(false);
    if (!result.success) {
      const urlError = result.error.issues.find((issue) => issue.path.includes('WEB_APP_URL'));
      expect(urlError).toBeDefined();
      expect(urlError?.message).toContain('WEB_APP_URL must use HTTPS protocol in production');
    }
  });

  it('enforces exact official Telegram bot username format', () => {
    const invalidUsernameEnv = {
      ...baseValidDevEnv,
      TELEGRAM_BOT_USERNAME: 'invalid_bot_username',
    };

    const result = envSchema.safeParse(invalidUsernameEnv);
    expect(result.success).toBe(false);

    const stagingUsernameEnv = {
      ...baseValidDevEnv,
      TELEGRAM_BOT_USERNAME: 'moxyplay2_bot',
    };
    expect(envSchema.safeParse(stagingUsernameEnv).success).toBe(true);

    // Cross-env guards: staging cannot use @MOXYPLAYBot; production cannot use @moxyplay2_bot
    expect(
      envSchema.safeParse({
        ...baseValidProdEnv,
        APP_ENV: 'staging',
        TELEGRAM_BOT_USERNAME: 'MOXYPLAYBot',
      }).success
    ).toBe(false);
    expect(
      envSchema.safeParse({
        ...baseValidProdEnv,
        APP_ENV: 'production',
        TELEGRAM_BOT_USERNAME: 'moxyplay2_bot',
      }).success
    ).toBe(false);
  });
});
