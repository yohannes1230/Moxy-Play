import React from 'react';

export interface ConnectFourGameViewProps {
  board: ReadonlyArray<'RED' | 'YELLOW' | null>;
  currentTurnPlayerId: string;
  currentDisc: 'RED' | 'YELLOW';
  myPlayerId: string;
  players: ReadonlyArray<{ playerId: string; displayName: string; disc: 'RED' | 'YELLOW' }>;
  winningLine: readonly [number, number, number, number] | null;
  status: 'IN_PROGRESS' | 'COMPLETED';
  winnerPlayerId: string | null;
  isDraw: boolean;
  onDropDisc: (column: number) => void;
  onResign?: () => void;
  disabled?: boolean;
}

export const ConnectFourGameView: React.FC<ConnectFourGameViewProps> = ({
  board,
  currentTurnPlayerId,
  currentDisc,
  myPlayerId,
  players,
  winningLine,
  status,
  winnerPlayerId,
  isDraw,
  onDropDisc,
  onResign,
  disabled = false,
}) => {
  const winner = winnerPlayerId;
  const isMyTurn = currentTurnPlayerId === myPlayerId && status === 'IN_PROGRESS';
  const myPlayer = players.find((p) => p.playerId === myPlayerId);
  const myDisc = myPlayer?.disc;

  // Check if a column has space (top cell row 0 is empty)
  const isColumnAvailable = (col: number) => board[col] === null;

  return (
    <div className="flex flex-col items-center w-full max-w-md mx-auto space-y-4 p-4">
      {/* Header Status */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              currentDisc === 'RED' ? 'bg-rose-500' : 'bg-amber-400'
            } ${isMyTurn ? 'animate-pulse' : ''}`}
          />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? isDraw
                ? "Game Over: It's a Draw!"
                : winner === myPlayerId
                  ? '🎉 Victory! You Connected 4!'
                  : 'Defeat: Opponent Won'
              : isMyTurn
                ? `Your Turn (${myDisc})`
                : "Opponent's Turn"}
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
        {players.map((p) => {
          const isPlayerTurn = currentTurnPlayerId === p.playerId && status === 'IN_PROGRESS';
          const isRed = p.disc === 'RED';
          return (
            <div
              key={p.playerId}
              className={`p-2.5 rounded-xl border ${
                isPlayerTurn
                  ? isRed
                    ? 'bg-rose-950/60 border-rose-500/50 text-rose-200 shadow-sm shadow-rose-900/30'
                    : 'bg-amber-950/60 border-amber-500/50 text-amber-200 shadow-sm shadow-amber-900/30'
                  : 'bg-slate-900/60 border-slate-800 text-slate-400'
              }`}
            >
              <div className="flex items-center justify-center gap-1.5 font-bold text-sm">
                <span
                  className={`w-3 h-3 rounded-full ${isRed ? 'bg-rose-500' : 'bg-amber-400'}`}
                />
                <span className={isRed ? 'text-rose-400' : 'text-amber-400'}>{p.disc}</span>
              </div>
              <div className="truncate font-medium">{p.displayName}</div>
              {myPlayerId === p.playerId && (
                <span className="text-[10px] text-slate-400">(You)</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Connect Four Board Container */}
      <div className="relative p-3 rounded-3xl bg-blue-950/90 border-4 border-blue-700/80 shadow-2xl backdrop-blur-md">
        {/* Column Drop Buttons on top */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mb-2">
          {[0, 1, 2, 3, 4, 5, 6].map((col) => {
            const canDrop = isMyTurn && !disabled && isColumnAvailable(col);
            return (
              <button
                key={col}
                type="button"
                disabled={!canDrop}
                onClick={() => onDropDisc(col)}
                aria-label={`Drop disc in column ${col + 1}`}
                className={`py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center ${
                  canDrop
                    ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-md active:scale-95 cursor-pointer'
                    : 'bg-blue-900/30 text-blue-400/40 cursor-not-allowed'
                }`}
              >
                ▼
              </button>
            );
          })}
        </div>

        {/* 7 columns x 6 rows grid */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 bg-blue-900/90 p-2 sm:p-3 rounded-2xl border-2 border-blue-600/60">
          {Array.from({ length: 42 }).map((_, idx) => {
            const cell = board[idx];
            const isWinningDisc = winningLine?.includes(idx);

            return (
              <div
                key={idx}
                className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-slate-950/90 border-2 border-blue-950 flex items-center justify-center shadow-inner relative overflow-hidden"
              >
                {cell && (
                  <div
                    className={`w-full h-full rounded-full transition-all duration-300 transform scale-95 shadow-md flex items-center justify-center ${
                      cell === 'RED'
                        ? 'bg-gradient-to-br from-rose-500 to-rose-700 border border-rose-400'
                        : 'bg-gradient-to-br from-amber-300 to-amber-500 border border-amber-200'
                    } ${
                      isWinningDisc
                        ? 'ring-4 ring-emerald-400 animate-pulse scale-100 shadow-emerald-400/50'
                        : ''
                    }`}
                  >
                    {isWinningDisc && (
                      <span className="text-white text-xs sm:text-sm font-black">★</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
