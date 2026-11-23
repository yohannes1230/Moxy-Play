import React, { useState } from 'react';

export interface ChessGameViewProps {
  fen: string;
  currentTurnColor: 'w' | 'b';
  currentTurnPlayerId: string;
  myPlayerId: string;
  whitePlayerId: string;
  blackPlayerId: string;
  whitePlayerName?: string;
  blackPlayerName?: string;
  clocks: { w: number; b: number };
  isCheck: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
  status: 'IN_PROGRESS' | 'COMPLETED';
  winnerPlayerId: string | null;
  legalMoves?: ReadonlyArray<{ from: string; to: string; promotion?: string }>;
  onMove: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => void;
  onResign?: () => void;
  disabled?: boolean;
}

const PIECE_GLYPHS: Record<string, string> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

function parseFenBoard(fen: string): Array<string | null> {
  const [placement] = fen.split(' ');
  const board: Array<string | null> = new Array(64).fill(null);
  if (!placement) return board;

  const rows = placement.split('/');
  for (let r = 0; r < 8; r++) {
    const rowStr = rows[r] || '';
    let col = 0;
    for (let i = 0; i < rowStr.length; i++) {
      const char = rowStr[i]!;
      if (char >= '1' && char <= '8') {
        col += parseInt(char, 10);
      } else {
        board[r * 8 + col] = char;
        col++;
      }
    }
  }
  return board;
}

function coordToSquare(row: number, col: number): string {
  const file = String.fromCharCode('a'.charCodeAt(0) + col);
  const rank = 8 - row;
  return `${file}${rank}`;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

export const ChessGameView: React.FC<ChessGameViewProps> = ({
  fen,
  currentTurnColor,
  currentTurnPlayerId,
  myPlayerId,
  whitePlayerId,
  blackPlayerId,
  whitePlayerName = 'White',
  blackPlayerName = 'Black',
  clocks,
  isCheck,
  isCheckmate,
  isDraw,
  status,
  winnerPlayerId,
  legalMoves = [],
  onMove,
  onResign,
  disabled = false,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(
    null
  );

  const isMyTurn = currentTurnPlayerId === myPlayerId && status === 'IN_PROGRESS';
  const myColor: 'w' | 'b' | null =
    myPlayerId === whitePlayerId ? 'w' : myPlayerId === blackPlayerId ? 'b' : null;

  const boardPieces = parseFenBoard(fen);

  // Targets from currently selected square
  const validTargets = legalMoves.filter((m) => m.from === selectedSquare).map((m) => m.to);

  const handleSquareClick = (square: string, piece: string | null) => {
    if (!isMyTurn || disabled || status !== 'IN_PROGRESS') return;

    // If already selected and clicking a valid target
    if (selectedSquare && validTargets.includes(square)) {
      const isPromotionMove = legalMoves.some(
        (m) => m.from === selectedSquare && m.to === square && m.promotion !== undefined
      );

      if (isPromotionMove) {
        setPendingPromotion({ from: selectedSquare, to: square });
        return;
      }

      onMove(selectedSquare, square);
      setSelectedSquare(null);
      return;
    }

    // Otherwise select piece if it matches my color
    if (piece) {
      const isWhitePiece = piece === piece.toUpperCase();
      const pieceColor = isWhitePiece ? 'w' : 'b';
      if (pieceColor === myColor) {
        setSelectedSquare(square);
        return;
      }
    }

    setSelectedSquare(null);
  };

  const handlePromotionSelect = (promo: 'q' | 'r' | 'b' | 'n') => {
    if (pendingPromotion) {
      onMove(pendingPromotion.from, pendingPromotion.to, promo);
      setPendingPromotion(null);
      setSelectedSquare(null);
    }
  };

  return (
    <div className="flex flex-col items-center w-full max-w-sm sm:max-w-md mx-auto space-y-4 p-4">
      {/* Header Status */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              currentTurnColor === 'w' ? 'bg-amber-100' : 'bg-slate-500'
            } ${isMyTurn ? 'animate-pulse' : ''}`}
          />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? isCheckmate
                ? `Checkmate! ${winnerPlayerId === myPlayerId ? 'You Won!' : 'Opponent Won'}`
                : isDraw
                  ? 'Draw'
                  : `Game Over (${winnerPlayerId === myPlayerId ? 'Victory' : 'Defeat'})`
              : isCheck
                ? `Check! ${isMyTurn ? 'Your Turn' : "Opponent's Turn"}`
                : isMyTurn
                  ? `Your Turn (${myColor === 'w' ? 'White' : 'Black'})`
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

      {/* Clocks and Players */}
      <div className="w-full grid grid-cols-2 gap-2 text-center text-xs">
        <div
          className={`p-2.5 rounded-xl border ${
            currentTurnColor === 'w' && status === 'IN_PROGRESS'
              ? 'bg-amber-950/60 border-amber-400/50 text-amber-200 shadow-sm'
              : 'bg-slate-900/60 border-slate-800 text-slate-400'
          }`}
        >
          <div className="font-bold text-sm text-amber-200 truncate">{whitePlayerName} (White)</div>
          <div className="font-mono text-lg font-black text-white">{formatClock(clocks.w)}</div>
          {myColor === 'w' && <span className="text-[10px] text-slate-400">(You)</span>}
        </div>
        <div
          className={`p-2.5 rounded-xl border ${
            currentTurnColor === 'b' && status === 'IN_PROGRESS'
              ? 'bg-purple-950/60 border-purple-400/50 text-purple-200 shadow-sm'
              : 'bg-slate-900/60 border-slate-800 text-slate-400'
          }`}
        >
          <div className="font-bold text-sm text-purple-300 truncate">
            {blackPlayerName} (Black)
          </div>
          <div className="font-mono text-lg font-black text-white">{formatClock(clocks.b)}</div>
          {myColor === 'b' && <span className="text-[10px] text-slate-400">(You)</span>}
        </div>
      </div>

      {/* 8x8 Chessboard */}
      <div className="relative p-2 rounded-2xl bg-amber-950/80 border-4 border-amber-900/70 shadow-2xl">
        <div className="grid grid-cols-8 border border-amber-900/40">
          {Array.from({ length: 64 }).map((_, idx) => {
            const row = Math.floor(idx / 8);
            const col = idx % 8;
            const square = coordToSquare(row, col);
            const piece = boardPieces[idx] ?? null;

            const isLightSquare = (row + col) % 2 === 0;
            const isSelected = selectedSquare === square;
            const isTarget = validTargets.includes(square);

            return (
              <button
                key={square}
                type="button"
                onClick={() => handleSquareClick(square, piece)}
                className={`w-9 h-9 sm:w-12 sm:h-12 flex items-center justify-center text-2xl sm:text-3xl font-normal select-none relative transition ${
                  isLightSquare ? 'bg-amber-100 text-slate-900' : 'bg-amber-800/90 text-amber-100'
                } ${isSelected ? 'ring-4 ring-cyan-400 z-10' : ''}`}
              >
                {/* Piece Glyph */}
                {piece && (
                  <span
                    className={`drop-shadow-sm ${
                      piece === piece.toUpperCase()
                        ? 'text-amber-50 drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]'
                        : 'text-slate-900'
                    }`}
                  >
                    {PIECE_GLYPHS[piece] || piece}
                  </span>
                )}

                {/* Valid Target Dot or Ring */}
                {isTarget && (
                  <span
                    className={`absolute rounded-full pointer-events-none ${
                      piece
                        ? 'w-full h-full border-4 border-emerald-400/80'
                        : 'w-3 h-3 bg-emerald-500/80'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Promotion Modal */}
      {pendingPromotion && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl text-center space-y-3 shadow-2xl">
            <h4 className="font-bold text-sm text-white">Promote Pawn</h4>
            <div className="flex gap-2 justify-center">
              {[
                { type: 'q' as const, label: 'Queen', glyph: myColor === 'w' ? '♕' : '♛' },
                { type: 'r' as const, label: 'Rook', glyph: myColor === 'w' ? '♖' : '♜' },
                { type: 'b' as const, label: 'Bishop', glyph: myColor === 'w' ? '♗' : '♝' },
                { type: 'n' as const, label: 'Knight', glyph: myColor === 'w' ? '♘' : '♞' },
              ].map((p) => (
                <button
                  key={p.type}
                  onClick={() => handlePromotionSelect(p.type)}
                  className="w-14 h-16 rounded-xl bg-slate-950 border border-slate-800 hover:border-amber-400 flex flex-col items-center justify-center text-2xl transition active:scale-95"
                >
                  <span>{p.glyph}</span>
                  <span className="text-[10px] text-slate-400 font-semibold">{p.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
