import React from 'react';
import { Gamepad2, User } from 'lucide-react';

export interface HeaderProps {
  displayName?: string;
  avatarUrl?: string | null;
  status?: string;
  onOpenProfile?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  displayName,
  avatarUrl,
  status,
  onOpenProfile,
}) => {
  return (
    <header className="px-4 py-3 bg-slate-900/60 backdrop-blur-md border-b border-slate-800 flex items-center justify-between sticky top-0 z-40">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-900/30">
          <Gamepad2 className="w-5 h-5 text-white" />
        </div>
        <div>
          <h1 className="font-bold text-base leading-tight text-white tracking-wide">Moxy Play</h1>
          <p className="text-[11px] text-purple-400 font-medium">Play. Challenge. Win.</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={onOpenProfile}
          className="flex items-center gap-2 bg-slate-800/80 hover:bg-slate-700/80 active:scale-[0.98] transition px-2.5 py-1.5 rounded-full border border-slate-700/60 cursor-pointer"
          title="Open Profile & Settings"
        >
          {avatarUrl ? (
            <img src={avatarUrl} alt="Avatar" className="w-6 h-6 rounded-full object-cover" />
          ) : (
            <div className="w-6 h-6 rounded-full bg-purple-900/80 flex items-center justify-center text-purple-300">
              <User className="w-3.5 h-3.5" />
            </div>
          )}
          <span className="text-xs font-medium text-slate-200 max-w-[100px] truncate">
            {displayName || 'Player'}
          </span>
          {status && (
            <span
              className={`w-2 h-2 rounded-full ${
                status === 'ACTIVE' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
          )}
        </button>
      </div>
    </header>
  );
};
