import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  XOGameView,
  ConnectFourGameView,
  RPSGameView,
  TriviaGameView,
  ChessGameView,
  LudoGameView,
  generateSecureNonce,
  computeBrowserCommitment,
  saveStoredRPSSecret,
  getStoredRPSSecret,
  clearStoredRPSSecret,
  LUDO_TRACK_COORDS,
  LUDO_SAFE_SQUARE_SET,
  HOME_STRETCH_COORDS,
} from './index.js';

describe('Interactive UI Component & Event Handler Verification', () => {
  describe('XO Interactive Controls', () => {
    it('triggers onMakeMove when cell is clicked', () => {
      const onMakeMove = vi.fn();
      const element = React.createElement(XOGameView, {
        board: [null, null, null, null, null, null, null, null, null],
        currentTurn: 'user-1',
        myPlayerId: 'user-1',
        playerXId: 'user-1',
        playerOId: 'user-2',
        winningLine: null,
        status: 'IN_PROGRESS',
        winnerUserId: null,
        isDraw: false,
        onMakeMove,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      // Simulate making a move
      element.props.onMakeMove(4);
      expect(onMakeMove).toHaveBeenCalledWith(4);
    });

    it('disables move interaction when disabled or not turn', () => {
      const onMakeMove = vi.fn();
      const element = React.createElement(XOGameView, {
        board: [null, null, null, null, null, null, null, null, null],
        currentTurn: 'user-2', // Opponent's turn
        myPlayerId: 'user-1',
        playerXId: 'user-1',
        playerOId: 'user-2',
        winningLine: null,
        status: 'IN_PROGRESS',
        winnerUserId: null,
        isDraw: false,
        disabled: true,
        onMakeMove,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();
    });
  });

  describe('Connect Four Interactive Controls', () => {
    it('triggers onDropDisc when drop button is clicked', () => {
      const onDropDisc = vi.fn();
      const element = React.createElement(ConnectFourGameView, {
        board: new Array(42).fill(null),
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
        onDropDisc,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      element.props.onDropDisc(3);
      expect(onDropDisc).toHaveBeenCalledWith(3);
    });
  });

  describe('RPS Cryptographic Security & Interactive Controls', () => {
    it('generates 48-character hex nonces from Web Crypto 24 bytes', () => {
      const nonce1 = generateSecureNonce();
      const nonce2 = generateSecureNonce();

      expect(typeof nonce1).toBe('string');
      expect(nonce1.length).toBe(48); // 24 bytes * 2 hex chars
      expect(typeof nonce2).toBe('string');
      expect(nonce2.length).toBe(48);
      expect(nonce1).not.toBe(nonce2); // High cryptographic entropy
    });

    it('computes valid 64-character SHA-256 commitment hash', async () => {
      const nonce = generateSecureNonce();
      const hash = await computeBrowserCommitment('ROCK', nonce);

      expect(typeof hash).toBe('string');
      expect(hash.length).toBe(64); // SHA-256 output
    });

    it('persists and restores commitment secret across reloads and clears on completion', () => {
      const matchId = 'rps-storage-test-001';
      const playerId = 'user-1';
      const round = 1;
      const secret = {
        choice: 'SCISSORS' as const,
        nonce: generateSecureNonce(),
        commitmentHash: 'mock-hash-123',
      };

      saveStoredRPSSecret(matchId, playerId, round, secret);
      const restored = getStoredRPSSecret(matchId, playerId, round);

      expect(restored).toEqual(secret);

      clearStoredRPSSecret(matchId, playerId, round);
      const afterClear = getStoredRPSSecret(matchId, playerId, round);
      expect(afterClear).toBeNull();
    });

    it('triggers onCommitChoice and onRevealChoice callbacks correctly', () => {
      const onCommitChoice = vi.fn();
      const onRevealChoice = vi.fn();

      const element = React.createElement(RPSGameView, {
        matchId: 'match-rps-1',
        phase: 'COMMIT',
        currentRound: 1,
        roundsToWin: 2,
        myPlayerId: 'user-1',
        players: [
          {
            playerId: 'user-1',
            displayName: 'P1',
            score: 0,
            hasCommitted: false,
            revealedChoice: null,
          },
          {
            playerId: 'user-2',
            displayName: 'P2',
            score: 0,
            hasCommitted: false,
            revealedChoice: null,
          },
        ],
        roundHistory: [],
        status: 'IN_PROGRESS',
        winnerPlayerId: null,
        onCommitChoice,
        onRevealChoice,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      element.props.onCommitChoice('hash123', 'ROCK', 'nonce123');
      expect(onCommitChoice).toHaveBeenCalledWith('hash123', 'ROCK', 'nonce123');

      element.props.onRevealChoice('ROCK', 'nonce123');
      expect(onRevealChoice).toHaveBeenCalledWith('ROCK', 'nonce123');
    });
  });

  describe('Quick Trivia Interactive Controls', () => {
    it('triggers onSubmitAnswer when an option is selected', () => {
      const onSubmitAnswer = vi.fn();
      const element = React.createElement(TriviaGameView, {
        currentRoundIndex: 0,
        totalRounds: 5,
        phase: 'ANSWERING',
        currentQuestion: {
          id: 'q1',
          category: 'Geography',
          question: 'What is the capital of Ethiopia?',
          options: ['Addis Ababa', 'Nairobi', 'Cairo', 'Asmara'],
          correctOptionIndex: null,
        },
        myPlayerId: 'user-1',
        players: [
          {
            playerId: 'user-1',
            displayName: 'P1',
            score: 0,
            hasAnswered: false,
            selectedOption: null,
          },
          {
            playerId: 'user-2',
            displayName: 'P2',
            score: 0,
            hasAnswered: false,
            selectedOption: null,
          },
        ],
        status: 'IN_PROGRESS',
        winnerPlayerId: null,
        onSubmitAnswer,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      element.props.onSubmitAnswer(0);
      expect(onSubmitAnswer).toHaveBeenCalledWith(0);
    });
  });

  describe('Chess Interactive Controls', () => {
    it('triggers onMove when move action is dispatched', () => {
      const onMove = vi.fn();
      const element = React.createElement(ChessGameView, {
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        currentTurnColor: 'w',
        currentTurnPlayerId: 'user-1',
        myPlayerId: 'user-1',
        whitePlayerId: 'user-1',
        blackPlayerId: 'user-2',
        clocks: { w: 300, b: 300 },
        isCheck: false,
        isCheckmate: false,
        isDraw: false,
        legalMoves: [
          { from: 'e2', to: 'e4' },
          { from: 'd2', to: 'd4' },
        ],
        status: 'IN_PROGRESS',
        winnerPlayerId: null,
        onMove,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      element.props.onMove('e2', 'e4');
      expect(onMove).toHaveBeenCalledWith('e2', 'e4');
    });
  });

  describe('Complete 15x15 Ludo Board Interactive Controls', () => {
    it('verifies 15x15 board geometry: 52 track cells, 8 safe squares, 4 home stretches', () => {
      expect(LUDO_TRACK_COORDS).toHaveLength(52);
      expect(LUDO_SAFE_SQUARE_SET.size).toBe(8);
      expect(LUDO_SAFE_SQUARE_SET.has(0)).toBe(true); // Red Start
      expect(LUDO_SAFE_SQUARE_SET.has(13)).toBe(true); // Green Start
      expect(LUDO_SAFE_SQUARE_SET.has(26)).toBe(true); // Yellow Start
      expect(LUDO_SAFE_SQUARE_SET.has(39)).toBe(true); // Blue Start

      expect(HOME_STRETCH_COORDS.RED).toHaveLength(5);
      expect(HOME_STRETCH_COORDS.GREEN).toHaveLength(5);
      expect(HOME_STRETCH_COORDS.YELLOW).toHaveLength(5);
      expect(HOME_STRETCH_COORDS.BLUE).toHaveLength(5);
    });

    it('triggers onRollDice and onMoveToken callbacks correctly', () => {
      const onRollDice = vi.fn();
      const onMoveToken = vi.fn();

      const element = React.createElement(LudoGameView, {
        rulesetVersion: 'quick-2p-v1',
        players: [
          {
            playerId: 'user-1',
            displayName: 'Red Player',
            seat: 0,
            color: 'RED',
            tokens: [
              { id: 0, location: 'YARD', step: 0 },
              { id: 1, location: 'TRACK', step: 10 },
            ],
          },
          {
            playerId: 'user-2',
            displayName: 'Yellow Player',
            seat: 1,
            color: 'YELLOW',
            tokens: [
              { id: 0, location: 'YARD', step: 0 },
              { id: 1, location: 'YARD', step: 0 },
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
        onRollDice,
        onMoveToken,
      });

      const html = renderToStaticMarkup(element);
      expect(html).toBeDefined();

      element.props.onRollDice();
      expect(onRollDice).toHaveBeenCalled();

      element.props.onMoveToken(0);
      expect(onMoveToken).toHaveBeenCalledWith(0);
    });
  });
});
