import { describe, it, expect } from 'vitest';
import { xoEngine, XO_WINNING_LINES, type XOAction } from './index.js';
import type { PlayerRef } from '@moxy-play/shared';
import type { ActionEnvelope } from '../types.js';

describe('XO (Tic-Tac-Toe) Deterministic Game Engine', () => {
  const p1: PlayerRef = { id: 'player-x', displayName: 'Alice', seat: 0 };
  const p2: PlayerRef = { id: 'player-o', displayName: 'Bob', seat: 1 };

  function makeEnvelope(
    action: XOAction,
    actorUserId: string,
    expectedVersion: number,
    timestampMs = 1000
  ): ActionEnvelope<XOAction> {
    return {
      actionId: `action-${expectedVersion}`,
      actorType: 'PLAYER',
      actorUserId,
      clientAction: action,
      serverTimestampMs: timestampMs,
      expectedVersion,
      entropy: [],
    };
  }

  describe('Initial State & Player Setup', () => {
    it('creates initial state with 9 empty cells and X moving first', () => {
      const state = xoEngine.createInitialState([p1, p2]);

      expect(state.board.length).toBe(9);
      expect(state.board.every((c) => c === null)).toBe(true);
      expect(state.stateVersion).toBe(0);
      expect(state.status).toBe('IN_PROGRESS');
      expect(state.currentMark).toBe('X');
      expect(state.currentTurnPlayerId).toBe('player-x');
      expect(state.winningLine).toBeNull();
      expect(state.winnerPlayerId).toBeNull();
      expect(state.isDraw).toBe(false);
      expect(state.outcome).toBeNull();
    });

    it('enforces exactly 2 players', () => {
      expect(() => xoEngine.createInitialState([p1])).toThrow('XO requires exactly 2 players');
      expect(() =>
        xoEngine.createInitialState([p1, p2, { id: 'player-3', displayName: 'Charlie', seat: 2 }])
      ).toThrow('XO requires exactly 2 players');
    });

    it('supports alternating starting player seat for rematches', () => {
      const rematchState = xoEngine.createInitialState([p1, p2], undefined, {
        startingPlayerSeat: 1, // Bob gets 'X'
      });

      expect(rematchState.players[1].mark).toBe('X');
      expect(rematchState.players[0].mark).toBe('O');
      expect(rematchState.currentTurnPlayerId).toBe('player-o');
    });
  });

  describe('Action Validation', () => {
    it('validates legal move on empty cell by active player', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      const result = xoEngine.validateAction(state, 'player-x', {
        type: 'PLACE_MARK',
        cellIndex: 4, // Center cell
      });
      expect(result.valid).toBe(true);
    });

    it('rejects move by non-active player (NOT_YOUR_TURN)', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      const result = xoEngine.validateAction(state, 'player-o', {
        type: 'PLACE_MARK',
        cellIndex: 4,
      });
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('NOT_YOUR_TURN');
    });

    it('rejects move on an already occupied cell (CELL_OCCUPIED)', () => {
      let state = xoEngine.createInitialState([p1, p2]);
      state = xoEngine.reduce(
        state,
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 4 }, 'player-x', 0)
      );

      // Bob tries to play cell 4
      const result = xoEngine.validateAction(state, 'player-o', {
        type: 'PLACE_MARK',
        cellIndex: 4,
      });
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('CELL_OCCUPIED');
    });

    it('rejects cell index out of bounds (INVALID_CELL_INDEX)', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      expect(
        xoEngine.validateAction(state, 'player-x', { type: 'PLACE_MARK', cellIndex: -1 }).valid
      ).toBe(false);
      expect(
        xoEngine.validateAction(state, 'player-x', { type: 'PLACE_MARK', cellIndex: 9 }).valid
      ).toBe(false);
      expect(
        xoEngine.validateAction(state, 'player-x', { type: 'PLACE_MARK', cellIndex: 2.5 }).valid
      ).toBe(false);
    });

    it('rejects actions from non-participants (NOT_PARTICIPANT)', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      const result = xoEngine.validateAction(state, 'outsider-user', {
        type: 'PLACE_MARK',
        cellIndex: 0,
      });
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('NOT_PARTICIPANT');
    });

    it('rejects actions after match completion (GAME_COMPLETED)', () => {
      let state = xoEngine.createInitialState([p1, p2]);
      // Alice resigns
      state = xoEngine.reduce(state, makeEnvelope({ type: 'RESIGN' }, 'player-x', 0));
      expect(state.status).toBe('COMPLETED');

      const result = xoEngine.validateAction(state, 'player-o', {
        type: 'PLACE_MARK',
        cellIndex: 0,
      });
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('GAME_COMPLETED');
    });
  });

  describe('Turn Advancement & State Transitions', () => {
    it('alternates marks and turns monotonically', () => {
      let state = xoEngine.createInitialState([p1, p2]);

      // Move 1: Alice plays cell 0
      state = xoEngine.reduce(
        state,
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 0 }, 'player-x', 0, 1000)
      );
      expect(state.board[0]).toBe('X');
      expect(state.stateVersion).toBe(1);
      expect(state.currentMark).toBe('O');
      expect(state.currentTurnPlayerId).toBe('player-o');
      expect(state.deadlineAtMs).toBe(1000 + 15000);

      // Move 2: Bob plays cell 1
      state = xoEngine.reduce(
        state,
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 1 }, 'player-o', 1, 2000)
      );
      expect(state.board[1]).toBe('O');
      expect(state.stateVersion).toBe(2);
      expect(state.currentMark).toBe('X');
      expect(state.currentTurnPlayerId).toBe('player-x');
      expect(state.deadlineAtMs).toBe(2000 + 15000);
    });
  });

  describe('Win Condition & Winning Line Detection', () => {
    // Test all 8 winning lines
    for (let i = 0; i < XO_WINNING_LINES.length; i++) {
      const line = XO_WINNING_LINES[i]!;
      it(`detects win on line ${i + 1}: [${line.join(', ')}]`, () => {
        let state = xoEngine.createInitialState([p1, p2]);
        const [w0, w1, w2] = line;

        // Choose non-colliding cells for player O
        const otherCells = [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((c) => !line.includes(c));

        // Move 1: X -> w0
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: w0 }, 'player-x', 0)
        );
        // Move 2: O -> otherCells[0]
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: otherCells[0]! }, 'player-o', 1)
        );
        // Move 3: X -> w1
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: w1 }, 'player-x', 2)
        );
        // Move 4: O -> otherCells[1]
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: otherCells[1]! }, 'player-o', 3)
        );
        // Move 5: X -> w2 (Winning Move)
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: w2 }, 'player-x', 4, 5000)
        );

        expect(state.status).toBe('COMPLETED');
        expect(state.winnerPlayerId).toBe('player-x');
        expect(state.isDraw).toBe(false);
        expect(state.winningLine).toEqual(line);
        expect(state.outcome).not.toBeNull();
        expect(state.outcome?.reason).toBe('WIN');
        expect(state.outcome?.winnerPlayerId).toBe('player-x');
      });
    }
  });

  describe('Draw Condition (Full Board, No Line)', () => {
    it('detects draw when all 9 cells are filled with no winning line', () => {
      // Classic draw game:
      // X O X
      // X X O
      // O X O
      // Cells:
      // 0:X, 1:O, 2:X
      // 3:X, 4:X, 5:O
      // 6:O, 7:X, 8:O
      const moves: Array<{ cell: number; player: 'player-x' | 'player-o' }> = [
        { cell: 0, player: 'player-x' },
        { cell: 1, player: 'player-o' },
        { cell: 2, player: 'player-x' },
        { cell: 5, player: 'player-o' },
        { cell: 3, player: 'player-x' },
        { cell: 6, player: 'player-o' },
        { cell: 4, player: 'player-x' },
        { cell: 8, player: 'player-o' },
        { cell: 7, player: 'player-x' },
      ];

      let state = xoEngine.createInitialState([p1, p2]);
      for (let v = 0; v < moves.length; v++) {
        const m = moves[v]!;
        state = xoEngine.reduce(
          state,
          makeEnvelope({ type: 'PLACE_MARK', cellIndex: m.cell }, m.player, v, 1000 * (v + 1))
        );
      }

      expect(state.status).toBe('COMPLETED');
      expect(state.isDraw).toBe(true);
      expect(state.winnerPlayerId).toBeNull();
      expect(state.winningLine).toBeNull();
      expect(state.outcome?.reason).toBe('DRAW');
      expect(state.outcome?.isDraw).toBe(true);
      expect(state.board.every((c) => c !== null)).toBe(true);
    });
  });

  describe('Resignation & Authoritative Timeouts', () => {
    it('handles player resignation immediately awarding victory to opponent', () => {
      let state = xoEngine.createInitialState([p1, p2]);
      state = xoEngine.reduce(
        state,
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 0 }, 'player-x', 0)
      );

      // Bob resigns on his turn
      state = xoEngine.reduce(state, makeEnvelope({ type: 'RESIGN' }, 'player-o', 1, 3500));

      expect(state.status).toBe('COMPLETED');
      expect(state.winnerPlayerId).toBe('player-x');
      expect(state.outcome?.reason).toBe('RESIGN');
      expect(state.outcome?.winnerPlayerId).toBe('player-x');
    });

    it('handles authoritative turn timeout awarding victory to opponent', () => {
      let state = xoEngine.createInitialState([p1, p2]);

      // System timeout fires for turn version 0
      const timeoutEnvelope: ActionEnvelope<XOAction> = {
        actionId: 'sys-timeout-0',
        actorType: 'SYSTEM',
        actorUserId: null,
        clientAction: {
          type: 'TIMEOUT_EXPIRED',
          matchId: state.matchId,
          deadlineId: 'deadline-0',
          turnVersion: 0,
        },
        serverTimestampMs: 15500,
        expectedVersion: 0,
        entropy: [],
      };

      const validation = xoEngine.validateAction(state, '', timeoutEnvelope.clientAction);
      expect(validation.valid).toBe(true);

      state = xoEngine.reduce(state, timeoutEnvelope);

      expect(state.status).toBe('COMPLETED');
      expect(state.winnerPlayerId).toBe('player-o');
      expect(state.outcome?.reason).toBe('TIMEOUT');
    });

    it('rejects stale timeout action if state has already advanced', () => {
      let state = xoEngine.createInitialState([p1, p2]);
      // Alice moves before timeout
      state = xoEngine.reduce(
        state,
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 0 }, 'player-x', 0)
      );

      // Stale timeout for version 0 arrives
      const validation = xoEngine.validateAction(state, '', {
        type: 'TIMEOUT_EXPIRED',
        matchId: state.matchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
      });

      expect(validation.valid).toBe(false);
      expect(validation.errorCode).toBe('STALE_TIMEOUT');
    });
  });

  describe('Public State Projection & Legal Actions', () => {
    it('returns empty legal actions when not viewer turn', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      const bobPublic = xoEngine.getPublicState(state, 'player-o');

      // Bob cannot place marks; can only resign
      expect(bobPublic.legalActions).toEqual([{ type: 'RESIGN' }]);
    });

    it('returns all available empty cells as legal actions for active player', () => {
      const state = xoEngine.createInitialState([p1, p2]);
      const alicePublic = xoEngine.getPublicState(state, 'player-x');

      expect(alicePublic.legalActions.length).toBe(10); // 9 cell placements + 1 resign
      const placementActions = alicePublic.legalActions.filter((a) => a.type === 'PLACE_MARK');
      expect(placementActions.length).toBe(9);
    });

    it('returns no legal actions once game is completed', () => {
      let state = xoEngine.createInitialState([p1, p2]);
      state = xoEngine.reduce(state, makeEnvelope({ type: 'RESIGN' }, 'player-x', 0));

      const publicState = xoEngine.getPublicState(state, 'player-x');
      expect(publicState.legalActions.length).toBe(0);
    });
  });

  describe('Deterministic Replay Invariance', () => {
    it('produces byte-identical final state when replaying action history from initial state', () => {
      // 1. Live simulation
      const envelopes: ActionEnvelope<XOAction>[] = [
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 4 }, 'player-x', 0, 1000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 0 }, 'player-o', 1, 2000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 2 }, 'player-x', 2, 3000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 6 }, 'player-o', 3, 4000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 1 }, 'player-x', 4, 5000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 7 }, 'player-o', 5, 6000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 3 }, 'player-x', 6, 7000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 5 }, 'player-o', 7, 8000),
        makeEnvelope({ type: 'PLACE_MARK', cellIndex: 8 }, 'player-x', 8, 9000),
      ];

      let liveState = xoEngine.createInitialState([p1, p2]);
      for (const env of envelopes) {
        liveState = xoEngine.reduce(liveState, env);
      }

      // 2. Replay from clean initial state
      let replayState = xoEngine.createInitialState([p1, p2]);
      for (const env of envelopes) {
        replayState = xoEngine.reduce(replayState, env);
      }

      // Assert identical state
      expect(JSON.stringify(replayState)).toBe(JSON.stringify(liveState));
      expect(replayState.stateVersion).toBe(liveState.stateVersion);
      expect(replayState.status).toBe(liveState.status);
      expect(replayState.outcome).toEqual(liveState.outcome);
    });
  });
});
