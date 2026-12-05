import crypto from 'node:crypto';
import fastify, { type FastifyInstance } from 'fastify';
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { loadEnv } from '@moxy-play/config';

export interface BotServerOptions {
  secretToken?: string;
  webhookPath?: string;
  logLevel?: string;
  allowUninitializedForTesting?: boolean;
}

export function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform dummy comparison to equalize timing profile before returning false
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function buildBotServer(
  bot: Bot,
  options: BotServerOptions = {}
): Promise<FastifyInstance> {
  const env = loadEnv();
  const secretToken = options.secretToken ?? env.TELEGRAM_WEBHOOK_SECRET;
  const webhookPath = options.webhookPath ?? '/webhook';
  const logLevel = options.logLevel ?? env.LOG_LEVEL;

  const app = fastify({
    logger: {
      level: logLevel,
    },
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    return payload;
  });

  // Health probe for bot service
  app.get('/health', async (_req, reply) => {
    return reply.status(200).send({
      status: 'ok',
      service: 'moxy-play-bot',
      mode: 'webhook',
      timestamp: new Date().toISOString(),
    });
  });

  // Authoritative Telegram Webhook Endpoint
  app.post<{ Body: Update }>(webhookPath, async (request, reply) => {
    // 0. Ensure bot identity is initialized before accepting webhook updates
    if (!bot.isInited() && !options.allowUninitializedForTesting) {
      request.log.error('Received Telegram webhook update before bot initialization was completed');
      return reply.status(503).send({
        error: {
          code: 'BOT_NOT_INITIALIZED',
          message: 'Telegram bot identity is not initialized. Cannot process updates.',
        },
      });
    }

    // 1. Strict secret token validation using constant-time comparison
    if (!secretToken) {
      request.log.error('TELEGRAM_WEBHOOK_SECRET is not configured on the server');
      return reply.status(500).send({
        error: {
          code: 'SERVER_MISCONFIGURED',
          message: 'Webhook secret is not configured on the server',
        },
      });
    }

    const headerToken = request.headers['x-telegram-bot-api-secret-token'];
    if (
      !headerToken ||
      typeof headerToken !== 'string' ||
      !timingSafeCompare(headerToken, secretToken)
    ) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Invalid or missing Telegram webhook secret token',
        },
      });
    }

    // 2. Validate update payload presence
    const update = request.body;
    if (!update || typeof update !== 'object' || !('update_id' in update)) {
      return reply.status(400).send({
        error: {
          code: 'BAD_REQUEST',
          message: 'Malformed Telegram update payload: missing update_id',
        },
      });
    }

    // 3. Process update via grammY engine within the 2,000ms SLA
    try {
      await bot.handleUpdate(update);
      return reply.status(200).send({ ok: true });
    } catch (err) {
      request.log.error(err, 'Error dispatching Telegram update to bot engine');
      // Do not falsely acknowledge failed processing as successful
      return reply.status(500).send({
        ok: false,
        error: {
          code: 'UPDATE_PROCESSING_FAILED',
          message: 'Failed to process Telegram update',
        },
      });
    }
  });

  return app;
}
