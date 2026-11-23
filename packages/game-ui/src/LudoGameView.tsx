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

const COLOR_STYLES: Record<
  string,
  { bg: string; border: string; text: string; dot: string; glow: string }
> = {
  RED: {
    bg: 'bg-rose-950/60',
    border: 'border-rose-500/50',
    text: 'text-rose-400',
    dot: 'bg-rose-500',
    glow: 'ring-rose-400 shadow-rose-500/50',
  },
  GREEN: {
    bg: 'bg-emerald-950/60',
    border: 'border-emerald-500/50',
    text: 'text-emerald-400',
    dot: 'bg-emerald-500',
    glow: 'ring-emerald-400 shadow-emerald-500/50',
  },
  YELLOW: {
    bg: 'bg-amber-950/60',
    border: 'border-amber-500/50',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
    glow: 'ring-amber-400 shadow-amber-500/50',
  },
  BLUE: {
    bg: 'bg-blue-950/60',
    border: 'border-blue-500/50',
    text: 'text-blue-400',
    dot: 'bg-blue-500',
    glow: 'ring-blue-400 shadow-blue-500/50',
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

// 52 Track positions mapped to (row, col) on a 15x15 board
export const LUDO_TRACK_COORDS: ReadonlyArray<{ readonly r: number; readonly c: number }> = [
  /* 0..4: Left arm moving right */
  { r: 6, c: 1 }, // 0 (Red Start, Safe)
  { r: 6, c: 2 }, // 1
  { r: 6, c: 3 }, // 2
  { r: 6, c: 4 }, // 3
  { r: 6, c: 5 }, // 4
  /* 5..10: Top arm moving up */
  { r: 5, c: 6 }, // 5
  { r: 4, c: 6 }, // 6
  { r: 3, c: 6 }, // 7
  { r: 2, c: 6 }, // 8 (Safe)
  { r: 1, c: 6 }, // 9
  { r: 0, c: 6 }, // 10
  /* 11..12: Top turn */
  { r: 0, c: 7 }, // 11
  { r: 0, c: 8 }, // 12
  /* 13..17: Top arm moving down */
  { r: 1, c: 8 }, // 13 (Green Start, Safe)
  { r: 2, c: 8 }, // 14
  { r: 3, c: 8 }, // 15
  { r: 4, c: 8 }, // 16
  { r: 5, c: 8 }, // 17
  /* 18..23: Right arm moving right */
  { r: 6, c: 9 }, // 18
  { r: 6, c: 10 }, // 19
  { r: 6, c: 11 }, // 20
  { r: 6, c: 12 }, // 21 (Safe)
  { r: 6, c: 13 }, // 22
  { r: 6, c: 14 }, // 23
  /* 24..25: Right turn */
  { r: 7, c: 14 }, // 24
  { r: 8, c: 14 }, // 25
  /* 26..30: Right arm moving left */
  { r: 8, c: 13 }, // 26 (Yellow Start, Safe)
  { r: 8, c: 12 }, // 27
  { r: 8, c: 11 }, // 28
  { r: 8, c: 10 }, // 29
  { r: 8, c: 9 }, // 30
  /* 31..36: Bottom arm moving down */
  { r: 9, c: 8 }, // 31
  { r: 10, c: 8 }, // 32
  { r: 11, c: 8 }, // 33
  { r: 12, c: 8 }, // 34 (Safe)
  { r: 13, c: 8 }, // 35
  { r: 14, c: 8 }, // 36
  /* 37..38: Bottom turn */
  { r: 14, c: 7 }, // 37
  { r: 14, c: 6 }, // 38
  /* 39..43: Bottom arm moving up */
  { r: 13, c: 6 }, // 39 (Blue Start, Safe)
  { r: 12, c: 6 }, // 40
  { r: 11, c: 6 }, // 41
  { r: 10, c: 6 }, // 42
  { r: 9, c: 6 }, // 43
  /* 44..49: Left arm moving left */
  { r: 8, c: 5 }, // 44
  { r: 8, c: 4 }, // 45
  { r: 8, c: 3 }, // 46
  { r: 8, c: 2 }, // 47 (Safe)
  { r: 8, c: 1 }, // 48
  { r: 8, c: 0 }, // 49
  /* 50..51: Left turn */
  { r: 7, c: 0 }, // 50
  { r: 6, c: 0 }, // 51
];

// 8 Safe square track indices (0, 8, 13, 21, 26, 34, 39, 47)
export const LUDO_SAFE_SQUARE_SET = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

// Starting track squares per player seat (0: RED, 1: GREEN, 2: YELLOW, 3: BLUE)
export const START_SQUARES_MAP: Record<number, number> = {
  0: 0,
  1: 13,
  2: 26,
  3: 39,
};

// Home stretches for each player color leading to center triumph
export const HOME_STRETCH_COORDS: Record<
  string,
  ReadonlyArray<{ readonly r: number; readonly c: number }>
> = {
  RED: [
    { r: 7, c: 1 },
    { r: 7, c: 2 },
    { r: 7, c: 3 },
    { r: 7, c: 4 },
    { r: 7, c: 5 },
  ],
  GREEN: [
    { r: 1, c: 7 },
    { r: 2, c: 7 },
    { r: 3, c: 7 },
    { r: 4, c: 7 },
    { r: 5, c: 7 },
  ],
  YELLOW: [
    { r: 7, c: 13 },
    { r: 7, c: 12 },
    { r: 7, c: 11 },
    { r: 7, c: 10 },
    { r: 7, c: 9 },
  ],
  BLUE: [
    { r: 13, c: 7 },
    { r: 12, c: 7 },
    { r: 11, c: 7 },
    { r: 10, c: 7 },
    { r: 9, c: 7 },
  ],
};

// Yard resting spots for tokens inside quadrants
export const YARD_TOKEN_SLOTS: Record<
  string,
  ReadonlyArray<{ readonly r: number; readonly c: number }>
> = {
  RED: [
    { r: 2, c: 2 },
    { r: 2, c: 3 },
    { r: 3, c: 2 },
    { r: 3, c: 3 },
  ],
  GREEN: [
    { r: 2, c: 11 },
    { r: 2, c: 12 },
    { r: 3, c: 11 },
    { r: 3, c: 12 },
  ],
  YELLOW: [
    { r: 11, c: 11 },
    { r: 11, c: 12 },
    { r: 12, c: 11 },
    { r: 12, c: 12 },
  ],
  BLUE: [
    { r: 11, c: 2 },
    { r: 11, c: 3 },
    { r: 12, c: 2 },
    { r: 12, c: 3 },
  ],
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

  // Determine if a token is movable with current dice roll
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

  // Helper to map token to its exact (row, col) coordinates on the 15x15 board
  const getTokenCoords = (
    player: LudoPlayerDto,
    token: LudoTokenDto
  ): { r: number; c: number } | null => {
    if (token.location === 'YARD') {
      const slots = YARD_TOKEN_SLOTS[player.color];
      return slots?.[token.id] || null;
    }
    if (token.location === 'TRACK') {
      const startSquare = START_SQUARES_MAP[player.seat] ?? 0;
      const globalPos = (startSquare + token.step) % 52;
      return LUDO_TRACK_COORDS[globalPos] || null;
    }
    if (token.location === 'HOME_TRACK') {
      const stretch = HOME_STRETCH_COORDS[player.color];
      return stretch?.[token.step] || null;
    }
    if (token.location === 'HOME') {
      // Placed inside center triumph area (rows 6..8, cols 6..8)
      if (player.color === 'RED') return { r: 7, c: 6 };
      if (player.color === 'GREEN') return { r: 6, c: 7 };
      if (player.color === 'YELLOW') return { r: 7, c: 8 };
      if (player.color === 'BLUE') return { r: 8, c: 7 };
      return { r: 7, c: 7 };
    }
    return null;
  };

  // Build a lookup map of coordinates -> list of tokens on that square
  const tokensByCoord = React.useMemo(() => {
    const map = new Map<
      string,
      Array<{
        player: LudoPlayerDto;
        token: LudoTokenDto;
        movable: boolean;
      }>
    >();

    for (const p of players) {
      for (const t of p.tokens) {
        const coords = getTokenCoords(p, t);
        if (coords) {
          const key = `${coords.r},${coords.c}`;
          const list = map.get(key) || [];
          const movable = p.playerId === myPlayerId && isTokenMovable(t);
          list.push({ player: p, token: t, movable });
          map.set(key, list);
        }
      }
    }
    return map;
  }, [players, myPlayerId, isMyTurn, waitingForMove, currentDice]);

  // Generate 15x15 board cells
  const boardCells = React.useMemo(() => {
    const cells: Array<{
      r: number;
      c: number;
      type: 'YARD' | 'TRACK' | 'HOME_TRACK' | 'CENTER';
      color?: 'RED' | 'GREEN' | 'YELLOW' | 'BLUE';
      isSafe?: boolean;
      trackIndex?: number;
      yardSlotColor?: 'RED' | 'GREEN' | 'YELLOW' | 'BLUE';
    }> = [];

    // Track lookup map
    const trackCoordMap = new Map<string, number>();
    LUDO_TRACK_COORDS.forEach((coord, idx) => {
      trackCoordMap.set(`${coord.r},${coord.c}`, idx);
    });

    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        // 1. Center Finish Area (rows 6..8, cols 6..8)
        if (r >= 6 && r <= 8 && c >= 6 && c <= 8) {
          cells.push({ r, c, type: 'CENTER' });
          continue;
        }

        // 2. Red Yard (top-left: rows 0..5, cols 0..5)
        if (r < 6 && c < 6) {
          const isSlot = YARD_TOKEN_SLOTS.RED?.some((s) => s.r === r && s.c === c);
          cells.push({
            r,
            c,
            type: 'YARD',
            color: 'RED',
            yardSlotColor: isSlot ? 'RED' : undefined,
          });
          continue;
        }

        // 3. Green Yard (top-right: rows 0..5, cols 9..14)
        if (r < 6 && c >= 9) {
          const isSlot = YARD_TOKEN_SLOTS.GREEN?.some((s) => s.r === r && s.c === c);
          cells.push({
            r,
            c,
            type: 'YARD',
            color: 'GREEN',
            yardSlotColor: isSlot ? 'GREEN' : undefined,
          });
          continue;
        }

        // 4. Blue Yard (bottom-left: rows 9..14, cols 0..5)
        if (r >= 9 && c < 6) {
          const isSlot = YARD_TOKEN_SLOTS.BLUE?.some((s) => s.r === r && s.c === c);
          cells.push({
            r,
            c,
            type: 'YARD',
            color: 'BLUE',
            yardSlotColor: isSlot ? 'BLUE' : undefined,
          });
          continue;
        }

        // 5. Yellow Yard (bottom-right: rows 9..14, cols 9..14)
        if (r >= 9 && c >= 9) {
          const isSlot = YARD_TOKEN_SLOTS.YELLOW?.some((s) => s.r === r && s.c === c);
          cells.push({
            r,
            c,
            type: 'YARD',
            color: 'YELLOW',
            yardSlotColor: isSlot ? 'YELLOW' : undefined,
          });
          continue;
        }

        // 6. Home Stretches
        if (r === 7 && c >= 1 && c <= 5) {
          cells.push({ r, c, type: 'HOME_TRACK', color: 'RED' });
          continue;
        }
        if (c === 7 && r >= 1 && r <= 5) {
          cells.push({ r, c, type: 'HOME_TRACK', color: 'GREEN' });
          continue;
        }
        if (r === 7 && c >= 9 && c <= 13) {
          cells.push({ r, c, type: 'HOME_TRACK', color: 'YELLOW' });
          continue;
        }
        if (c === 7 && r >= 9 && r <= 13) {
          cells.push({ r, c, type: 'HOME_TRACK', color: 'BLUE' });
          continue;
        }

        // 7. Track Cells
        const trackIdx = trackCoordMap.get(`${r},${c}`);
        if (trackIdx !== undefined) {
          const isSafe = LUDO_SAFE_SQUARE_SET.has(trackIdx);
          let startColor: 'RED' | 'GREEN' | 'YELLOW' | 'BLUE' | undefined;
          if (trackIdx === 0) startColor = 'RED';
          if (trackIdx === 13) startColor = 'GREEN';
          if (trackIdx === 26) startColor = 'YELLOW';
          if (trackIdx === 39) startColor = 'BLUE';

          cells.push({
            r,
            c,
            type: 'TRACK',
            trackIndex: trackIdx,
            isSafe,
            color: startColor,
          });
          continue;
        }

        // Fallback generic cell
        cells.push({ r, c, type: 'TRACK' });
      }
    }
    return cells;
  }, []);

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

      {/* Complete 15x15 Interactive Ludo Board */}
      <div className="w-full p-2.5 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl flex flex-col items-center">
        <div
          role="grid"
          aria-label="Ludo 15x15 Board"
          className="w-full aspect-square max-w-[380px] grid grid-cols-[repeat(15,minmax(0,1fr))] grid-rows-[repeat(15,minmax(0,1fr))] gap-[1px] bg-slate-800/80 p-1 rounded-2xl border border-slate-700 select-none shadow-inner"
        >
          {boardCells.map((cell) => {
            const key = `${cell.r},${cell.c}`;
            const tokens = tokensByCoord.get(key) || [];

            // Background styles by quadrant and track
            let bgClass = 'bg-slate-950/80';
            if (cell.type === 'YARD') {
              if (cell.color === 'RED') bgClass = 'bg-rose-950/40';
              if (cell.color === 'GREEN') bgClass = 'bg-emerald-950/40';
              if (cell.color === 'YELLOW') bgClass = 'bg-amber-950/40';
              if (cell.color === 'BLUE') bgClass = 'bg-blue-950/40';
            } else if (cell.type === 'HOME_TRACK') {
              if (cell.color === 'RED') bgClass = 'bg-rose-900/60';
              if (cell.color === 'GREEN') bgClass = 'bg-emerald-900/60';
              if (cell.color === 'YELLOW') bgClass = 'bg-amber-900/60';
              if (cell.color === 'BLUE') bgClass = 'bg-blue-900/60';
            } else if (cell.type === 'CENTER') {
              bgClass = 'bg-gradient-to-br from-purple-900/80 via-slate-900 to-indigo-900/80';
            } else if (cell.color) {
              // Start squares on track
              if (cell.color === 'RED') bgClass = 'bg-rose-950/70 border border-rose-500/40';
              if (cell.color === 'GREEN')
                bgClass = 'bg-emerald-950/70 border border-emerald-500/40';
              if (cell.color === 'YELLOW') bgClass = 'bg-amber-950/70 border border-amber-500/40';
              if (cell.color === 'BLUE') bgClass = 'bg-blue-950/70 border border-blue-500/40';
            }

            return (
              <div
                key={key}
                className={`relative flex items-center justify-center rounded-[2px] transition-colors ${bgClass}`}
              >
                {/* Safe Square Shield Indicator */}
                {cell.isSafe && tokens.length === 0 && (
                  <span className="text-[7px] text-amber-400 select-none opacity-80">🛡️</span>
                )}

                {/* Yard Circle Slot Indicator */}
                {cell.yardSlotColor && tokens.length === 0 && (
                  <div
                    className={`w-3.5 h-3.5 rounded-full border border-dashed ${
                      cell.yardSlotColor === 'RED'
                        ? 'border-rose-500/50'
                        : cell.yardSlotColor === 'GREEN'
                          ? 'border-emerald-500/50'
                          : cell.yardSlotColor === 'YELLOW'
                            ? 'border-amber-500/50'
                            : 'border-blue-500/50'
                    }`}
                  />
                )}

                {/* Center Trophy Icon */}
                {cell.r === 7 && cell.c === 7 && tokens.length === 0 && (
                  <span className="text-[10px] select-none">🏆</span>
                )}

                {/* Render Tokens on Cell */}
                {tokens.length > 0 && (
                  <div className="flex items-center justify-center flex-wrap gap-[1px] w-full h-full p-[1px]">
                    {tokens.map(({ player, token, movable }) => {
                      const colorStyle = COLOR_STYLES[player.color] || COLOR_STYLES.RED!;
                      return (
                        <button
                          key={`${player.playerId}-${token.id}`}
                          type="button"
                          disabled={!movable || disabled}
                          onClick={() => {
                            if (movable && !disabled) {
                              onMoveToken(token.id);
                            }
                          }}
                          title={`${player.displayName}'s Token #${token.id} (${token.location})${
                            movable ? ' — Click to Move!' : ''
                          }`}
                          className={`w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full flex items-center justify-center text-[7px] sm:text-[8px] font-bold text-white transition-transform ${
                            colorStyle.dot
                          } ${
                            movable
                              ? 'ring-2 ring-emerald-300 ring-offset-1 ring-offset-slate-900 animate-pulse scale-110 cursor-pointer shadow-lg z-10'
                              : 'opacity-90 cursor-default'
                          }`}
                        >
                          {token.id}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Dice & Token Quick-Selection Section */}
      <div className="w-full p-4 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-4">
        {/* Dice Control Box */}
        <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800">
          <div className="flex items-center gap-3">
            <span className="text-4xl text-white select-none">
              {currentDice ? DICE_DOTS[currentDice] || currentDice : '🎲'}
            </span>
            <div>
              <div className="text-xs text-slate-400">Authoritative Dice</div>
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

        {/* My Tokens Quick-Selection Panel */}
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
