import React, { useState, useEffect } from 'react';
import { Header } from './components/Header.js';
import { MockAuthBadge } from './components/MockAuthBadge.js';
import { GameCard, type GameInfo } from './components/GameCard.js';
import { Sparkles, Trophy } from 'lucide-react';

const CATALOG: GameInfo[] = [
  {
    slug: 'xo',
    name: 'XO (Tic-Tac-Toe)',
    category: 'QUICK',
    description: 'Fast-paced tactical duels. Place 3 in a line to claim victory.',
    players: '2 Players',
    icon: '⭕',
    color: 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30',
    status: 'coming_soon',
  },
  {
    slug: 'ludo',
    name: 'Ludo',
    category: 'BOARD',
    description: 'Roll the dice, race your tokens home, and capture opponents.',
    players: '2-4 Players',
    icon: '🎲',
    color: 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30',
    status: 'coming_soon',
  },
  {
    slug: 'chess',
    name: 'Chess',
    category: 'STRATEGY',
    description:
      'Master the board with classic strategic maneuvers and standard chess rules (Planned).',
    players: '2 Players',
    icon: '♟️',
    color: 'bg-amber-600/20 text-amber-400 border border-amber-500/30',
    status: 'coming_soon',
  },
  {
    slug: 'connect4',
    name: 'Connect Four',
    category: 'STRATEGY',
    description: 'Drop discs and connect 4 of your color vertically, horizontally, or diagonally.',
    players: '2 Players',
    icon: '🔴',
    color: 'bg-rose-600/20 text-rose-400 border border-rose-500/30',
    status: 'coming_soon',
  },
  {
    slug: 'rps',
    name: 'Rock Paper Scissors',
    category: 'QUICK',
    description: 'Simultaneous move showdowns. Best of 3 or 5 rounds.',
    players: '2 Players',
    icon: '✂️',
    color: 'bg-cyan-600/20 text-cyan-400 border border-cyan-500/30',
    status: 'coming_soon',
  },
  {
    slug: 'trivia',
    name: 'Quick Trivia',
    category: 'PARTY',
    description: 'Fast-paced multiplayer trivia. Answer fast for maximum points.',
    players: '2-8 Players',
    icon: '🧠',
    color: 'bg-purple-600/20 text-purple-400 border border-purple-500/30',
    status: 'coming_soon',
  },
];

export const App: React.FC = () => {
  const [selectedGame, setSelectedGame] = useState<GameInfo | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isDevMock, setIsDevMock] = useState(false);
  const [userProfile, setUserProfile] = useState<{ displayName: string; username?: string }>({
    displayName: 'Player',
  });

  useEffect(() => {
    // Check for Telegram WebApp environment
    const tg = (
      window as unknown as {
        Telegram?: {
          WebApp?: { initDataUnsafe?: { user?: { first_name: string; username?: string } } };
        };
      }
    ).Telegram?.WebApp;
    if (tg?.initDataUnsafe?.user) {
      setUserProfile({
        displayName: tg.initDataUnsafe.user.first_name,
        username: tg.initDataUnsafe.user.username,
      });
    } else if (import.meta.env.DEV) {
      setIsDevMock(true);
      setUserProfile({
        displayName: 'Test Player 1',
        username: 'test_player_1',
      });
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-slate-950">
      <MockAuthBadge isDevMock={isDevMock} mockUsername={userProfile.username} />
      <Header displayName={userProfile.displayName} />

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-6">
        {/* Banner */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-purple-900/60 via-slate-900/80 to-slate-900 border border-purple-500/20 p-5 shadow-xl">
          <div className="relative z-10 space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-medium border border-purple-500/30">
              <Sparkles className="w-3.5 h-3.5 text-purple-400" />
              <span>100% Free-to-Play</span>
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              Multiplayer Gaming Coming to Telegram
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-md">
              Preview our upcoming game catalog. Real-time multiplayer rooms and matchmaking will
              launch in future releases.
            </p>
          </div>
          <div className="absolute right-3 -bottom-2 text-7xl opacity-15 select-none pointer-events-none">
            🎮
          </div>
        </section>

        {/* Catalog Section */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-purple-400" />
              <h2 className="font-semibold text-sm text-slate-200 uppercase tracking-wider">
                Game Catalog
              </h2>
            </div>
            <span className="text-xs text-slate-500">{CATALOG.length} Games</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {CATALOG.map((game) => (
              <GameCard key={game.slug} game={game} onSelect={(g) => setSelectedGame(g)} />
            ))}
          </div>
        </section>

        {/* Selected Game Modal/Lobby */}
        {selectedGame && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl animate-in fade-in slide-in-from-bottom duration-200">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">{selectedGame.icon}</span>
                  <div>
                    <h3 className="font-bold text-lg text-white">{selectedGame.name}</h3>
                    <p className="text-xs text-slate-400">{selectedGame.players}</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSelectedGame(null);
                    setActionNotice(null);
                  }}
                  className="w-8 h-8 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-sm"
                  aria-label="Close modal"
                >
                  ✕
                </button>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{selectedGame.description}</p>

              {actionNotice && (
                <div className="p-3 rounded-xl bg-purple-950/60 border border-purple-500/30 text-purple-200 text-xs flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />
                  <span>{actionNotice}</span>
                </div>
              )}

              <div className="pt-2 flex flex-col gap-2">
                <button
                  onClick={() =>
                    setActionNotice('Quick matchmaking is arriving in the next release!')
                  }
                  className="w-full py-3 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] transition font-semibold text-sm text-white shadow-lg shadow-purple-600/30"
                >
                  Find Quick Match
                </button>
                <button
                  onClick={() =>
                    setActionNotice('Private room lobbies will be available in the next release!')
                  }
                  className="w-full py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] transition font-semibold text-sm text-slate-200 border border-slate-700"
                >
                  Create Private Room
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
