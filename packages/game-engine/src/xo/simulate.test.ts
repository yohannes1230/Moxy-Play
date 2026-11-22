import { describe, it, expect } from 'vitest';
import { runXOSimulationSuite } from './simulate.js';

describe('XO Headless Bot-vs-Bot Simulation & Deterministic Replay Suite', () => {
  it('executes 100+ automated game simulations with 100% deterministic replay pass rate', () => {
    const metrics = runXOSimulationSuite(100);

    expect(metrics.totalSimulations).toBe(100);
    expect(metrics.replaysPassed).toBe(100);
    expect(metrics.replaysFailed).toBe(0);
    expect(metrics.totalMoves).toBeGreaterThan(400); // Average > 4 moves per match
    expect(metrics.player1Wins + metrics.player2Wins + metrics.draws).toBe(100);
  });
});
