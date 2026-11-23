import React from 'react';

export interface LudoTokenDto {
  readonly id: number;
  readonly location: 'YARD' | 'TRACK' | 'HOME_TRACK' | 'HOME';
  readonly step: number;
}

export interface LudoPlayerDto {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly color: 'RED' | 'GREEN' | 'YELLOW' | 'BLUE';
  readonly tokens: readonly LudoTokenDto[];
}

export interface LudoGameViewProps {
  rulesetVersion: string;
  players: readonly LudoPlayerDto[];
  currentTurnPlayerId: string;
  currentDice: number | null;
  consecutiveSixes: number;
  waitingForMove: boolean;
  myPlayerId: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  winnerPlayerId: string | null;
  onRollDice: () => void;
  onMoveToken: (tokenId: number) => void;
  onResign?: () => void;
  disabled?: boolean;
}

const COLOR_STYLES: Record<string, { bg: string; border: string; text: string; dot: string }> = {
  RED: {
    bg: 'bg-rose-950/60',
    border: 'border-rose-500/50',
    text: 'text-rose-400',
    dot: 'bg-rose-500',
  },
  GREEN: {
    bg: 'bg-emerald-950/60',
    border: 'border-emerald-500/50',
    text: 'text-emerald-400',
    dot: 'bg-emerald-500',
  },
  YELLOW: {
    bg: 'bg-amber-950/60',
    border: 'border-amber-500/50',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
  },
  BLUE: {
    bg: 'bg-blue-950/60',
    border: 'border-blue-500/50',
    text: 'text-blue-400',
    dot: 'bg-blue-500',
  },
};

const DICE_DOTS: Record<number, string> = {
  1: '⚀',
  2: '⚁',
  3: '⚂',
  4: '⚃',
  5: '⚄',
  6: '⚅',
};

export const LudoGameView: React.FC<LudoGameViewProps> = ({
  rulesetVersion,
  players,
  currentTurnPlayerId,
  currentDice,
  consecutiveSixes,
  waitingForMove,
  myPlayerId,
  status,
  winnerPlayerId,
  onRollDice,
  onMoveToken,
  onResign,
  disabled = false,
}) => {
  const isMyTurn = currentTurnPlayerId === myPlayerId && status === 'IN_PROGRESS';
  const myPlayer = players.find((p) => p.playerId === myPlayerId);
  const activePlayer = players.find((p) => p.playerId === currentTurnPlayerId);

  // Determine which of my tokens are movable with current dice
  const isTokenMovable = (token: LudoTokenDto): boolean => {
    if (!isMyTurn || !waitingForMove || currentDice === null) return false;
    if (token.location === 'HOME') return false;
    if (token.location === 'YARD') return currentDice === 6;
    if (token.location === 'TRACK') {
      const remainingToHome = 51 - token.step;
      return currentDice <= remainingToHome + 5;
    }
    if (token.location === 'HOME_TRACK') {
      return currentDice === 5 - token.step;
    }
    return false;
  };

  return (
    <div className="flex flex-col items-center w-full max-w-sm sm:max-w-md mx-auto space-y-4 p-4">
      {/* Header Status */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              activePlayer ? COLOR_STYLES[activePlayer.color]?.dot : 'bg-slate-500'
            } ${isMyTurn ? 'animate-pulse' : ''}`}
          />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? winnerPlayerId === myPlayerId
                ? '🎉 Victory! You Won Ludo!'
                : `Defeat: ${players.find((p) => p.playerId === winnerPlayerId)?.displayName} Won`
              : isMyTurn
                ? waitingForMove
                  ? `Select a token to move (${currentDice})`
                  : 'Your Turn: Roll the Dice!'
                : `${activePlayer?.displayName}'s Turn`}
          </span>
        </div>
        {onResign && status === 'IN_PROGRESS' && (
          <button
            onClick={onResign}
            className="text-xs text-rose-400 hover:text-rose-300 font-medium transition"
          >
            Resign
          </button>
        )}
      </div>

      {/* Ruleset & Consecutive Sixes Notice */}
      <div className="w-full flex items-center justify-between px-3 text-[11px] text-slate-400">
        <span>
          Rules:{' '}
          {rulesetVersion === 'quick-2p-v1' ? 'Quick (2P, 2 Tokens)' : 'Standard (Ethiopian)'}
        </span>
        {consecutiveSixes > 0 && (
          <span className="text-amber-400 font-bold">
            {consecutiveSixes === 1 ? '🔥 1 Six rolled!' : '⚡ 2 Sixes rolled! (3 forfeits)'}
          </span>
        )}
      </div>

      {/* Player Roster Grid */}
      <div
        className={`w-full grid ${players.length === 2 ? 'grid-cols-2' : 'grid-cols-4'} gap-2 text-center text-xs`}
      >
        {players.map((p) => {
          const style = COLOR_STYLES[p.color] || COLOR_STYLES.RED!;
          const isTurn = currentTurnPlayerId === p.playerId && status === 'IN_PROGRESS';
          const homeTokens = p.tokens.filter((t) => t.location === 'HOME').length;

          return (
            <div
              key={p.playerId}
              className={`p-2 rounded-xl border ${
                isTurn
                  ? `${style.bg} ${style.border} shadow-sm`
                  : 'bg-slate-900/60 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-center gap-1 font-bold text-xs">
                <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                <span className={style.text}>{p.color}</span>
              </div>
              <div className="truncate font-medium text-[11px] text-slate-200">{p.displayName}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Home: {homeTokens}/{p.tokens.length}
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Dice & Token Board Section */}
      <div className="w-full p-4 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-4">
        {/* Dice Control Box */}
        <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800">
          <div className="flex items-center gap-3">
            <span className="text-4xl text-white select-none">
              {currentDice ? DICE_DOTS[currentDice] || currentDice : '🎲'}
            </span>
            <div>
              <div className="text-xs text-slate-400">Dice Value</div>
              <div className="text-lg font-bold text-white">
                {currentDice ? `${currentDice} Rolled` : 'Ready to Roll'}
              </div>
            </div>
          </div>

          {isMyTurn && !waitingForMove && (
            <button
              onClick={onRollDice}
              disabled={disabled}
              className="py-2.5 px-5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs shadow-lg transition active:scale-95 animate-bounce"
            >
              ROLL DICE
            </button>
          )}
        </div>

        {/* My Tokens Selection Box */}
        {myPlayer && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Your Tokens ({myPlayer.color})
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {myPlayer.tokens.map((token) => {
                const movable = isTokenMovable(token);

                let locationLabel = 'In Yard';
                if (token.location === 'TRACK') locationLabel = `Tile ${token.step}`;
                if (token.location === 'HOME_TRACK') locationLabel = `Home Run ${token.step}/5`;
                if (token.location === 'HOME') locationLabel = '✓ Finished';

                return (
                  <button
                    key={token.id}
                    type="button"
                    disabled={!movable || disabled}
                    onClick={() => onMoveToken(token.id)}
                    className={`p-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-1 ${
                      movable
                        ? 'bg-purple-950/80 border-purple-400 shadow-lg shadow-purple-950/50 scale-105 active:scale-95 cursor-pointer animate-pulse'
                        : token.location === 'HOME'
                          ? 'bg-emerald-950/40 border-emerald-500/40 opacity-80 cursor-default'
                          : 'bg-slate-950/60 border-slate-800 opacity-60 cursor-default'
                    }`}
                  >
                    <span className="text-xl">{token.location === 'HOME' ? '🏆' : '♟'}</span>
                    <span className="text-xs font-bold text-slate-200">Token #{token.id}</span>
                    <span className="text-[10px] text-slate-400">{locationLabel}</span>
                    {movable && (
                      <span className="text-[9px] font-bold text-emerald-400">MOVE NOW</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
