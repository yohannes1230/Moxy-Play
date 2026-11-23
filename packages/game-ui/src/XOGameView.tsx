import React from 'react';

export interface XOGameViewProps {
  board: Array<'X' | 'O' | null>;
  currentTurn: string;
  myPlayerId: string;
  playerXId: string;
  playerOId: string;
  playerXName?: string;
  playerOName?: string;
  winningLine: [number, number, number] | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  winnerUserId: string | null;
  isDraw: boolean;
  onMakeMove: (cellIndex: number) => void;
  onResign?: () => void;
  disabled?: boolean;
}

export const XOGameView: React.FC<XOGameViewProps> = ({
  board,
  currentTurn,
  myPlayerId,
  playerXId,
  playerOId,
  playerXName = 'Player X',
  playerOName = 'Player O',
  winningLine,
  status,
  winnerUserId,
  isDraw,
  onMakeMove,
  onResign,
  disabled = false,
}) => {
  const isMyTurn = currentTurn === myPlayerId && status === 'IN_PROGRESS';
  const mySymbol = myPlayerId === playerXId ? 'X' : myPlayerId === playerOId ? 'O' : null;

  return (
    <div className="flex flex-col items-center w-full max-w-sm mx-auto space-y-4 p-4">
      {/* Turn & Status Header */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full ${isMyTurn ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`}
          />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? isDraw
                ? "Game Over: It's a Draw!"
                : winnerUserId === myPlayerId
                  ? '🎉 Victory! You Won!'
                  : 'Defeat: Opponent Won'
              : isMyTurn
                ? `Your Turn (${mySymbol})`
                : `Opponent's Turn (${mySymbol === 'X' ? 'O' : 'X'})`}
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

      {/* Players Bar */}
      <div className="w-full grid grid-cols-2 gap-2 text-center text-xs">
        <div
          className={`p-2.5 rounded-xl border ${
            currentTurn === playerXId && status === 'IN_PROGRESS'
              ? 'bg-cyan-950/50 border-cyan-500/50 text-cyan-200 shadow-sm shadow-cyan-900/30'
              : 'bg-slate-900/60 border-slate-800 text-slate-400'
          }`}
        >
          <div className="font-bold text-sm text-cyan-400">✕ (X)</div>
          <div className="truncate font-medium">{playerXName}</div>
          {myPlayerId === playerXId && <span className="text-[10px] text-cyan-300/80">(You)</span>}
        </div>
        <div
          className={`p-2.5 rounded-xl border ${
            currentTurn === playerOId && status === 'IN_PROGRESS'
              ? 'bg-purple-950/50 border-purple-500/50 text-purple-200 shadow-sm shadow-purple-900/30'
              : 'bg-slate-900/60 border-slate-800 text-slate-400'
          }`}
        >
          <div className="font-bold text-sm text-purple-400">◯ (O)</div>
          <div className="truncate font-medium">{playerOName}</div>
          {myPlayerId === playerOId && (
            <span className="text-[10px] text-purple-300/80">(You)</span>
          )}
        </div>
      </div>

      {/* 3x3 Grid Board */}
      <div className="relative p-3 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl backdrop-blur-md">
        <div className="grid grid-cols-3 gap-2.5">
          {board.map((cell, idx) => {
            const isWinningCell = winningLine?.includes(idx);
            const isClickable = !cell && isMyTurn && !disabled && status === 'IN_PROGRESS';

            return (
              <button
                key={idx}
                type="button"
                disabled={!isClickable}
                onClick={() => onMakeMove(idx)}
                aria-label={`Cell ${idx + 1}`}
                className={`w-20 h-20 sm:w-24 sm:h-24 rounded-2xl flex items-center justify-center text-3xl sm:text-4xl font-black transition-all select-none
                  ${
                    isWinningCell
                      ? 'bg-emerald-500/20 border-2 border-emerald-400 text-emerald-300 shadow-lg shadow-emerald-500/30 animate-pulse'
                      : cell === 'X'
                        ? 'bg-slate-950 border border-cyan-500/30 text-cyan-400 shadow-inner'
                        : cell === 'O'
                          ? 'bg-slate-950 border border-purple-500/30 text-purple-400 shadow-inner'
                          : isClickable
                            ? 'bg-slate-950/80 hover:bg-slate-800/80 border border-slate-700/60 hover:border-purple-400/60 active:scale-95 cursor-pointer shadow-sm'
                            : 'bg-slate-950/40 border border-slate-800/60 cursor-not-allowed opacity-75'
                  }`}
              >
                {cell === 'X' ? '✕' : cell === 'O' ? '◯' : ''}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
