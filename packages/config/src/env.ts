import dotenv from 'dotenv';
import { z } from 'zod';

export const environmentSchema = z
  .object({
    // Explicit environment configuration required (no implicit default)
    NODE_ENV: z.enum(['development', 'production', 'test'], {
      error: 'NODE_ENV is required and must be explicitly set to development, production, or test',
    }),
    APP_ENV: z.enum(['development', 'local_staging', 'staging', 'production', 'test']).optional(),
    PORT: z.coerce.number().default(3000),
    BOT_PORT: z.coerce.number().default(3001),
    ADMIN_PORT: z.coerce.number().default(3002),
    HOST: z.string().default('0.0.0.0'),
    TRUST_PROXY: z
      .string()
      .default('false')
      .refine((val) => val.trim().toLowerCase() !== 'true', {
        message:
          'TRUST_PROXY=true (unrestricted proxy trust) is prohibited; specify hop count (e.g. 1) or explicit proxy IPs/CIDRs.',
      }),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    LOG_LEVEL: z.string().default('info'),
    WEB_APP_URL: z.string().url().default('http://localhost:5173'),

    // Telegram Configuration
    TELEGRAM_BOT_TOKEN: z.string().min(1, 'TELEGRAM_BOT_TOKEN is required'),
    TELEGRAM_BOT_USERNAME: z
      .string()
      .refine((val) => /^[A-Za-z0-9_]{5,32}bot$/i.test(val), {
        message: 'TELEGRAM_BOT_USERNAME must be a valid Telegram bot username ending in bot',
      })
      .default('MOXYPLAYBot'),
    TELEGRAM_BOT_NAME: z.string().default('Moxy Play'),
    TELEGRAM_BOT_URL: z.string().url().default('https://t.me/MOXYPLAYBot'),
    TELEGRAM_WEBHOOK_SECRET: z.string().optional(),

    // Security & Sessions
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
    SESSION_EXPIRY_SECONDS: z.coerce.number().default(900),

    // Legal Links (optional until published; see docs/LEGAL_COPY_NEEDED.md)
    TERMS_URL: z.string().url().optional(),
    PRIVACY_URL: z.string().url().optional(),

    // Persistence
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

    // Development Mock Auth Guard
    ENABLE_DEV_MOCK_AUTH: z
      .preprocess((val) => {
        if (typeof val === 'string') return val.toLowerCase() === 'true';
        return Boolean(val);
      }, z.boolean())
      .default(false),
  })
  .superRefine((data, ctx) => {
    // 1. Strict Security Invariant: Mock auth is fatal in production
    if (data.NODE_ENV === 'production' && data.ENABLE_DEV_MOCK_AUTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_DEV_MOCK_AUTH'],
        message:
          '[FATAL SECURITY VIOLATION] ENABLE_DEV_MOCK_AUTH is set to true in a production environment. Server startup aborted.',
      });
    }

    // 2. Production CORS Hardening: Wildcard origins prohibited in production
    if (data.NODE_ENV === 'production') {
      const origins = data.CORS_ORIGIN.split(',').map((o) => o.trim());
      if (origins.includes('*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message:
            '[FATAL SECURITY VIOLATION] Wildcard CORS origin (*) is strictly prohibited in production with credentialed requests.',
        });
      }
    }

    // 3. Mini App URL Hardening: Must be HTTPS in production
    if (data.NODE_ENV === 'production') {
      if (!data.WEB_APP_URL.startsWith('https://')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['WEB_APP_URL'],
          message: '[FATAL SECURITY VIOLATION] WEB_APP_URL must use HTTPS protocol in production.',
        });
      }
    }

    // 4. Telegram Webhook Secret: Required in all non-test environments
    if (data.NODE_ENV !== 'test') {
      if (!data.TELEGRAM_WEBHOOK_SECRET || data.TELEGRAM_WEBHOOK_SECRET.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TELEGRAM_WEBHOOK_SECRET'],
          message:
            '[FATAL CONFIGURATION ERROR] TELEGRAM_WEBHOOK_SECRET must be at least 16 characters in non-test environments.',
        });
      }
    }

    // 5. Cross-environment Telegram bot isolation
    if (
      (data.APP_ENV === 'staging' || data.APP_ENV === 'local_staging') &&
      data.TELEGRAM_BOT_USERNAME === 'MOXYPLAYBot'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TELEGRAM_BOT_USERNAME'],
        message:
          '[FATAL CROSS-ENV GUARD] Staging environments must use the dedicated staging bot (@moxyplay2_bot), never production @MOXYPLAYBot.',
      });
    }
    if (data.APP_ENV === 'production' && data.TELEGRAM_BOT_USERNAME !== 'MOXYPLAYBot') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TELEGRAM_BOT_USERNAME'],
        message:
          '[FATAL CROSS-ENV GUARD] Production environment must use official @MOXYPLAYBot, not a staging bot.',
      });
    }
  });

export const envSchema = environmentSchema;

export type Environment = z.infer<typeof environmentSchema>;

export function parseTrustProxy(
  raw?: string
): boolean | string[] | ((address: string, hop: number) => boolean) {
  const val = (raw ?? 'false').trim();
  if (!val || val.toLowerCase() === 'false' || val === '0') {
    return false;
  }
  if (/^[1-9]\d*$/.test(val)) {
    const maxHops = Number(val);
    return (_address: string, hop: number) => hop <= maxHops;
  }
  if (val.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true is prohibited; specify hop count or explicit proxy CIDRs.');
  }
  return val
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function validateEnv(rawEnv: Record<string, unknown> = process.env): Environment {
  const result = environmentSchema.safeParse(rawEnv);

  if (!result.success) {
    const errorDetails = result.error.issues
      .map((issue) => ` - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    throw new Error(
      `[FATAL] Environment variable validation failed:\n${errorDetails}\nCheck your .env configuration without exposing credentials.`
    );
  }

  return result.data;
}

/**
 * Loads and validates environment variables.
 * Safe loading invariant:
 * - In staging (`APP_ENV=staging` or `ENV_FILE`), loads the specified env file (default `.env.staging`) without overriding deployment environment variables.
 * - Otherwise, automatically loads local `.env` only in non-production environments.
 * - Production environments without `APP_ENV=staging`/`ENV_FILE` must provide variables through their orchestration platform.
 */
export function loadEnv(rawEnv?: Record<string, unknown>): Environment {
  if (!rawEnv) {
    if (process.env.ENV_FILE || process.env.APP_ENV === 'staging') {
      dotenv.config({ path: process.env.ENV_FILE || '.env.staging' });
    } else if (process.env.NODE_ENV !== 'production') {
      dotenv.config();
    }
  }
  return validateEnv(rawEnv || process.env);
}
