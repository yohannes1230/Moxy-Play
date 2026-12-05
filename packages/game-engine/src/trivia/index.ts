import type { PlayerRef, GameSetup, GameOutcome, DeadlineSpec } from '@moxy-play/shared';
import {
  buildDeadlineId,
  type ActionEnvelope,
  type GameDefinition,
  type SystemAction,
  type ValidationResult,
} from '../types.js';
import {
  TRIVIA_QUESTIONS,
  getEligibleTriviaQuestions,
  isTriviaEnabledInEnvironment,
  validateTriviaQuestionBank,
  type TriviaQuestionRecord,
} from './questions.js';

export {
  TRIVIA_QUESTIONS,
  getEligibleTriviaQuestions,
  isTriviaEnabledInEnvironment,
  validateTriviaQuestionBank,
  type TriviaQuestionRecord,
};

export interface TriviaQuestion {
  readonly id: string;
  readonly category: string;
  readonly question: string;
  readonly options: readonly [string, string, string, string];
  readonly correctOptionIndex: number; // 0..3 (Secret in ANSWERING phase)
}

export type TriviaPhase = 'ANSWERING' | 'ROUND_REVEAL';

export interface TriviaPlayerState {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly score: number;
  readonly selectedOption: number | null; // 0..3 or null
  readonly answeredAtMs: number | null;
}

export interface TriviaRoundSummary {
  readonly roundIndex: number;
  readonly questionId: string;
  readonly correctOptionIndex: number;
  readonly playerAnswers: { readonly [playerId: string]: number | null };
  readonly playerScores: { readonly [playerId: string]: number };
}

export interface TriviaState {
  readonly matchId: string;
  readonly rulesetVersion: string;
  readonly players: readonly [TriviaPlayerState, TriviaPlayerState];
  readonly questions: readonly TriviaQuestion[];
  readonly currentRoundIndex: number; // 0..4 (5 rounds)
  readonly phase: TriviaPhase;
  readonly roundStartedAtMs: number;
  readonly roundDurationMs: number; // default 15000ms
  readonly roundHistory: readonly TriviaRoundSummary[];
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
}

export type TriviaAction =
  | { readonly type: 'SUBMIT_ANSWER'; readonly roundIndex: number; readonly optionIndex: number }
  | { readonly type: 'PROCEED_ROUND' }
  | { readonly type: 'RESIGN' };

export interface TriviaPublicPlayerState {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly score: number;
  readonly hasAnswered: boolean;
  // Selected option only exposed during ROUND_REVEAL phase
  readonly selectedOption: number | null;
}

export interface TriviaPublicQuestion {
  readonly id: string;
  readonly category: string;
  readonly question: string;
  readonly options: readonly [string, string, string, string];
  // Strictly null during ANSWERING phase!
  readonly correctOptionIndex: number | null;
}

export interface TriviaPublicState {
  readonly matchId: string;
  readonly currentRoundIndex: number;
  readonly totalRounds: number;
  readonly phase: TriviaPhase;
  readonly currentQuestion: TriviaPublicQuestion;
  readonly players: readonly TriviaPublicPlayerState[];
  readonly roundHistory: readonly TriviaRoundSummary[];
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED';
  readonly winnerPlayerId: string | null;
  readonly outcome: GameOutcome | null;
  readonly deadlineAtMs: number;
  readonly legalActions: readonly TriviaAction[];
}

export const TRIVIA_QUESTION_POOL: readonly TriviaQuestion[] = TRIVIA_QUESTIONS.map((q) => ({
  id: q.id,
  category: q.category,
  question: q.question,
  options: q.options,
  correctOptionIndex: q.correctOptionIndex,
}));

export function shuffleQuestionOptions(
  question: TriviaQuestion,
  seedInput: number
): { question: TriviaQuestion; nextSeed: number } {
  let seed = seedInput >>> 0;
  const indexed = question.options.map((text, idx) => ({
    text,
    isCorrect: idx === question.correctOptionIndex,
  }));
  for (let i = indexed.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = (seed >>> 16) % (i + 1);
    const tmp = indexed[i]!;
    indexed[i] = indexed[j]!;
    indexed[j] = tmp;
  }
  const newCorrectIdx = indexed.findIndex((o) => o.isCorrect);
  return {
    question: {
      id: question.id,
      category: question.category,
      question: question.question,
      options: [indexed[0]!.text, indexed[1]!.text, indexed[2]!.text, indexed[3]!.text],
      correctOptionIndex: newCorrectIdx,
    },
    nextSeed: seed,
  };
}

export class QuickTriviaEngine implements GameDefinition<
  TriviaState,
  TriviaAction,
  TriviaPublicState
> {
  public readonly id = 'quick-trivia';
  public readonly rulesetVersion = 'standard-5r-v1';
  public readonly minPlayers = 2;
  public readonly maxPlayers = 2;

  public createInitialState(
    players: readonly PlayerRef[],
    _setup?: GameSetup,
    options?: { matchId?: string; serverTimestampMs?: number; startingPlayerSeat?: number }
  ): TriviaState {
    if (players.length !== 2) {
      throw new Error(`Trivia requires exactly 2 players, received ${players.length}`);
    }

    const p0 = players[0]!;
    const p1 = players[1]!;

    const player0: TriviaPlayerState = {
      playerId: p0.id,
      displayName: p0.displayName,
      seat: 0,
      score: 0,
      selectedOption: null,
      answeredAtMs: null,
    };
    const player1: TriviaPlayerState = {
      playerId: p1.id,
      displayName: p1.displayName,
      seat: 1,
      score: 0,
      selectedOption: null,
      answeredAtMs: null,
    };

    // Pick 5 unique eligible questions deterministically from pool using matchId/serverTimestampMs seed,
    // and shuffle each question's 4 option positions deterministically from the same seed.
    const pool = [...getEligibleTriviaQuestions()];
    const seedStr = `${options?.matchId || 'trivia'}:${options?.serverTimestampMs || 0}`;
    let seed = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      seed ^= seedStr.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
    for (let i = pool.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = (seed >>> 16) % (i + 1);
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }
    const questions: TriviaQuestion[] = [];
    for (const rawQ of pool.slice(0, 5)) {
      const shuffled = shuffleQuestionOptions(rawQ, seed);
      seed = shuffled.nextSeed;
      questions.push(shuffled.question);
    }
    const roundDurationMs = 15000;
    const serverTimestampMs = options?.serverTimestampMs || 0;

    return {
      matchId: options?.matchId || 'trivia-match-initial',
      rulesetVersion: this.rulesetVersion,
      players: [player0, player1],
      questions,
      currentRoundIndex: 0,
      phase: 'ANSWERING',
      roundStartedAtMs: serverTimestampMs,
      roundDurationMs,
      roundHistory: [],
      stateVersion: 0,
      status: 'IN_PROGRESS',
      winnerPlayerId: null,
      outcome: null,
      deadlineAtMs: serverTimestampMs + roundDurationMs,
    };
  }

  public validateAction(
    state: TriviaState,
    actorUserId: string,
    action: TriviaAction | SystemAction
  ): ValidationResult {
    if (state.status !== 'IN_PROGRESS') {
      return { valid: false, errorCode: 'GAME_OVER', errorMessage: 'Match is already completed' };
    }

    if (action.type === 'TIMEOUT_EXPIRED') {
      return { valid: true };
    }

    if (action.type === 'RESIGN') {
      return { valid: true };
    }

    if (action.type === 'SUBMIT_ANSWER') {
      if (state.phase !== 'ANSWERING') {
        return {
          valid: false,
          errorCode: 'INVALID_PHASE',
          errorMessage: 'Cannot submit answer outside of ANSWERING phase',
        };
      }

      if (action.roundIndex !== state.currentRoundIndex) {
        return {
          valid: false,
          errorCode: 'STALE_ROUND',
          errorMessage: `Expected round ${state.currentRoundIndex}, received ${action.roundIndex}`,
        };
      }

      if (action.optionIndex < 0 || action.optionIndex > 3) {
        return {
          valid: false,
          errorCode: 'INVALID_OPTION',
          errorMessage: 'Option index must be 0, 1, 2, or 3',
        };
      }

      const player = state.players.find((p) => p.playerId === actorUserId);
      if (!player) {
        return { valid: false, errorCode: 'NOT_A_PLAYER' };
      }

      if (player.selectedOption !== null) {
        return {
          valid: false,
          errorCode: 'ALREADY_ANSWERED',
          errorMessage: 'You have already submitted an answer for this round',
        };
      }

      return { valid: true };
    }

    if (action.type === 'PROCEED_ROUND') {
      if (state.phase !== 'ROUND_REVEAL') {
        return {
          valid: false,
          errorCode: 'INVALID_PHASE',
          errorMessage: 'Can only proceed from ROUND_REVEAL phase',
        };
      }
      return { valid: true };
    }

    return { valid: false, errorCode: 'UNKNOWN_ACTION' };
  }

  public reduce(state: TriviaState, envelope: ActionEnvelope<TriviaAction>): TriviaState {
    const action = envelope.clientAction;
    const nextVersion = state.stateVersion + 1;
    const now = envelope.serverTimestampMs;

    // 1. System Timeout Expiration
    if (action.type === 'TIMEOUT_EXPIRED') {
      if (state.phase === 'ANSWERING') {
        // Force transition to ROUND_REVEAL (unanswered players get 0 points)
        return this.resolveRound(state, nextVersion, now);
      } else {
        // Proceed to next round or complete match
        return this.advanceNextRound(state, nextVersion, now);
      }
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

    // 3. Submit Answer
    if (action.type === 'SUBMIT_ANSWER') {
      const updatedPlayers = state.players.map((p) =>
        p.playerId === envelope.actorUserId
          ? { ...p, selectedOption: action.optionIndex, answeredAtMs: now }
          : p
      ) as unknown as [TriviaPlayerState, TriviaPlayerState];

      const intermediateState: TriviaState = {
        ...state,
        players: updatedPlayers,
        stateVersion: nextVersion,
      };

      // Check if both players have submitted answers
      const bothAnswered = updatedPlayers.every((p) => p.selectedOption !== null);
      if (bothAnswered) {
        return this.resolveRound(intermediateState, nextVersion + 1, now);
      }

      return intermediateState;
    }

    // 4. Proceed Round
    if (action.type === 'PROCEED_ROUND') {
      return this.advanceNextRound(state, nextVersion, now);
    }

    return state;
  }

  private resolveRound(state: TriviaState, nextVersion: number, now: number): TriviaState {
    const question = state.questions[state.currentRoundIndex]!;
    const correctIdx = question.correctOptionIndex;

    const updatedPlayers = state.players.map((p) => {
      if (p.selectedOption === correctIdx) {
        const timeTakenMs = Math.max(0, (p.answeredAtMs || now) - state.roundStartedAtMs);
        const speedBonus = Math.max(0, Math.floor((state.roundDurationMs - timeTakenMs) / 150));
        const roundPoints = 100 + speedBonus;
        return { ...p, score: p.score + roundPoints };
      }
      return p;
    }) as unknown as [TriviaPlayerState, TriviaPlayerState];

    const roundSummary: TriviaRoundSummary = {
      roundIndex: state.currentRoundIndex,
      questionId: question.id,
      correctOptionIndex: correctIdx,
      playerAnswers: {
        [state.players[0]!.playerId]: updatedPlayers[0]!.selectedOption,
        [state.players[1]!.playerId]: updatedPlayers[1]!.selectedOption,
      },
      playerScores: {
        [state.players[0]!.playerId]: updatedPlayers[0]!.score,
        [state.players[1]!.playerId]: updatedPlayers[1]!.score,
      },
    };

    const nextHistory = [...state.roundHistory, roundSummary];

    // Reveal duration: 4 seconds before advancing
    const revealDeadline = now + 4000;

    return {
      ...state,
      players: updatedPlayers,
      phase: 'ROUND_REVEAL',
      roundHistory: nextHistory,
      stateVersion: nextVersion,
      deadlineAtMs: revealDeadline,
    };
  }

  private advanceNextRound(state: TriviaState, nextVersion: number, now: number): TriviaState {
    const nextRoundIndex = state.currentRoundIndex + 1;

    // Check if match is finished (all 5 rounds completed)
    if (nextRoundIndex >= state.questions.length) {
      const p1 = state.players[0]!;
      const p2 = state.players[1]!;
      let winnerId: string | null = null;
      let isDraw = false;

      if (p1.score > p2.score) {
        winnerId = p1.playerId;
      } else if (p2.score > p1.score) {
        winnerId = p2.playerId;
      } else {
        isDraw = true;
      }

      const outcome: GameOutcome = {
        winnerPlayerId: winnerId,
        isDraw,
        reason: isDraw ? 'DRAW' : 'WIN',
        completedAtMs: now,
      };

      return {
        ...state,
        status: 'COMPLETED',
        winnerPlayerId: winnerId,
        outcome,
        stateVersion: nextVersion,
        deadlineAtMs: 0,
      };
    }

    // Reset player answers for next round
    const nextPlayers = state.players.map((p) => ({
      ...p,
      selectedOption: null,
      answeredAtMs: null,
    })) as unknown as [TriviaPlayerState, TriviaPlayerState];

    return {
      ...state,
      players: nextPlayers,
      currentRoundIndex: nextRoundIndex,
      phase: 'ANSWERING',
      roundStartedAtMs: now,
      stateVersion: nextVersion,
      deadlineAtMs: now + state.roundDurationMs,
    };
  }

  public maskStateForPlayer(state: TriviaState, playerId: string): TriviaPublicState {
    return this.getPublicState(state, playerId);
  }

  public getPublicState(state: TriviaState, viewerUserId: string): TriviaPublicState {
    const question = state.questions[state.currentRoundIndex]!;

    const publicQuestion: TriviaPublicQuestion = {
      id: question.id,
      category: question.category,
      question: question.question,
      options: question.options,
      // Strictly masked in ANSWERING phase!
      correctOptionIndex: state.phase === 'ROUND_REVEAL' ? question.correctOptionIndex : null,
    };

    const publicPlayers: TriviaPublicPlayerState[] = state.players.map((p) => ({
      playerId: p.playerId,
      displayName: p.displayName,
      seat: p.seat,
      score: p.score,
      hasAnswered: p.selectedOption !== null,
      selectedOption: state.phase === 'ROUND_REVEAL' ? p.selectedOption : null,
    }));

    return {
      matchId: state.matchId,
      currentRoundIndex: state.currentRoundIndex,
      totalRounds: state.questions.length,
      phase: state.phase,
      currentQuestion: publicQuestion,
      players: publicPlayers,
      roundHistory: state.roundHistory,
      stateVersion: state.stateVersion,
      status: state.status,
      winnerPlayerId: state.winnerPlayerId,
      outcome: state.outcome,
      deadlineAtMs: state.deadlineAtMs,
      legalActions: this.getLegalActions(state, viewerUserId),
    };
  }

  public getLegalActions(state: TriviaState, playerId: string): readonly TriviaAction[] {
    if (state.status !== 'IN_PROGRESS') return [];

    const player = state.players.find((p) => p.playerId === playerId);
    if (!player) return [];

    if (state.phase === 'ANSWERING' && player.selectedOption === null) {
      return [
        { type: 'SUBMIT_ANSWER', roundIndex: state.currentRoundIndex, optionIndex: 0 },
        { type: 'SUBMIT_ANSWER', roundIndex: state.currentRoundIndex, optionIndex: 1 },
        { type: 'SUBMIT_ANSWER', roundIndex: state.currentRoundIndex, optionIndex: 2 },
        { type: 'SUBMIT_ANSWER', roundIndex: state.currentRoundIndex, optionIndex: 3 },
        { type: 'RESIGN' },
      ];
    }

    if (state.phase === 'ROUND_REVEAL') {
      return [{ type: 'PROCEED_ROUND' }, { type: 'RESIGN' }];
    }

    return [{ type: 'RESIGN' }];
  }

  public getOutcome(state: TriviaState): GameOutcome | null {
    return state.outcome;
  }

  public getNextDeadline(state: TriviaState): DeadlineSpec | null {
    if (state.status !== 'IN_PROGRESS') return null;
    return {
      matchId: state.matchId,
      deadlineId: buildDeadlineId('trivia', state.matchId, state.stateVersion)!,
      deadlineAtMs: state.deadlineAtMs,
      policy: 'AUTO_PASS',
    };
  }
}

export const quickTriviaEngine = new QuickTriviaEngine();
