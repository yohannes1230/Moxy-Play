import { describe, it, expect } from 'vitest';
import { rockPaperScissorsEngine } from './rps/index.js';
import { quickTriviaEngine } from './trivia/index.js';
import { connectFourEngine } from './c4/index.js';
import { chessEngine } from './chess/index.js';
import { ludoStandardEngine } from './ludo/index.js';
import type { PlayerRef } from '@moxy-play/shared';

describe('Stage 7 — Information Protection & Server-Authoritative Anti-Cheat Verification', () => {
  const p1: PlayerRef = { id: 'player-alice', displayName: 'Alice', seat: 0 };
  const p2: PlayerRef = { id: 'player-bob', displayName: 'Bob', seat: 1 };
  const players = [p1, p2] as const;

  describe('RPS Information Protection Invariant', () => {
    it('strictly masks unrevealed choices and nonces during COMMIT phase from both players', () => {
      const state = rockPaperScissorsEngine.createInitialState(players);
      const publicStateForAlice = rockPaperScissorsEngine.maskStateForPlayer(state, p1.id);
      const publicStateForBob = rockPaperScissorsEngine.maskStateForPlayer(state, p2.id);

      expect(publicStateForAlice.phase).toBe('COMMIT');
      expect(publicStateForAlice.players[0]!.revealedChoice).toBeNull();
      expect(publicStateForAlice.players[1]!.revealedChoice).toBeNull();

      expect(publicStateForBob.players[0]!.revealedChoice).toBeNull();
      expect(publicStateForBob.players[1]!.revealedChoice).toBeNull();
    });
  });

  describe('Quick Trivia Information Protection Invariant', () => {
    it('strictly masks correctOptionIndex during the active ANSWERING phase', () => {
      const state = quickTriviaEngine.createInitialState(players);
      const publicState = quickTriviaEngine.maskStateForPlayer(state, p1.id);

      expect(publicState.phase).toBe('ANSWERING');
      expect(publicState.currentQuestion.correctOptionIndex).toBeNull();
      expect(publicState.players[0]!.selectedOption).toBeNull();
      expect(publicState.players[1]!.selectedOption).toBeNull();
    });
  });

  describe('Server-Authoritative Anti-Cheat & Turn Discipline', () => {
    it('Connect Four rejects moves from non-turn players', () => {
      const state = connectFourEngine.createInitialState(players);
      const activePlayerId = state.currentTurnPlayerId;
      const nonTurnPlayerId = activePlayerId === p1.id ? p2.id : p1.id;

      const validation = connectFourEngine.validateAction(state, nonTurnPlayerId, {
        type: 'DROP_DISC',
        column: 0,
      });

      expect(validation.valid).toBe(false);
      expect(validation.errorCode).toBe('NOT_YOUR_TURN');
    });

    it('Chess rejects moves from third-party intruders', () => {
      const state = chessEngine.createInitialState(players);
      const validation = chessEngine.validateAction(state, 'intruder-user-999', {
        type: 'MOVE',
        from: 'e2',
        to: 'e4',
      });

      expect(validation.valid).toBe(false);
      expect(validation.errorCode).toBe('NOT_YOUR_TURN');
    });

    it('Ludo rejects token movement when dice has not been rolled', () => {
      const state = ludoStandardEngine.createInitialState(players);
      const activePlayerId = state.currentTurnPlayerId;

      const validation = ludoStandardEngine.validateAction(state, activePlayerId, {
        type: 'MOVE_TOKEN',
        tokenId: 0,
      });

      expect(validation.valid).toBe(false);
      expect(validation.errorCode).toBe('MUST_ROLL_FIRST');
    });
  });
});
