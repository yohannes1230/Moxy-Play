import { Chess } from 'chess.js';
import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';

export type ChessColor = 'w' | 'b';

export interface ChessMoveRecord {
  readonly san: string;
  readonly from: string;
  readonly to: string;
  readonly promotion?: string;
  readonly timestampMs: number;
}

export interface ChessState {
  readonly matchId: string;
  readonly fen: string;
  readonly whitePlayerId: string;
  readonly blackPlayerId: string;
  readonly currentTurnColor: ChessColor;
  readonly currentTurnPlayerId: string;
  readonly clocks: { readonly w: number; readonly b: number }; // Milliseconds remaining
  readonly incrementMs: number;
  readonly lastMoveTimestampMs: number;
  readonly moveHistory: readonly ChessMoveRecord[];
  readonly positionCounts?: Readonly<Record<string, number>>;
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isStalemate: boolean;
  readonly isDraw: boolean;
  readonly drawReason:
    'STALEMATE' | 'INSUFFICIENT_MATERIAL' | 'THREEFOLD_REPETITION' | 'FIFTY_MOVES' | null;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly turnTimeoutSeconds: number;
  readonly deadlineAtMs: number;
}

export type ChessAction =
  | {
      readonly type: 'MOVE';
      readonly from: string;
      readonly to: string;
      readonly promotion?: 'q' | 'r' | 'b' | 'n';
    }
  | { readonly type: 'RESIGN' };

export interface ChessPublicState {
  readonly matchId: string;
  readonly fen: string;
  readonly whitePlayerId: string;
  readonly blackPlayerId: string;
  readonly currentTurnColor: ChessColor;
  readonly currentTurnPlayerId: string;
  readonly clocks: { readonly w: number; readonly b: number };
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isDraw: boolean;
  readonly drawReason: string | null;
  readonly moveHistory: readonly ChessMoveRecord[];
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalMoves: readonly {
    readonly from: string;
    readonly to: string;
    readonly promotion?: string;
  }[];
}

export const INITIAL_CHESS_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function chessPositionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export class ChessEngine implements GameDefinition<ChessState, ChessAction, ChessPublicState> {
  public readonly id = 'chess';
  public readonly rulesetVersion = 'standard-fide-v1';
  public readonly minPlayers = 2;
  public readonly maxPlayers = 2;

  public createInitialState(
    players: readonly PlayerRef[],
    setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): ChessState {
    if (players.length !== 2) {
      throw new Error(`Chess requires exactly 2 players, received ${players.length}`);
    }

    const whiteIdx = options?.startingPlayerSeat === 1 ? 1 : 0;
    const blackIdx = whiteIdx === 0 ? 1 : 0;

    const whitePlayerId = players[whiteIdx]!.id;
    const blackPlayerId = players[blackIdx]!.id;

    // Time controls: default 5 minutes (300,000 ms) + 2s increment
    const initialClockMs = (setup?.turnTimeoutSeconds ? setup.turnTimeoutSeconds : 300) * 1000;
    const incrementMs = 2000;
    const serverTimestampMs = options?.serverTimestampMs || 0;

    return {
      matchId: options?.matchId || 'chess-match-initial',
      fen: INITIAL_CHESS_FEN,
      whitePlayerId,
      blackPlayerId,
      currentTurnColor: 'w',
      currentTurnPlayerId: whitePlayerId,
      clocks: { w: initialClockMs, b: initialClockMs },
      incrementMs,
      lastMoveTimestampMs: serverTimestampMs,
      moveHistory: [],
      positionCounts: { [chessPositionKey(INITIAL_CHESS_FEN)]: 1 },
      isCheck: false,
      isCheckmate: false,
      isStalemate: false,
      isDraw: false,
      drawReason: null,
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winnerPlayerId: null,
      outcome: null,
      turnTimeoutSeconds: 300,
      deadlineAtMs: serverTimestampMs + initialClockMs,
    };
  }

  public validateAction(
    state: ChessState,
    actorUserId: string,
    action: ChessAction | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return { valid: false, errorCode: 'GAME_OVER', errorMessage: 'Match is already completed' };
    }

    if (action.type === 'TIMEOUT_EXPIRED') {
      return { valid: true };
    }

    if (actorUserId !== state.currentTurnPlayerId) {
      return {
        valid: false,
        errorCode: 'NOT_YOUR_TURN',
        errorMessage: 'It is not your turn to move',
      };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'MOVE') {
      const chess = new Chess(state.fen);
      try {
        const move = chess.move({
          from: action.from,
          to: action.to,
          promotion: action.promotion || 'q',
        });
        if (!move) {
          return {
            valid: false,
            errorCode: 'ILLEGAL_MOVE',
            errorMessage: `Move ${action.from}-${action.to} is not legal in current position`,
          };
        }
        return { valid: true };
      } catch {
        return {
          valid: false,
          errorCode: 'ILLEGAL_MOVE',
          errorMessage: `Move ${action.from}-${action.to} is invalid`,
        };
      }
    }

    return { valid: false, errorCode: 'UNKNOWN_ACTION' };
  }

  public reduce(state: ChessState, envelope: ActionEnvelope<ChessAction>): ChessState {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;
    const now = envelope.serverTimestampMs;

    // 1. Timeout Expiration
    if (action.type === 'TIMEOUT_EXPIRED') {
      const winner = state.currentTurnColor === 'w' ? state.blackPlayerId : state.whitePlayerId;
      const outcome: GameOutcome = {
        winnerPlayerId: winner,
        isDraw: false,
        reason: 'TIMEOUT',
        completedAtMs: now,
      };
      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 2. Resignation
    if (action.type === 'RESIGN') {
      const winner =
        envelope.actorUserId === state.whitePlayerId ? state.blackPlayerId : state.whitePlayerId;
      const outcome: GameOutcome = {
        winnerPlayerId: winner,
        isDraw: false,
        reason: 'RESIGN',
        completedAtMs: now,
      };
      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winner,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // 3. Move Execution
    if (action.type === 'MOVE') {
      const chess = new Chess(state.fen);
      const move = chess.move({
        from: action.from,
        to: action.to,
        promotion: action.promotion || 'q',
      });

      if (!move) {
        return state;
      }

      // Authoritative turn clock deduction (FIDE: increment only applies if move made within time)
      const elapsedMs = Math.max(0, now - state.lastMoveTimestampMs);
      const activeColor = state.currentTurnColor;
      const remainingBeforeIncrement = state.clocks[activeColor] - elapsedMs;

      // Check for clock expiry / flag fall
      if (remainingBeforeIncrement <= 0) {
        const nextClocks = {
          ...state.clocks,
          [activeColor]: 0,
        };
        const winner = activeColor === 'w' ? state.blackPlayerId : state.whitePlayerId;
        const outcome: GameOutcome = {
          winnerPlayerId: winner,
          isDraw: false,
          reason: 'TIMEOUT',
          completedAtMs: now,
        };
        return {
          ...state,
          fen: chess.fen(),
          clocks: nextClocks,
          status: 'COMPLETED',
          winnerPlayerId: winner,
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      const newClock = remainingBeforeIncrement + state.incrementMs;
      const nextClocks = {
        ...state.clocks,
        [activeColor]: newClock,
      };

      const nextFen = chess.fen();
      const posKey = chessPositionKey(nextFen);
      const nextPositionCounts: Record<string, number> = {
        ...(state.positionCounts || { [chessPositionKey(state.fen)]: 1 }),
        [posKey]: (state.positionCounts?.[posKey] ?? 0) + 1,
      };
      const isCheck = chess.inCheck();
      const isCheckmate = chess.isCheckmate();
      const isStalemate = chess.isStalemate();
      const isThreefold = nextPositionCounts[posKey]! >= 3 || chess.isThreefoldRepetition();
      const isInsufficient = chess.isInsufficientMaterial();
      const isDraw = chess.isDraw() || isThreefold;

      let drawReason:
        'STALEMATE' | 'INSUFFICIENT_MATERIAL' | 'THREEFOLD_REPETITION' | 'FIFTY_MOVES' | null =
        null;
      if (isStalemate) drawReason = 'STALEMATE';
      else if (isInsufficient) drawReason = 'INSUFFICIENT_MATERIAL';
      else if (isThreefold) drawReason = 'THREEFOLD_REPETITION';
      else if (isDraw) drawReason = 'FIFTY_MOVES';

      const nextTurnColor: ChessColor = chess.turn() as ChessColor;
      const nextTurnPlayerId = nextTurnColor === 'w' ? state.whitePlayerId : state.blackPlayerId;

      const moveRecord: ChessMoveRecord = {
        san: move.san,
        from: move.from,
        to: move.to,
        promotion: move.promotion,
        timestampMs: now,
      };

      const nextHistory = [...state.moveHistory, moveRecord];

      if (isCheckmate) {
        const winner = state.currentTurnPlayerId;
        const outcome: GameOutcome = {
          winnerPlayerId: winner,
          isDraw: false,
          reason: 'WIN',
          completedAtMs: now,
        };
        return {
          ...state,
          fen: nextFen,
          clocks: nextClocks,
          lastMoveTimestampMs: now,
          moveHistory: nextHistory,
          positionCounts: nextPositionCounts,
          isCheck,
          isCheckmate: true,
          isDraw: false,
          status: 'COMPLETED',
          winnerPlayerId: winner,
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      if (isDraw) {
        const outcome: GameOutcome = {
          winnerPlayerId: null,
          isDraw: true,
          reason: 'DRAW',
          completedAtMs: now,
        };
        return {
          ...state,
          fen: nextFen,
          clocks: nextClocks,
          lastMoveTimestampMs: now,
          moveHistory: nextHistory,
          positionCounts: nextPositionCounts,
          isCheck,
          isCheckmate: false,
          isStalemate,
          isDraw: true,
          drawReason,
          status: 'COMPLETED',
          winnerPlayerId: null,
          outcome,
          stateVersion: nextVersion,
          deadlineAtMs: 0,
        };
      }

      const nextDeadline = now + nextClocks[nextTurnColor];

      return {
        ...state,
        fen: nextFen,
        currentTurnColor: nextTurnColor,
        currentTurnPlayerId: nextTurnPlayerId,
        clocks: nextClocks,
        lastMoveTimestampMs: now,
        moveHistory: nextHistory,
        positionCounts: nextPositionCounts,
        isCheck,
        isCheckmate: false,
        isStalemate: false,
        isDraw: false,
        drawReason: null,
        stateVersion: nextVersion,
        deadlineAtMs: nextDeadline,
      };
    }

    return state;
  }

  public maskStateForPlayer(state: ChessState, playerId: string): ChessPublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: ChessState, _viewerUserId: string): ChessPublicState {
    const chess = new Chess(state.fen);
    const legalMoves =
      state.status === 'IN_PROGRESS'
        ? chess.moves({ verbose: true }).map((m) => ({
            from: m.from,
            to: m.to,
            promotion: m.promotion,
          }))
        : [];

    return {
      matchId: state.matchId,
      fen: state.fen,
      whitePlayerId: state.whitePlayerId,
      blackPlayerId: state.blackPlayerId,
      currentTurnColor: state.currentTurnColor,
      currentTurnPlayerId: state.currentTurnPlayerId,
      clocks: state.clocks,
      isCheck: state.isCheck,
      isCheckmate: state.isCheckmate,
      isDraw: state.isDraw,
      drawReason: state.drawReason,
      moveHistory: state.moveHistory,
      stateVersion: state.stateVersion,
      status: state.status,
      winnerPlayerId: state.winnerPlayerId,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalMoves,
    };
  }

  public getLegalActions(state: ChessState, playerId: string): readonly ChessAction[] {
    if (state.status !== 'IN_PROGRESS' || state.currentTurnPlayerId !== playerId) {
      return [];
    }

    const chess = new Chess(state.fen);
    const verboseMoves = chess.moves({ verbose: true });
    const actions: ChessAction[] = verboseMoves.map((m) => ({
      type: 'MOVE',
      from: m.from,
      to: m.to,
      promotion: m.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    }));

    actions.push({ type: 'RESIGN' });
    return actions;
  }

  public getOutcome(state: ChessState): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: ChessState): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') return null;
    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('chess', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      targetPlayerId: state.currentTurnPlayerId,
      policy: 'FORFEIT',
    };
  }
}

export const chessEngine = new ChessEngine();
