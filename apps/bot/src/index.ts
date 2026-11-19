import { loadEnv } from '@moxy-play/config';
import {
  PostgresReferralTokenRepository,
  InMemoryReferralTokenRepository,
  type IReferralTokenRepository,
} from '@moxy-play/shared';
import { createBot, initializeBot } from './bot.js';
import { buildBotServer } from './server.js';
import type { FastifyInstance } from 'fastify';
import type { Bot } from 'grammy';

export interface StartedBotService {
  app: FastifyInstance;
  bot: Bot;
}

export async function startBotApp(): Promise<StartedBotService> {
  const env = loadEnv();

  // Security Guard: OFFLINE_DEV_MODE is strictly prohibited in production
  if (env.NODE_ENV === 'production' && process.env.OFFLINE_DEV_MODE === '1') {
    console.error('[Bot:Fatal] OFFLINE_DEV_MODE cannot be enabled in production.');
    process.exit(1);
  }

  // Choose referral repository based on environment
  const referralRepo: IReferralTokenRepository =
    process.env.DATABASE_URL && process.env.OFFLINE_DEV_MODE !== '1'
      ? new PostgresReferralTokenRepository()
      : new InMemoryReferralTokenRepository();

  const bot = createBot(undefined, referralRepo);

  console.log(
    `Initializing Moxy Play Telegram bot (@${env.TELEGRAM_BOT_USERNAME}) in ${env.NODE_ENV} mode...`
  );

  // Mandatory Bot Initialization: Must complete successfully before webhook server accepts traffic
  try {
    await initializeBot(bot);
    console.log(`[Bot] Initialized identity: @${bot.botInfo.username}`);
  } catch (err) {
    if (env.NODE_ENV === 'production') {
      console.error(
        '[Bot:Fatal] Telegram bot initialization failed in production. Server startup aborted.',
        err
      );
      process.exit(1);
    }

    if (
      process.env.OFFLINE_DEV_MODE === '1' &&
      (env.NODE_ENV === 'development' || env.NODE_ENV === 'test')
    ) {
      console.warn(
        '[Bot:Dev] OFFLINE_DEV_MODE=1 active in non-production environment: Initializing offline stub bot identity.'
      );
      bot.botInfo = {
        id: 999999999,
        is_bot: true,
        first_name: 'Moxy Play Offline Dev',
        username: env.TELEGRAM_BOT_USERNAME,
        can_join_groups: true,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        has_main_web_app: true,
        has_topics_enabled: false,
        allows_users_to_create_topics: false,
        can_manage_bots: false,
        supports_join_request_queries: false,
      };
    } else {
      console.error(
        '[Bot:Fatal] Bot initialization failed. In development, configure OFFLINE_DEV_MODE=1 to run without live Telegram API access.',
        err
      );
      process.exit(1);
    }
  }

  // Build the Fastify webhook server with the initialized bot
  const app = await buildBotServer(bot);
  const address = await app.listen({
    port: env.BOT_PORT,
    host: env.HOST,
  });

  if (env.NODE_ENV === 'production') {
    console.log(`[Bot] Authoritative Telegram webhook server running on ${address} at /webhook`);
  } else {
    console.log(`[Bot:Dev] Local webhook receiver running on ${address}/webhook`);
  }

  const shutdown = async () => {
    console.log('Shutting down Telegram webhook server gracefully...');
    await app.close();
    await bot.stop();
    if (referralRepo.close) {
      await referralRepo.close();
    }
    process.exit(0);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { app, bot };
}

if (process.env.NODE_ENV !== 'test') {
  startBotApp().catch((err) => {
    console.error('Fatal error starting bot:', err);
    process.exit(1);
  });
}
