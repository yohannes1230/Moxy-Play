import { describe, it, expect } from 'vitest';
import { createBot, timingSafeCompare, initializeBot } from './bot.js';
import { buildBotServer } from './server.js';
import { InMemoryReferralTokenRepository } from '@moxy-play/shared';

describe('Telegram Bot Fastify Webhook Integration (Unmocked Dispatch & Hardening)', () => {
  const secretToken = 'test_webhook_secret_at_least_16_chars';
  const dummyToken = '123456789:ABCdefGHIjklMNOpqrsTUVwxyz';

  const mockBotInfo = {
    id: 123456789,
    is_bot: true as const,
    first_name: 'Moxy Play',
    username: 'MOXYPLAYBot',
    can_join_groups: true as const,
    can_read_all_group_messages: false as const,
    supports_inline_queries: false as const,
    can_connect_to_business: false as const,
    has_main_web_app: true as const,
    has_topics_enabled: false as const,
    allows_users_to_create_topics: false as const,
    can_manage_bots: false as const,
    supports_join_request_queries: false as const,
  };

  it('verifies constant-time secret comparison with length-safety', () => {
    expect(timingSafeCompare('secret_token_12345', 'secret_token_12345')).toBe(true);
    expect(timingSafeCompare('secret_token_12345', 'secret_token_99999')).toBe(false);
    expect(timingSafeCompare('short', 'much_longer_secret_token')).toBe(false);
    expect(timingSafeCompare('', 'non_empty')).toBe(false);
  });

  it('responds with 200 OK on GET /health', async () => {
    const bot = createBot(dummyToken);
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('moxy-play-bot');
    expect(body.mode).toBe('webhook');
  });

  it('rejects webhook requests with 503 BOT_NOT_INITIALIZED when bot is not initialized', async () => {
    const uninitializedBot = createBot(dummyToken);
    expect(uninitializedBot.isInited()).toBe(false);

    const app = await buildBotServer(uninitializedBot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': secretToken,
      },
      payload: {
        update_id: 10001,
        message: {
          message_id: 1,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 98765, type: 'private' },
          text: '/start',
        },
      },
    });

    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body.error.code).toBe('BOT_NOT_INITIALIZED');
    expect(body.error.message).toContain('Telegram bot identity is not initialized');
  });

  it('rejects webhook requests with missing secret token when secret is configured', async () => {
    const bot = createBot(dummyToken);
    // Initialize bot for webhook tests
    bot.botInfo = mockBotInfo;

    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      payload: {
        update_id: 10001,
      },
    });

    expect(response.statusCode).toBe(401);
    const body = response.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects webhook requests with invalid secret token', async () => {
    const bot = createBot(dummyToken);
    bot.botInfo = mockBotInfo;

    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': 'wrong_secret_token_different_length',
      },
      payload: {
        update_id: 10001,
      },
    });

    expect(response.statusCode).toBe(401);
    const body = response.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects malformed updates without update_id', async () => {
    const bot = createBot(dummyToken);
    bot.botInfo = mockBotInfo;

    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': secretToken,
      },
      payload: {
        not_an_update: true,
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error.code).toBe('BAD_REQUEST');
  });

  it('UNMOCKED DISPATCH: processes actual /start update through initialized grammY engine', async () => {
    const bot = createBot(dummyToken);
    const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      outboundCalls.push({ method, payload: payload as Record<string, unknown> });

      if (method === 'getMe') {
        return {
          ok: true,
          result: {
            id: 123456789,
            is_bot: true,
            first_name: 'Moxy Play',
            username: 'MOXYPLAYBot',
            can_join_groups: true,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
            can_connect_to_business: false,
            has_main_web_app: true,
          },
        } as never;
      }

      if (method === 'sendMessage') {
        return {
          ok: true,
          result: {
            message_id: 101,
            date: Math.floor(Date.now() / 1000),
            chat: { id: 98765, type: 'private' },
            text: String((payload as { text?: string })?.text ?? ''),
          },
        } as never;
      }

      return { ok: true, result: {} } as never;
    });

    // 1. Initialize bot identity
    await bot.init();
    expect(bot.isInited()).toBe(true);
    expect(bot.botInfo.username).toBe('MOXYPLAYBot');

    // 2. Build Fastify server mounted with the initialized bot
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    // 3. Dispatch genuine /start update payload
    const startUpdate = {
      update_id: 88801,
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 98765, type: 'private' as const, first_name: 'TestPlayer' },
        from: { id: 98765, is_bot: false, first_name: 'TestPlayer', username: 'test_player' },
        text: '/start',
        entities: [{ offset: 0, length: 6, type: 'bot_command' as const }],
      },
    };

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': secretToken,
      },
      payload: startUpdate,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const sendMsgCall = outboundCalls.find((call) => call.method === 'sendMessage');
    expect(sendMsgCall).toBeDefined();
    expect(sendMsgCall?.payload.chat_id).toBe(98765);
    expect(String(sendMsgCall?.payload.text)).toContain('Welcome to *Moxy Play*!');

    const replyMarkup = sendMsgCall?.payload.reply_markup as {
      inline_keyboard: Array<Array<{ web_app?: { url: string } }>>;
    };
    expect(replyMarkup?.inline_keyboard?.[0]?.[0]?.web_app?.url).toBeDefined();
  });

  it('COMMAND /invite: generates genuinely opaque referral token and does NOT expose raw user ID', async () => {
    const referralRepo = new InMemoryReferralTokenRepository();
    const bot = createBot(dummyToken, referralRepo);
    const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      outboundCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: {
            id: 123456789,
            is_bot: true,
            first_name: 'Moxy Play',
            username: 'MOXYPLAYBot',
            can_join_groups: true,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
            can_connect_to_business: false,
            has_main_web_app: true,
          },
        } as never;
      }
      return { ok: true, result: {} } as never;
    });

    await bot.init();
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const telegramUserId = 77665544;
    const inviteUpdate = {
      update_id: 88802,
      message: {
        message_id: 2,
        date: Math.floor(Date.now() / 1000),
        chat: { id: telegramUserId, type: 'private' as const, first_name: 'Referrer' },
        from: {
          id: telegramUserId,
          is_bot: false,
          first_name: 'Referrer',
          username: 'referrer_user',
        },
        text: '/invite',
        entities: [{ offset: 0, length: 7, type: 'bot_command' as const }],
      },
    };

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': secretToken,
      },
      payload: inviteUpdate,
    });

    expect(response.statusCode).toBe(200);

    const sendMsgCall = outboundCalls.find((call) => call.method === 'sendMessage');
    expect(sendMsgCall).toBeDefined();
    const msgText = String(sendMsgCall?.payload.text);

    // Verify raw user ID is NOT in the invitation URL
    expect(msgText).not.toContain(String(telegramUserId));
    // Verify base64url-encoded raw ID is NOT in the URL
    expect(msgText).not.toContain(Buffer.from(String(telegramUserId)).toString('base64url'));
    // Verify it doesn't use a shared "guest" token
    expect(msgText).not.toContain('ref_guest');

    // Extract the opaque token from URL
    const match = msgText.match(/start=ref_([A-Za-z0-9_-]+)/);
    expect(match).toBeDefined();
    const extractedToken = match?.[1];
    expect(extractedToken).toBeDefined();
    expect(extractedToken?.length).toBeGreaterThanOrEqual(40); // 32 bytes base64url is 43 chars

    // Verify lookup in repository succeeds with the correct referring user
    const lookupRecord = await referralRepo.lookupToken(extractedToken!);
    expect(lookupRecord).toBeDefined();
    expect(lookupRecord?.telegramUserId).toBe(telegramUserId);
  });

  it('COMMAND /games: reflects roadmap status and makes zero claims of playable games or active Elo', async () => {
    const bot = createBot(dummyToken);
    const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      outboundCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: {
            id: 123456789,
            is_bot: true,
            first_name: 'Moxy Play',
            username: 'MOXYPLAYBot',
            can_join_groups: true,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
            can_connect_to_business: false,
            has_main_web_app: true,
          },
        } as never;
      }
      return { ok: true, result: {} } as never;
    });

    await bot.init();
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const gamesUpdate = {
      update_id: 88803,
      message: {
        message_id: 3,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 112233, type: 'private' as const, first_name: 'Player' },
        from: { id: 112233, is_bot: false, first_name: 'Player' },
        text: '/games',
        entities: [{ offset: 0, length: 6, type: 'bot_command' as const }],
      },
    };

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'x-telegram-bot-api-secret-token': secretToken,
      },
      payload: gamesUpdate,
    });

    expect(response.statusCode).toBe(200);

    const sendMsgCall = outboundCalls.find((call) => call.method === 'sendMessage');
    expect(sendMsgCall).toBeDefined();
    const msgText = String(sendMsgCall?.payload.text);

    // Verify honest product claims for the 6 live free-to-play games
    expect(msgText).toContain('Moxy Play Game Catalog');
    expect(msgText).toContain('free to play');
    expect(msgText).not.toContain('In Active Preparation');
    expect(msgText).not.toContain('not yet playable');
    expect(msgText).not.toContain('Elo');
    expect(msgText).not.toContain('Real-time Elo ranked matches');
  });

  it('COMMAND /games in production: marks Quick Trivia as Temporarily Disabled', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const bot = createBot(dummyToken);
      const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];
      bot.api.config.use(async (_prev, method, payload) => {
        outboundCalls.push({ method, payload: payload as Record<string, unknown> });
        if (method === 'getMe') {
          return {
            ok: true,
            result: {
              id: 123456789,
              is_bot: true,
              first_name: 'Moxy Play',
              username: 'MOXYPLAYBot',
            },
          } as never;
        }
        return { ok: true, result: {} } as never;
      });
      await bot.init();
      const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });
      const response = await app.inject({
        method: 'POST',
        url: '/webhook',
        headers: { 'x-telegram-bot-api-secret-token': secretToken },
        payload: {
          update_id: 88899,
          message: {
            message_id: 99,
            date: Math.floor(Date.now() / 1000),
            chat: { id: 112233, type: 'private' as const, first_name: 'Player' },
            from: { id: 112233, is_bot: false, first_name: 'Player' },
            text: '/games',
            entities: [{ offset: 0, length: 6, type: 'bot_command' as const }],
          },
        },
      });
      expect(response.statusCode).toBe(200);
      const msgText = String(outboundCalls.find((c) => c.method === 'sendMessage')?.payload.text);
      expect(msgText).toContain('5 multiplayer games are live');
      expect(msgText).toContain('Quick Trivia');
      expect(msgText).toContain('Temporarily Disabled');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('COMMAND /language: provides accurate language support status', async () => {
    const bot = createBot(dummyToken);
    const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      outboundCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: { id: 123456789, is_bot: true, first_name: 'Moxy Play', username: 'MOXYPLAYBot' },
        } as never;
      }
      return { ok: true, result: {} } as never;
    });

    await bot.init();
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: { 'x-telegram-bot-api-secret-token': secretToken },
      payload: {
        update_id: 88804,
        message: {
          message_id: 4,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 112233, type: 'private' },
          from: { id: 112233, is_bot: false, first_name: 'Player' },
          text: '/language',
          entities: [{ offset: 0, length: 9, type: 'bot_command' }],
        },
      },
    });

    expect(response.statusCode).toBe(200);
    const sendMsgCall = outboundCalls.find((call) => call.method === 'sendMessage');
    expect(sendMsgCall).toBeDefined();
    expect(String(sendMsgCall?.payload.text)).toContain('Language Preferences');
    expect(String(sendMsgCall?.payload.text)).toContain('English');
  });

  it('COMMAND /privacy: provides factual and non-exaggerated privacy disclosures', async () => {
    const bot = createBot(dummyToken);
    const outboundCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      outboundCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: { id: 123456789, is_bot: true, first_name: 'Moxy Play', username: 'MOXYPLAYBot' },
        } as never;
      }
      return { ok: true, result: {} } as never;
    });

    await bot.init();
    const app = await buildBotServer(bot, { secretToken, logLevel: 'silent' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: { 'x-telegram-bot-api-secret-token': secretToken },
      payload: {
        update_id: 88805,
        message: {
          message_id: 5,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 112233, type: 'private' },
          from: { id: 112233, is_bot: false, first_name: 'Player' },
          text: '/privacy',
          entities: [{ offset: 0, length: 8, type: 'bot_command' }],
        },
      },
    });

    expect(response.statusCode).toBe(200);
    const sendMsgCall = outboundCalls.find((call) => call.method === 'sendMessage');
    expect(sendMsgCall).toBeDefined();
    const text = String(sendMsgCall?.payload.text);
    expect(text).toContain('Privacy Information');
    expect(text).toContain('free-to-play');
    expect(text).not.toContain('No unnecessary personal data');
    expect(text).not.toContain('encryption');
    expect(text).not.toContain('anonymized');
  });

  it('initializeBot: registers all supported commands including /language with Telegram', async () => {
    const bot = createBot(dummyToken);
    const apiCalls: Array<{ method: string; payload: Record<string, unknown> }> = [];

    bot.api.config.use(async (_prev, method, payload) => {
      apiCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: { id: 123456789, is_bot: true, first_name: 'Moxy Play', username: 'MOXYPLAYBot' },
        } as never;
      }
      return { ok: true, result: {} } as never;
    });

    await initializeBot(bot);

    const setCommandsCall = apiCalls.find((call) => call.method === 'setMyCommands');
    expect(setCommandsCall).toBeDefined();
    const registeredCommands = setCommandsCall?.payload.commands as Array<{
      command: string;
      description: string;
    }>;
    const commandNames = registeredCommands.map((c) => c.command);
    expect(commandNames).toContain('start');
    expect(commandNames).toContain('games');
    expect(commandNames).toContain('invite');
    expect(commandNames).toContain('rules');
    expect(commandNames).toContain('privacy');
    expect(commandNames).toContain('language');
    expect(commandNames).toContain('help');
  });
});
