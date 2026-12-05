import { KNOWN_GAMES } from '../db/matches.js';

export type GameAvailabilityStatus =
  | 'AVAILABLE'
  | 'TEMPORARILY_DISABLED'
  | 'COMING_SOON'
  | 'UNAVAILABLE_CONFIG'
  | 'UNAVAILABLE_OPERATIONAL';

export interface AuthoritativeGameEntry {
  id: string;
  slug: string;
  name: string;
  category: 'CLASSIC' | 'STRATEGY' | 'QUICK' | 'PARTY';
  description: string;
  players: string;
  icon: string;
  color: string;
  status: GameAvailabilityStatus;
  isPlayable: boolean;
  statusLabel: string;
  unavailableReason?: string;
}

export interface GameAvailabilityContext {
  nodeEnv?: string;
  triviaEnabled?: boolean;
  operationalDisabledSlugs?: readonly string[];
  configDisabledSlugs?: readonly string[];
  comingSoonSlugs?: readonly string[];
}

interface BaseGameMetadata {
  id: string;
  slug: string;
  aliases: readonly string[];
  name: string;
  category: AuthoritativeGameEntry['category'];
  description: string;
  players: string;
  icon: string;
  color: string;
}

const BASE_GAMES: readonly BaseGameMetadata[] = [
  {
    id: KNOWN_GAMES.xo.id,
    slug: 'xo',
    aliases: ['xo'],
    name: 'XO (Tic-Tac-Toe)',
    category: 'CLASSIC',
    description: 'Fast-paced 3x3 tactical duels. Outsmart your opponent in real-time.',
    players: '2 Players',
    icon: '⭕',
    color: 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30',
  },
  {
    id: KNOWN_GAMES.ludo.id,
    slug: 'ludo',
    aliases: ['ludo'],
    name: 'Ludo',
    category: 'CLASSIC',
    description: 'Roll the dice, race your tokens home, and capture opponents.',
    players: '2-4 Players',
    icon: '🎲',
    color: 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30',
  },
  {
    id: KNOWN_GAMES.chess.id,
    slug: 'chess',
    aliases: ['chess'],
    name: 'Chess',
    category: 'STRATEGY',
    description: 'Master the board with classic strategic maneuvers and standard chess rules.',
    players: '2 Players',
    icon: '♟️',
    color: 'bg-amber-600/20 text-amber-400 border border-amber-500/30',
  },
  {
    id: KNOWN_GAMES['connect-four'].id,
    slug: 'connect4',
    aliases: ['connect4', 'connect-four', 'c4'],
    name: 'Connect Four',
    category: 'STRATEGY',
    description: 'Drop discs and connect 4 of your color vertically, horizontally, or diagonally.',
    players: '2 Players',
    icon: '🔴',
    color: 'bg-rose-600/20 text-rose-400 border border-rose-500/30',
  },
  {
    id: KNOWN_GAMES.rps.id,
    slug: 'rps',
    aliases: ['rps', 'rock-paper-scissors'],
    name: 'Rock Paper Scissors',
    category: 'QUICK',
    description: 'Simultaneous move showdowns. Best of 3 or 5 rounds.',
    players: '2 Players',
    icon: '✂️',
    color: 'bg-cyan-600/20 text-cyan-400 border border-cyan-500/30',
  },
  {
    id: KNOWN_GAMES.trivia.id,
    slug: 'trivia',
    aliases: ['trivia', 'quick-trivia'],
    name: 'Quick Trivia',
    category: 'PARTY',
    description: 'Fast-paced multiplayer trivia. Answer fast for maximum points.',
    players: '2-8 Players',
    icon: '🧠',
    color: 'bg-purple-600/20 text-purple-400 border border-purple-500/30',
  },
];

export function getAuthoritativeGameCatalogue(
  ctx: GameAvailabilityContext = {}
): AuthoritativeGameEntry[] {
  const nodeEnv = ctx.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const triviaEnabled = ctx.triviaEnabled ?? nodeEnv !== 'production';
  const operationalDisabled = new Set(ctx.operationalDisabledSlugs ?? []);
  const configDisabled = new Set(ctx.configDisabledSlugs ?? []);
  const comingSoon = new Set(ctx.comingSoonSlugs ?? []);

  return BASE_GAMES.map((game) => {
    let status: GameAvailabilityStatus = 'AVAILABLE';
    let statusLabel = 'Available';
    let unavailableReason: string | undefined;

    if (operationalDisabled.has(game.slug)) {
      status = 'UNAVAILABLE_OPERATIONAL';
      statusLabel = 'Temporarily Unavailable';
      unavailableReason = `${game.name} is temporarily unavailable due to an operational issue.`;
    } else if (configDisabled.has(game.slug)) {
      status = 'UNAVAILABLE_CONFIG';
      statusLabel = 'Unavailable (Config)';
      unavailableReason = `${game.name} is unavailable due to environment configuration.`;
    } else if (comingSoon.has(game.slug)) {
      status = 'COMING_SOON';
      statusLabel = 'Coming Soon';
      unavailableReason = `${game.name} is coming soon.`;
    } else if (game.slug === 'trivia' && !triviaEnabled) {
      status = 'TEMPORARILY_DISABLED';
      statusLabel = 'Temporarily Disabled';
      unavailableReason =
        'Quick Trivia is temporarily disabled in production pending editorial review.';
    }

    return {
      id: game.id,
      slug: game.slug,
      name: game.name,
      category: game.category,
      description: game.description,
      players: game.players,
      icon: game.icon,
      color: game.color,
      status,
      isPlayable: status === 'AVAILABLE',
      statusLabel,
      ...(unavailableReason ? { unavailableReason } : {}),
    };
  });
}

export function getGameAvailability(
  gameIdOrSlug: string,
  ctx: GameAvailabilityContext = {}
): AuthoritativeGameEntry | null {
  const normalized = gameIdOrSlug.trim().toLowerCase();
  const base = BASE_GAMES.find(
    (g) => g.id.toLowerCase() === normalized || g.aliases.includes(normalized)
  );
  if (!base) return null;
  const catalogue = getAuthoritativeGameCatalogue(ctx);
  return catalogue.find((item) => item.id === base.id) ?? null;
}
