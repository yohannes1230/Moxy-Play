import React from 'react';
import { Users, Play } from 'lucide-react';

export interface GameInfo {
  slug: string;
  name: string;
  category: string;
  description: string;
  players: string;
  icon: string;
  color: string;
  status:
    | 'available'
    | 'coming_soon'
    | 'AVAILABLE'
    | 'TEMPORARILY_DISABLED'
    | 'COMING_SOON'
    | 'UNAVAILABLE_CONFIG'
    | 'UNAVAILABLE_OPERATIONAL'
    | 'PLANNED';
  isPlayable?: boolean;
  statusLabel?: string;
  unavailableReason?: string;
}

export interface GameCardProps {
  game: GameInfo;
  onSelect: (game: GameInfo) => void;
}

export const GameCard: React.FC<GameCardProps> = ({ game, onSelect }) => {
  const isAvailable =
    game.isPlayable !== undefined
      ? game.isPlayable
      : game.status === 'available' || game.status === 'AVAILABLE';
  const badgeText =
    game.statusLabel ??
    (game.status === 'TEMPORARILY_DISABLED'
      ? 'Temporarily Disabled'
      : game.status === 'UNAVAILABLE_OPERATIONAL' || game.status === 'UNAVAILABLE_CONFIG'
        ? 'Temporarily Unavailable'
        : 'Coming Soon');

  return (
    <div
      onClick={() => isAvailable && onSelect(game)}
      className={`relative group rounded-2xl p-4 border transition-all duration-200 overflow-hidden ${
        isAvailable
          ? 'bg-slate-900/80 border-slate-800 hover:border-purple-500/50 hover:bg-slate-800/80 cursor-pointer active:scale-[0.98]'
          : 'bg-slate-900/40 border-slate-800/50 opacity-60 cursor-not-allowed'
      }`}
    >
      <div className="flex items-start justify-between mb-3">
        <div
          className={`w-12 h-12 rounded-xl flex items-center justify-center text-2xl shadow-inner ${game.color}`}
        >
          {game.icon}
        </div>
        <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700/60">
          {game.category}
        </span>
      </div>

      <h3 className="font-bold text-base text-white group-hover:text-purple-300 transition-colors">
        {game.name}
      </h3>
      <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">{game.description}</p>

      <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
        <div className="flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-slate-400" />
          <span>{game.players}</span>
        </div>
        {isAvailable ? (
          <span className="flex items-center gap-1 text-purple-400 font-semibold group-hover:translate-x-0.5 transition-transform">
            Play <Play className="w-3 h-3 fill-current" />
          </span>
        ) : (
          <span className="text-amber-400/90 italic">{badgeText}</span>
        )}
      </div>
    </div>
  );
};
