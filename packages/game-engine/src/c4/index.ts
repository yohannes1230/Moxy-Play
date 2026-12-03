import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';

export type C4Disc = 'R' | 'Y'; // Red (Player 1) or Yellow (Player 2)
export type C4Cell = C4Disc | null;

export const C4_ROWS = 6;
export const C4_COLS = 7;
export const C4_TOTAL_CELLS = 42;

export interface C4PlayerInfo {
  readonly playerId: string;
  readonly displayName: string;
  readonly disc: C4Disc;
  readonly seat: number;
}

export interface C4State {
  readonly matchId: string;
  readonly board: readonly C4Cell[]; // Length 42, index = row * 7 + col
  readonly players: readonly [C4PlayerInfo, C4PlayerInfo];
  readonly currentTurnPlayerId: string;
  readonly currentDisc: C4Disc;
  readonly winningLine: readonly [number, number, number, number] | null;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly outcome: GameOutcome | null;
  readonly turnTimeoutSeconds: number;
  readonly deadlineAtMs: number;
}

export type C4Action =
  { readonly type: 'DROP_DISC'; readonly column: number } | { readonly type: 'RESIGN' };

export interface C4PublicState {
  readonly matchId: string;
  readonly board: readonly C4Cell[];
  readonly players: readonly C4PlayerInfo[];
  readonly currentTurnPlayerId: string;
  readonly currentDisc: C4Disc;
  readonly winningLine: readonly [number, number, number, number] | null;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalActions: readonly C4Action[];
}

/**
 * Pre-computes all 69 possible winning lines (4-in-a-row) on a 7x6 Connect Four board:
 * - 24 Horizontal lines
 * - 21 Vertical lines
 * - 12 Down-Right diagonal lines
 * - 12 Up-Right diagonal lines
 */
export function generateC4WinningLines(): ReadonlyArray<readonly [number, number, number, number]> {
  const lines: Array<[number, number, number, number]> = [];

  const cell = (r: number, c: number) => r * C4_COLS + c;

  // 1. Horizontal lines (6 rows * 4 start cols = 24 lines)
  for (let r = 0; r < C4_ROWS; r++) {
    for (let c = 0; c <= C4_COLS - 4; c++) {
      lines.push([cell(r, c), cell(r, c + 1), cell(r, c + 2), cell(r, c + 3)]);
    }
  }

  // 2. Vertical lines (7 cols * 3 start rows = 21 lines)
  for (let c = 0; c < C4_COLS; c++) {
    for (let r = 0; r <= C4_ROWS - 4; r++) {
      lines.push([cell(r, c), cell(r + 1, c), cell(r + 2, c), cell(r + 3, c)]);
    }
  }

  // 3. Diagonal Down-Right (\) (3 rows * 4 cols = 12 lines)
  for (let r = 0; r <= C4_ROWS - 4; r++) {
    for (let c = 0; c <= C4_COLS - 4; c++) {
      lines.push([cell(r, c), cell(r + 1, c + 1), cell(r + 2, c + 2), cell(r + 3, c + 3)]);
    }
  }

  // 4. Diagonal Up-Right (/) (3 rows * 4 cols = 12 lines)
  for (let r = 3; r < C4_ROWS; r++) {
    for (let c = 0; c <= C4_COLS - 4; c++) {
      lines.push([cell(r, c), cell(r - 1, c + 1), cell(r - 2, c + 2), cell(r - 3, c + 3)]);
    }
  }

  return lines;
}

export const C4_WINNING_LINES = generateC4WinningLines();

export function checkC4WinningLine(
  board: readonly C4Cell[]
): readonly [number, number, number, number] | null {
  for (const line of C4_WINNING_LINES) {
    const [a, b, c, d] = line;
    const disc = board[a];
    if (disc && disc === board[b] && disc === board[c] && disc === board[d]) {
      return line;
    }
  }
  return null;
}

export class ConnectFourEngine implements GameDefinition<C4State, C4Action, C4PublicState> {
  public readonly id = 'connect-four';
  public readonly rulesetVersion = 'standard-7x6-v1';
  public readonly minPlayers = 2;
  public readonly maxPlayers = 2;

  public createInitialState(
    players: readonly PlayerRef[],
    setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): C4State {
    if (players.length !== 2) {
      throw new Error(`Connect Four requires exactly 2 players, received ${players.length}`);
    }

    const p0 = players[0]!;
    const p1 = players[1]!;

    const player0Info: C4PlayerInfo = {
      playerId: p0.id,
      displayName: p0.displayName,
      disc: 'R',
      seat: 0,
    };
    const player1Info: C4PlayerInfo = {
      playerId: p1.id,
      displayName: p1.displayName,
      disc: 'Y',
      seat: 1,
    };

    const startingSeat = options?.startingPlayerSeat ?? 0;
    const startPlayer = startingSeat === 1 ? player1Info : player0Info;

    const board: C4Cell[] = Array(C4_TOTAL_CELLS).fill(null);
    const serverTimestampMs = options?.serverTimestampMs || 0;
    const turnTimeoutSeconds = setup?.turnTimeoutSeconds || 15;

    return {
      matchId: options?.matchId || 'c4-match-initial',
      board,
      players: [player0Info, player1Info],
      currentTurnPlayerId: startPlayer.playerId,
      currentDisc: startPlayer.disc,
      winningLine: null,
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winnerPlayerId: null,
      isDraw: false,
      outcome: null,
      turnTimeoutSeconds,
      deadlineAtMs: serverTimestampMs + turnTimeoutSeconds * 1000,
    };
  }

  public validateAction(
    state: C4State,
    actorUserId: string,
    action: C4Action | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return { valid: false, errorCode: 'GAME_OVER', errorMessage: 'Match is already completed' };
    }

    if (action.type === 'TIMEOUT_EXPIRED') {
      return { valid: true };
    }

    if (actorUserId !== state.currentTurnPlayerId) {
      return { valid: false, errorCode: 'NOT_YOUR_TURN', errorMessage: 'It is not your turn' };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'DROP_DISC') {
      if (typeof action.column !== 'number' || action.column < 0 || action.column >= C4_COLS) {
        return {
          valid: false,
          errorCode: 'OUT_OF_BOUNDS',
          errorMessage: `Column must be between 0 and ${C4_COLS - 1}`,
        };
      }

      // Check if column is already full (top cell row 0 is occupied)
      const topCellIndex = action.column;
      if (state.board[topCellIndex] !== null) {
        return {
          valid: false,
          errorCode: 'COLUMN_FULL',
          errorMessage: `Column ${action.column} is full`,
        };
      }

      return { valid: true };
    }

    return { valid: false, errorCode: 'UNKNOWN_ACTION' };
  }

  public reduce(state: C4State, envelope: ActionEnvelope<C4Action>): C4State {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;
    const now = envelope.serverTimestampMs;
    const deadlineAtMs = now + state.turnTimeoutSeconds * 1000;

    // 1. Timeout Expiration
    if (action.type === 'TIMEOUT_EXPIRED') {
      const winner = state.players.find((p) => p.playerId !== state.currentTurnPlayerId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'TIMEOUT',
        completedAtMs: now,
      };
      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 2. Resignation
    if (action.type === 'RESIGN') {
      const winner = state.players.find((p) => p.playerId !== envelope.actorUserId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'RESIGN',
        completedAtMs: now,
      };
      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 3. Drop Disc
    if (action.type === 'DROP_DISC') {
      const col = action.column;
      const nextBoard = [...state.board];

      // Gravity placement: find lowest vacant row (from row 5 down to 0)
      let landingRow = -1;
      for (let r = C4_ROWS - 1; r >= 0; r--) {
        const idx = r * C4_COLS + col;
        if (nextBoard[idx] === null) {
          landingRow = r;
          nextBoard[idx] = state.currentDisc;
          break;
        }
      }

      if (landingRow === -1) {
        return state; // Column was full
      }

      // Check win condition
      const winningLine = checkC4WinningLine(nextBoard);
      if (winningLine) {
        const outcome: GameOutcome = {
          winnerPlayerId: state.currentTurnPlayerId,
          isDraw: false,
          reason: 'WIN',
          completedAtMs: now,
        };
        return {
          ...state,
          board: nextBoard,
          winningLine,
          winnerPlayerId: state.currentTurnPlayerId,
          isDraw: false,
          status: 'COMPLETED',
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      // Check draw condition (all 42 cells full)
      const isDraw = nextBoard.every((cell) => cell !== null);
      if (isDraw) {
        const outcome: GameOutcome = {
          winnerPlayerId: null,
          isDraw: true,
          reason: 'DRAW',
          completedAtMs: now,
        };
        return {
          ...state,
          board: nextBoard,
          winningLine: null,
          winnerPlayerId: null,
          isDraw: true,
          status: 'COMPLETED',
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      // Turn advances to other player
      const nextPlayer = state.players.find((p) => p.playerId !== state.currentTurnPlayerId)!;
      return {
        ...state,
        board: nextBoard,
        currentTurnPlayerId: nextPlayer.playerId,
        currentDisc: nextPlayer.disc,
        stateVersion: nextVersion,
        deadlineAtMs,
      };
    }

    return state;
  }

  public maskStateForPlayer(state: C4State, playerId: string): C4PublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: C4State, viewerUserId: string): C4PublicState {
    return {
      matchId: state.matchId,
      board: state.board,
      players: state.players,
      currentTurnPlayerId: state.currentTurnPlayerId,
      currentDisc: state.currentDisc,
      winningLine: state.winningLine,
      stateVersion: state.stateVersion,
      status: state.status,
      winnerPlayerId: state.winnerPlayerId,
      isDraw: state.isDraw,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalActions: this.getLegalActions(state, viewerUserId),
    };
  }

  public getLegalActions(state: C4State, playerId: string): readonly C4Action[] {
    if (state.status !== 'IN_PROGRESS' || state.currentTurnPlayerId !== playerId) {
      return [];
    }

    const actions: C4Action[] = [];
    for (let c = 0; c < C4_COLS; c++) {
      if (state.board[c] === null) {
        actions.push({ type: 'DROP_DISC', column: c });
      }
    }
    actions.push({ type: 'RESIGN' });
    return actions;
  }

  public getOutcome(state: C4State): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: C4State): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') return null;
    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('connect-four', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      targetPlayerId: state.currentTurnPlayerId,
      policy: 'FORFEIT',
    };
  }
}

export const connectFourEngine = new ConnectFourEngine();
