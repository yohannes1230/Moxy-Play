import type { GameDefinition } from './types.js';
import { xoEngine } from './xo/index.js';
import { ludoStandardEngine, ludoQuickEngine } from './ludo/index.js';
import { chessEngine } from './chess/index.js';
import { connectFourEngine } from './c4/index.js';
import { rockPaperScissorsEngine } from './rps/index.js';
import { quickTriviaEngine } from './trivia/index.js';

export * from './types.js';
export * from './xo/index.js';
export * from './xo/simulate.js';
export * from './ludo/index.js';
export * from './ludo/simulate.js';
export * from './chess/index.js';
export * from './chess/simulate.js';
export * from './c4/index.js';
export * from './c4/simulate.js';
export * from './rps/index.js';
export * from './rps/simulate.js';
export * from './trivia/index.js';
export * from './trivia/simulate.js';
export * from './coordinator.js';

/**
 * Authoritative Moxy Play Game Registry
 * Maps canonical game identifiers and ruleset versions to pure deterministic game definitions.
 */
export const GAME_REGISTRY: Readonly<Record<string, GameDefinition<unknown, unknown, unknown>>> = {
  // 1. XO (Tic-Tac-Toe)
  'xo:v1': xoEngine,
  xo: xoEngine,

  // 2. Ludo (Standard Ethiopian & Quick 2-Player)
  'ludo:standard-et-v1': ludoStandardEngine,
  'ludo:quick-2p-v1': ludoQuickEngine,
  ludo: ludoStandardEngine,

  // 3. Chess (Standard FIDE)
  'chess:standard-fide-v1': chessEngine,
  chess: chessEngine,

  // 4. Connect Four (Standard 7x6)
  'connect-four:standard-7x6-v1': connectFourEngine,
  'connect-four': connectFourEngine,
  connect4: connectFourEngine,
  c4: connectFourEngine,

  // 5. Rock Paper Scissors (Cryptographic Commit/Reveal)
  'rock-paper-scissors:standard-commit-reveal-v1': rockPaperScissorsEngine,
  'rock-paper-scissors': rockPaperScissorsEngine,
  rps: rockPaperScissorsEngine,

  // 6. Quick Trivia (Multi-Round Server-Authoritative)
  'quick-trivia:standard-5r-v1': quickTriviaEngine,
  'quick-trivia': quickTriviaEngine,
  trivia: quickTriviaEngine,
};

export function getGameEngine(
  gameId: string,
  rulesetVersion?: string
): GameDefinition<unknown, unknown, unknown> {
  if (rulesetVersion) {
    const keyed = `${gameId}:${rulesetVersion}`;
    if (GAME_REGISTRY[keyed]) {
      return GAME_REGISTRY[keyed]!;
    }
  }

  if (GAME_REGISTRY[gameId]) {
    return GAME_REGISTRY[gameId]!;
  }

  throw new Error(
    `Game engine for '${gameId}' (ruleset: '${rulesetVersion || 'default'}') not found in registry`
  );
}
