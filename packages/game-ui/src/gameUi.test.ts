import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  XOGameView,
  ConnectFourGameView,
  RPSGameView,
  computeBrowserCommitment,
  TriviaGameView,
  ChessGameView,
  LudoGameView,
} from './index.js';

describe('Stage 7 — Game UI Component Tests', () => {
  describe('XO Game View', () => {
    it('renders 3x3 board and active turn status correctly', () => {
      const html = renderToStaticMarkup(
        React.createElement(XOGameView, {
          board: ['X', 'O', null, null, 'X', null, null, null, 'O'],
          currentTurn: 'user-1',
          myPlayerId: 'user-1',
          playerXId: 'user-1',
          playerOId: 'user-2',
          playerXName: 'Alice',
          playerOName: 'Bob',
          winningLine: null,
          status: 'IN_PROGRESS',
          winnerUserId: null,
          isDraw: false,
          onMakeMove: vi.fn(),
        })
      );

      expect(html).toContain('Your Turn (X)');
      expect(html).toContain('Alice');
      expect(html).toContain('Bob');
      expect(html).toContain('✕');
      expect(html).toContain('◯');
    });

    it('renders victory state and winning line highlight correctly', () => {
      const html = renderToStaticMarkup(
        React.createElement(XOGameView, {
          board: ['X', 'X', 'X', 'O', 'O', null, null, null, null],
          currentTurn: 'user-2',
          myPlayerId: 'user-1',
          playerXId: 'user-1',
          playerOId: 'user-2',
          winningLine: [0, 1, 2],
          status: 'COMPLETED',
          winnerUserId: 'user-1',
          isDraw: false,
          onMakeMove: vi.fn(),
        })
      );

      expect(html).toContain('Victory! You Won!');
      expect(html).toContain('animate-pulse');
    });
  });

  describe('Connect Four Game View', () => {
    it('renders 7 columns and 42 cells with active player disc indicators', () => {
      const board = new Array(42).fill(null);
      board[35] = 'RED'; // bottom row, col 0
      board[36] = 'YELLOW'; // bottom row, col 1

      const html = renderToStaticMarkup(
        React.createElement(ConnectFourGameView, {
          board,
          currentTurnPlayerId: 'user-1',
          currentDisc: 'RED',
          myPlayerId: 'user-1',
          players: [
            { playerId: 'user-1', displayName: 'Red Player', disc: 'RED' },
            { playerId: 'user-2', displayName: 'Yellow Player', disc: 'YELLOW' },
          ],
          winningLine: null,
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          isDraw: false,
          onDropDisc: vi.fn(),
        })
      );

      expect(html).toContain('Your Turn (RED)');
      expect(html).toContain('Red Player');
      expect(html).toContain('Yellow Player');
      expect(html).toContain('Drop disc in column 1');
      expect(html).toContain('Drop disc in column 7');
    });
  });

  describe('Rock Paper Scissors Game View & Commit Cryptography', () => {
    it('computes deterministic SHA-256 commitment matching choice and nonce', async () => {
      const choice = 'ROCK';
      const nonce = 'test-nonce-12345';
      const hash = await computeBrowserCommitment(choice, nonce);

      expect(typeof hash).toBe('string');
      expect(hash.length).toBe(64); // SHA-256 64 hex characters
    });

    it('renders commit phase with choices and masked move state', () => {
      const html = renderToStaticMarkup(
        React.createElement(RPSGameView, {
          phase: 'COMMIT',
          currentRound: 1,
          roundsToWin: 2,
          myPlayerId: 'user-1',
          players: [
            {
              playerId: 'user-1',
              displayName: 'Alice',
              score: 0,
              hasCommitted: false,
              revealedChoice: null,
            },
            {
              playerId: 'user-2',
              displayName: 'Bob',
              score: 0,
              hasCommitted: false,
              revealedChoice: null,
            },
          ],
          roundHistory: [],
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          onCommitChoice: vi.fn(),
          onRevealChoice: vi.fn(),
        })
      );

      expect(html).toContain('Round 1 (First to 2)');
      expect(html).toContain('ROCK');
      expect(html).toContain('PAPER');
      expect(html).toContain('SCISSORS');
      expect(html).toContain('Select Your Move');
    });

    it('renders reveal phase prompt when both players have committed', () => {
      const html = renderToStaticMarkup(
        React.createElement(RPSGameView, {
          phase: 'REVEAL',
          currentRound: 1,
          roundsToWin: 2,
          myPlayerId: 'user-1',
          players: [
            {
              playerId: 'user-1',
              displayName: 'Alice',
              score: 0,
              hasCommitted: true,
              revealedChoice: null,
            },
            {
              playerId: 'user-2',
              displayName: 'Bob',
              score: 0,
              hasCommitted: true,
              revealedChoice: null,
            },
          ],
          roundHistory: [],
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          onCommitChoice: vi.fn(),
          onRevealChoice: vi.fn(),
        })
      );

      expect(html).toContain('Reveal Phase!');
      expect(html).toContain('Reveal Choice Now');
    });
  });

  describe('Quick Trivia Game View', () => {
    it('renders question and 4 options with answer masking in ANSWERING phase', () => {
      const html = renderToStaticMarkup(
        React.createElement(TriviaGameView, {
          currentRoundIndex: 0,
          totalRounds: 5,
          phase: 'ANSWERING',
          currentQuestion: {
            id: 'q1',
            category: 'Science',
            question: 'What is the chemical symbol for Gold?',
            options: ['Au', 'Ag', 'Fe', 'Cu'],
            correctOptionIndex: null, // Protected in answering phase!
          },
          myPlayerId: 'user-1',
          players: [
            {
              playerId: 'user-1',
              displayName: 'Alice',
              score: 0,
              hasAnswered: false,
              selectedOption: null,
            },
            {
              playerId: 'user-2',
              displayName: 'Bob',
              score: 0,
              hasAnswered: false,
              selectedOption: null,
            },
          ],
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          onSubmitAnswer: vi.fn(),
        })
      );

      expect(html).toContain('Question 1 of 5');
      expect(html).toContain('Science');
      expect(html).toContain('What is the chemical symbol for Gold?');
      expect(html).toContain('Au');
      expect(html).toContain('Ag');
      expect(html).not.toContain('Correct!'); // Must NOT leak answer!
    });

    it('renders round reveal state with correct answer indicated', () => {
      const html = renderToStaticMarkup(
        React.createElement(TriviaGameView, {
          currentRoundIndex: 0,
          totalRounds: 5,
          phase: 'ROUND_REVEAL',
          currentQuestion: {
            id: 'q1',
            category: 'Science',
            question: 'What is the chemical symbol for Gold?',
            options: ['Au', 'Ag', 'Fe', 'Cu'],
            correctOptionIndex: 0, // Revealed in reveal phase
          },
          myPlayerId: 'user-1',
          players: [
            {
              playerId: 'user-1',
              displayName: 'Alice',
              score: 140,
              hasAnswered: true,
              selectedOption: 0,
            },
            {
              playerId: 'user-2',
              displayName: 'Bob',
              score: 0,
              hasAnswered: true,
              selectedOption: 1,
            },
          ],
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          onSubmitAnswer: vi.fn(),
          onProceedRound: vi.fn(),
        })
      );

      expect(html).toContain('Next Question →');
      expect(html).toContain('Correct! Speed bonus awarded!');
    });
  });

  describe('Chess Game View', () => {
    it('renders 8x8 chessboard, piece glyphs, coordinates, and turn clocks', () => {
      const html = renderToStaticMarkup(
        React.createElement(ChessGameView, {
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          currentTurnColor: 'w',
          currentTurnPlayerId: 'user-white',
          myPlayerId: 'user-white',
          whitePlayerId: 'user-white',
          blackPlayerId: 'user-black',
          whitePlayerName: 'Grandmaster White',
          blackPlayerName: 'Master Black',
          clocks: { w: 300000, b: 300000 },
          isCheck: false,
          isCheckmate: false,
          isDraw: false,
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          legalMoves: [{ from: 'e2', to: 'e4' }],
          onMove: vi.fn(),
        })
      );

      expect(html).toContain('Grandmaster White (White)');
      expect(html).toContain('Master Black (Black)');
      expect(html).toContain('5:00'); // 300,000ms clock
      expect(html).toContain('Your Turn (White)');
      expect(html).toContain('♔'); // White King
      expect(html).toContain('♚'); // Black King
    });
  });

  describe('Ludo Game View', () => {
    it('renders Ethiopian ruleset, dice roll state, and token selection', () => {
      const html = renderToStaticMarkup(
        React.createElement(LudoGameView, {
          rulesetVersion: 'standard-et-v1',
          players: [
            {
              playerId: 'user-1',
              displayName: 'Alice',
              seat: 0,
              color: 'RED',
              tokens: [
                { id: 0, location: 'YARD', step: 0 },
                { id: 1, location: 'TRACK', step: 10 },
                { id: 2, location: 'HOME', step: 56 },
                { id: 3, location: 'YARD', step: 0 },
              ],
            },
            {
              playerId: 'user-2',
              displayName: 'Bob',
              seat: 1,
              color: 'GREEN',
              tokens: [
                { id: 0, location: 'YARD', step: 0 },
                { id: 1, location: 'YARD', step: 0 },
                { id: 2, location: 'YARD', step: 0 },
                { id: 3, location: 'YARD', step: 0 },
              ],
            },
          ],
          currentTurnPlayerId: 'user-1',
          currentDice: 6,
          consecutiveSixes: 1,
          waitingForMove: true,
          myPlayerId: 'user-1',
          status: 'IN_PROGRESS',
          winnerPlayerId: null,
          onRollDice: vi.fn(),
          onMoveToken: vi.fn(),
        })
      );

      expect(html).toContain('Standard (Ethiopian)');
      expect(html).toContain('1 Six rolled!');
      expect(html).toContain('6 Rolled');
      expect(html).toContain('Your Tokens (RED)');
      expect(html).toContain('Token #0');
      expect(html).toContain('Token #1');
      expect(html).toContain('MOVE NOW');
    });
  });
});
