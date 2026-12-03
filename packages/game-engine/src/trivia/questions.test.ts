import { describe, it, expect } from 'vitest';
import {
  TRIVIA_QUESTIONS,
  validateTriviaQuestionBank,
  getEligibleTriviaQuestions,
  QuickTriviaEngine,
} from './index.js';

const triviaEngine = new QuickTriviaEngine();

describe('T8 Trivia Question Bank & Deterministic Shuffling', () => {
  it('validates 150+ unique EN & AM questions with Zod schema and marks all unreviewed initially', () => {
    const validated = validateTriviaQuestionBank(TRIVIA_QUESTIONS);
    expect(validated.length).toBeGreaterThanOrEqual(150);

    const enCount = validated.filter((q) => q.language === 'en').length;
    const amCount = validated.filter((q) => q.language === 'am').length;
    expect(enCount).toBeGreaterThanOrEqual(90);
    expect(amCount).toBeGreaterThanOrEqual(50);

    for (const q of validated) {
      expect(q.reviewed).toBe(false);
    }
  });

  it('blocks unreviewed questions outside development and test environments', () => {
    expect(() => getEligibleTriviaQuestions('production')).toThrow(/TRIVIA_REVIEW_REQUIRED/);
    expect(() => getEligibleTriviaQuestions('staging')).toThrow(/TRIVIA_REVIEW_REQUIRED/);
    expect(getEligibleTriviaQuestions('test').length).toBeGreaterThanOrEqual(150);
    expect(getEligibleTriviaQuestions('development').length).toBeGreaterThanOrEqual(150);
  });

  it('never repeats a question in a match, distributes correctOptionIndex across 0..3 over 1000 matches, and replays deterministically', () => {
    const players = [
      { id: '11111111-1111-4111-8111-111111111111', seat: 0, displayName: 'P1' },
      { id: '22222222-2222-4222-8222-222222222222', seat: 1, displayName: 'P2' },
    ];
    const indexCounts = [0, 0, 0, 0];
    const seenQuestions = new Set<string>();

    for (let i = 0; i < 1000; i++) {
      const state = triviaEngine.createInitialState(players, undefined, {
        matchId: `trivia-dist-${i}`,
        serverTimestampMs: 1700000000000 + i * 97,
      });

      expect(state.questions.length).toBe(5);
      const matchIds = new Set(state.questions.map((q) => q.id));
      expect(matchIds.size).toBe(5);

      for (const q of state.questions) {
        seenQuestions.add(q.id);
        expect(q.correctOptionIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctOptionIndex).toBeLessThanOrEqual(3);
        indexCounts[q.correctOptionIndex]!++;
      }
    }

    // All 4 option positions should be well-distributed (~1250 each out of 5000)
    for (let idx = 0; idx < 4; idx++) {
      expect(indexCounts[idx]).toBeGreaterThan(900);
      expect(indexCounts[idx]).toBeLessThan(1600);
    }
    expect(seenQuestions.size).toBe(TRIVIA_QUESTIONS.length);

    // Deterministic replay check
    const sA = triviaEngine.createInitialState(players, undefined, {
      matchId: 'trivia-replay-check',
      serverTimestampMs: 1700000001234,
    });
    const sB = triviaEngine.createInitialState(players, undefined, {
      matchId: 'trivia-replay-check',
      serverTimestampMs: 1700000001234,
    });
    expect(sA.questions).toEqual(sB.questions);
  });
});
