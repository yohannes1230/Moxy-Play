import { Bot, InlineKeyboard } from 'grammy';
import { loadEnv } from '@moxy-play/config';
import {
  type IReferralTokenRepository,
  PostgresReferralTokenRepository,
  defaultReferralTokenRepository,
  getAuthoritativeGameCatalogue,
} from '@moxy-play/shared';

export function createBot(
  token?: string,
  referralRepo?: IReferralTokenRepository,
  clientOptions?: { apiRoot?: string }
): Bot {
  const env = loadEnv();
  const botToken = token || env.TELEGRAM_BOT_TOKEN;
  const apiRoot = clientOptions?.apiRoot || process.env.TELEGRAM_API_ROOT;
  const bot = new Bot(botToken, apiRoot ? { client: { apiRoot } } : undefined);
  const repo =
    referralRepo ||
    (process.env.DATABASE_URL
      ? new PostgresReferralTokenRepository()
      : defaultReferralTokenRepository);

  // Command: /start [param]
  bot.command('start', async (ctx) => {
    const payload = ctx.match; // captures start parameter (e.g. ref_code or room_id)
    const webAppUrl = env.WEB_APP_URL;

    let targetUrl = webAppUrl;
    if (payload) {
      targetUrl = `${webAppUrl}?startapp=${encodeURIComponent(payload)}`;
    }

    const activeNames = getAuthoritativeGameCatalogue({
      nodeEnv: process.env.NODE_ENV ?? env.NODE_ENV,
    })
      .filter((g) => g.isPlayable)
      .map((g) => g.name.replace(' (Tic-Tac-Toe)', ''))
      .join(', ');

    const keyboard = new InlineKeyboard().webApp('🎮 Play Moxy Play', targetUrl);

    await ctx.reply(
      `👋 Welcome to *Moxy Play*!\n\n` +
        `Play. Challenge. Win.\n\n` +
        `Jump into live free-to-play multiplayer matches on Telegram — ${activeNames}.\n\n` +
        `Tap below to open the arena! 🎮`,
      {
        parse_mode: 'Markdown',
        reply_markup: keyboard,
      }
    );
  });

  // Command: /games
  bot.command('games', async (ctx) => {
    const keyboard = new InlineKeyboard().webApp('🎲 Open Game Catalog', env.WEB_APP_URL);
    const catalogue = getAuthoritativeGameCatalogue({
      nodeEnv: process.env.NODE_ENV ?? env.NODE_ENV,
    });
    const playableCount = catalogue.filter((g) => g.isPlayable).length;
    const lines = catalogue.map((g) => {
      const statusSuffix = g.isPlayable ? '' : ` _(${g.statusLabel})_`;
      return `• ${g.icon} *${g.name}* — ${g.description}${statusSuffix}`;
    });

    await ctx.reply(
      `🎯 *Moxy Play Game Catalog*\n\n` +
        `${playableCount} multiplayer games are live and free to play:\n\n` +
        `${lines.join('\n')}\n\n` +
        `Tap below to launch Moxy Play and start a match:`,
      {
        parse_mode: 'Markdown',
        reply_markup: keyboard,
      }
    );
  });

  // Command: /invite (Generates genuinely opaque cryptographically random referral token, persisted via SHA-256 hash)
  bot.command('invite', async (ctx) => {
    const telegramUserId = ctx.from?.id;
    if (!telegramUserId) {
      // Fail safely: Never generate a shared guest token or expose user identifiers
      await ctx.reply(
        '⚠️ Unable to verify your account identity to create an invitation. Please launch Moxy Play from Telegram.',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    try {
      // 1. Generate 32-byte cryptographically secure random token and persist SHA-256 hash in PostgreSQL
      const { token } = await repo.createToken(telegramUserId);

      const inviteUrl = `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=ref_${token}`;
      const keyboard = new InlineKeyboard().url(
        'Share Invite Link',
        `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent(
          'Join me on Moxy Play for free multiplayer games!'
        )}`
      );

      await ctx.reply(
        `🎁 *Invite Friends to Moxy Play*\n\n` +
          `Share your personal invite link:\n${inviteUrl}\n\n` +
          `Play with friends once game rooms open!`,
        {
          parse_mode: 'Markdown',
          reply_markup: keyboard,
        }
      );
    } catch (err) {
      console.error(
        '[Bot:Invite] Failed to create referral token in repository:',
        err instanceof Error ? err.message : 'Database error'
      );
      await ctx.reply(
        '⚠️ An error occurred while generating your invitation link. Please try again shortly.',
        { parse_mode: 'Markdown' }
      );
    }
  });

  // Command: /rules
  bot.command('rules', async (ctx) => {
    await ctx.reply(
      `📖 *Moxy Play Rules*\n\n` +
        `Game rules and fair play standards are being finalized.\n\n` +
        `Official rules for each game (XO, Ludo, Chess, Connect Four, Rock Paper Scissors, and Trivia) will be published directly in the Mini App as each game engine becomes available at launch.`,
      { parse_mode: 'Markdown' }
    );
  });

  // Command: /privacy
  bot.command('privacy', async (ctx) => {
    await ctx.reply(
      `🔒 *Privacy Information*\n\n` +
        `Moxy Play receives your Telegram user ID and display name when you interact with the bot or open the Mini App to identify your account and establish game sessions.\n\n` +
        `All MVP games are free-to-play with zero monetary stakes.`,
      { parse_mode: 'Markdown' }
    );
  });

  // Command: /help
  bot.command('help', async (ctx) => {
    await ctx.reply(
      `ℹ️ *Moxy Play Help*\n\n` +
        `• /start — Launch the preview Mini App\n` +
        `• /games — View the game catalogue roadmap\n` +
        `• /invite — Generate your personal invite link\n` +
        `• /rules — Game rules information\n` +
        `• /privacy — Privacy information\n` +
        `• /language — Language support status\n\n` +
        `Community channels will open with the public release.`,
      { parse_mode: 'Markdown' }
    );
  });

  // Command: /language
  bot.command('language', async (ctx) => {
    await ctx.reply(
      `🌐 *Language Preferences*\n\n` +
        `Moxy Play currently operates in English.\n\n` +
        `Multi-language localization (including Amharic and Afaan Oromo) is planned for future stages after core game engine launch.`,
      { parse_mode: 'Markdown' }
    );
  });

  return bot;
}

export async function initializeBot(bot: Bot): Promise<void> {
  const env = loadEnv();

  // 1. Initialize bot identity in grammY
  if (!bot.isInited()) {
    await bot.init();
  }

  // 2. Register supported bot commands at startup
  await bot.api.setMyCommands([
    { command: 'start', description: 'Launch Moxy Play preview' },
    { command: 'games', description: 'View game catalogue roadmap' },
    { command: 'invite', description: 'Generate personal invite link' },
    { command: 'rules', description: 'Game rules information' },
    { command: 'privacy', description: 'Privacy information' },
    { command: 'language', description: 'Language support status' },
    { command: 'help', description: 'Support and instructions' },
  ]);

  // 3. Configure Telegram Menu Button where supported
  try {
    await bot.api.setChatMenuButton({
      menu_button: {
        type: 'web_app',
        text: 'Play',
        web_app: { url: env.WEB_APP_URL },
      },
    });
  } catch {
    // Menu button setup is optional if permissions are restricted
  }
}

export { buildBotServer, timingSafeCompare } from './server.js';
