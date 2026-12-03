import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';

export type XOMark = 'X' | 'O';
export type XOCell = XOMark | null;

export interface XOPlayerInfo {
  readonly playerId: string;
  readonly displayName: string;
  readonly mark: XOMark;
  readonly seat: number;
}

export interface XOState {
  readonly matchId: string;
  readonly board: readonly XOCell[]; // 9 cells: indices 0 to 8
  readonly players: readonly [XOPlayerInfo, XOPlayerInfo];
  readonly currentTurnPlayerId: string;
  readonly currentMark: XOMark;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winningLine: readonly [number, number, number] | null;
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly outcome: GameOutcome | null;
  readonly turnTimeoutSeconds: number;
  readonly deadlineAtMs: number;
}

export type XOAction =
  { readonly type: 'PLACE_MARK'; readonly cellIndex: number } | { readonly type: 'RESIGN' };

export interface XOPublicState {
  readonly matchId: string;
  readonly board: readonly XOCell[];
  readonly players: readonly XOPlayerInfo[];
  readonly currentTurnPlayerId: string;
  readonly currentMark: XOMark;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winningLine: readonly [number, number, number] | null;
  readonly winnerPlayerId: string | null;
  readonly isDraw: boolean;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalActions: readonly XOAction[];
}

export const XO_WINNING_LINES: ReadonlyArray<readonly [number, number, number]> = [
  // Rows
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  // Columns
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  // Diagonals
  [0, 4, 8],
  [2, 4, 6],
];

export function checkWinningLine(
  board: readonly XOCell[]
): readonly [number, number, number] | null {
  for (const line of XO_WINNING_LINES) {
    const [a, b, c] = line;
    const mark = board[a];
    if (mark && mark === board[b] && mark === board[c]) {
      return line;
    }
  }
  return null;
}

export class XOEngine implements GameDefinition<XOState, XOAction, XOPublicState> {
  public readonly id = 'xo';
  public readonly rulesetVersion = 'v1';
  public readonly minPlayers = 2;
  public readonly maxPlayers = 2;

  public createInitialState(
    players: readonly PlayerRef[],
    setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): XOState {
    if (players.length !== 2) {
      throw new Error(`XO requires exactly 2 players, received ${players.length}`);
    }

    const matchId = options?.matchId || 'match-initial';
    const serverTimestampMs = options?.serverTimestampMs || 0;
    const turnTimeoutSeconds = setup?.turnTimeoutSeconds || 15;
    const startingSeat = options?.startingPlayerSeat ?? 0;

    const p0 = players[0]!;
    const p1 = players[1]!;

    const player0Info: XOPlayerInfo = {
      playerId: p0.id,
      displayName: p0.displayName,
      mark: startingSeat === 0 ? 'X' : 'O',
      seat: p0.seat ?? 0,
    };

    const player1Info: XOPlayerInfo = {
      playerId: p1.id,
      displayName: p1.displayName,
      mark: startingSeat === 0 ? 'O' : 'X',
      seat: p1.seat ?? 1,
    };

    const xoPlayers: readonly [XOPlayerInfo, XOPlayerInfo] = [player0Info, player1Info];
    // Player assigned 'X' moves first as per v1.4 spec
    const firstMover = xoPlayers.find((p) => p.mark === 'X')!;

    return {
      matchId,
      board: Array(9).fill(null),
      players: xoPlayers,
      currentTurnPlayerId: firstMover.playerId,
      currentMark: 'X',
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winningLine: null,
      winnerPlayerId: null,
      isDraw: false,
      outcome: null,
      turnTimeoutSeconds,
      deadlineAtMs: serverTimestampMs + turnTimeoutSeconds * 1000,
    };
  }

  public validateAction(
    state: XOState,
    actorUserId: string,
    action: XOAction | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return {
        valid: false,
        errorCode: 'GAME_COMPLETED',
        errorMessage: 'Match has already concluded',
      };
    }

    // System Action Validation
    if (action.type === 'TIMEOUT_EXPIRED') {
      if (action.turnVersion !== state.stateVersion) {
        return {
          valid: false,
          errorCode: 'STALE_TIMEOUT',
          errorMessage: `Timeout is for turn version ${action.turnVersion}, but state is at version ${state.stateVersion}`,
        };
      }
      return { valid: true };
    }

    if (action.type === 'ROOM_EXPIRED') {
      return { valid: true };
    }

    // Client Actions Validation
    const isParticipant = state.players.some((p) => p.playerId === actorUserId);
    if (!isParticipant) {
      return {
        valid: false,
        errorCode: 'NOT_PARTICIPANT',
        errorMessage: 'User is not a participant in this match',
      };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'PLACE_MARK') {
      if (state.currentTurnPlayerId !== actorUserId) {
        return {
          valid: false,
          errorCode: 'NOT_YOUR_TURN',
          errorMessage: 'It is not your turn to move',
        };
      }

      const { cellIndex } = action;
      if (
        typeof cellIndex !== 'number' ||
        !Number.isInteger(cellIndex) ||
        cellIndex < 0 ||
        cellIndex > 8
      ) {
        return {
          valid: false,
          errorCode: 'INVALID_CELL_INDEX',
          errorMessage: 'Cell index must be an integer between 0 and 8 inclusive',
        };
      }

      if (state.board[cellIndex] !== null) {
        return {
          valid: false,
          errorCode: 'CELL_OCCUPIED',
          errorMessage: `Cell ${cellIndex} is already occupied by '${state.board[cellIndex]}'`,
        };
      }

      return { valid: true };
    }

    return {
      valid: false,
      errorCode: 'UNKNOWN_ACTION',
      errorMessage: `Unrecognized action type: ${(action as { type?: string }).type}`,
    };
  }

  public reduce(state: XOState, envelope: ActionEnvelope<XOAction>): XOState {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;

    // 1. Resignation
    if (action.type === 'RESIGN') {
      const winner = state.players.find((p) => p.playerId !== envelope.actorUserId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'RESIGN',
        completedAtMs: envelope.serverTimestampMs,
      };

      return {
        ...state,
        stateVersion: nextVersion,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        deadlineAtMs: 0,
      };
    }

    // 2. Authoritative Timeout Expiration
    if (action.type === 'TIMEOUT_EXPIRED') {
      const winner = state.players.find((p) => p.playerId !== state.currentTurnPlayerId)!;
      const outcome: GameOutcome = {
        winnerPlayerId: winner.playerId,
        isDraw: false,
        reason: 'TIMEOUT',
        completedAtMs: envelope.serverTimestampMs,
      };

      return {
        ...state,
        stateVersion: nextVersion,
        status: 'COMPLETED',
        winnerPlayerId: winner.playerId,
        outcome,
        deadlineAtMs: 0,
      };
    }

    // 3. Mark Placement
    if (action.type === 'PLACE_MARK') {
      const nextBoard = [...state.board];
      nextBoard[action.cellIndex] = state.currentMark;

      const winningLine = checkWinningLine(nextBoard);
      if (winningLine) {
        // Player made winning mark
        const outcome: GameOutcome = {
          winnerPlayerId: state.currentTurnPlayerId,
          isDraw: false,
          reason: 'WIN',
          completedAtMs: envelope.serverTimestampMs,
        };

        return {
          ...state,
          board: nextBoard,
          stateVersion: nextVersion,
          status: 'COMPLETED',
          winningLine,
          winnerPlayerId: state.currentTurnPlayerId,
          isDraw: false,
          outcome,
          deadlineAtMs: 0,
        };
      }

      // Check for Draw (all 9 cells filled)
      const isFull = nextBoard.every((cell) => cell !== null);
      if (isFull) {
        const outcome: GameOutcome = {
          winnerPlayerId: null,
          isDraw: true,
          reason: 'DRAW',
          completedAtMs: envelope.serverTimestampMs,
        };

        return {
          ...state,
          board: nextBoard,
          stateVersion: nextVersion,
          status: 'COMPLETED',
          winningLine: null,
          winnerPlayerId: null,
          isDraw: true,
          outcome,
          deadlineAtMs: 0,
        };
      }

      // Match continues: advance turn to opponent
      const nextMark: XOMark = state.currentMark === 'X' ? 'O' : 'X';
      const nextPlayer = state.players.find((p) => p.mark === nextMark)!;
      const nextDeadline = envelope.serverTimestampMs + state.turnTimeoutSeconds * 1000;

      return {
        ...state,
        board: nextBoard,
        currentTurnPlayerId: nextPlayer.playerId,
        currentMark: nextMark,
        stateVersion: nextVersion,
        deadlineAtMs: nextDeadline,
      };
    }

    return state;
  }

  public maskStateForPlayer(state: XOState, playerId: string): XOPublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: XOState, viewerUserId: string): XOPublicState {
    const legalActions = this.getLegalActions(state, viewerUserId);

    return {
      matchId: state.matchId,
      board: state.board,
      players: state.players,
      currentTurnPlayerId: state.currentTurnPlayerId,
      currentMark: state.currentMark,
      stateVersion: state.stateVersion,
      status: state.status,
      winningLine: state.winningLine,
      winnerPlayerId: state.winnerPlayerId,
      isDraw: state.isDraw,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalActions,
    };
  }

  public getLegalActions(state: XOState, playerId: string): readonly XOAction[] {
    if (state.status !== 'IN_PROGRESS') {
      return [];
    }

    const isParticipant = state.players.some((p) => p.playerId === playerId);
    if (!isParticipant) {
      return [];
    }

    const actions: XOAction[] = [{ type: 'RESIGN' }];

    if (state.currentTurnPlayerId === playerId) {
      for (let i = 0; i < state.board.length; i++) {
        if (state.board[i] === null) {
          actions.push({ type: 'PLACE_MARK', cellIndex: i });
        }
      }
    }

    return actions;
  }

  public getOutcome(state: XOState): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: XOState): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') {
      return null;
    }

    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('xo', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      targetPlayerId: state.currentTurnPlayerId,
      policy: 'FORFEIT',
    };
  }
}

export const xoEngine = new XOEngine();
