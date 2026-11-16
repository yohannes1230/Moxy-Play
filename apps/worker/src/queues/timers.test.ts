import { describe, it, expect } from 'vitest';
import { timerJobDataSchema } from './timers.js';

describe('Timer Worker Job Schema Validation', () => {
  const validJobData = {
    matchId: '123e4567-e89b-12d3-a456-426614174000',
    deadlineId: 'deadline_turn_1',
    turnVersion: 2,
    targetPlayerId: '223e4567-e89b-12d3-a456-426614174001',
    policy: 'AUTO_PASS' as const,
  };

  it('validates a correct timer job payload', () => {
    const result = timerJobDataSchema.safeParse(validJobData);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.matchId).toBe(validJobData.matchId);
      expect(result.data.turnVersion).toBe(2);
      expect(result.data.policy).toBe('AUTO_PASS');
    }
  });

  it('rejects an invalid matchId that is not a UUID', () => {
    const result = timerJobDataSchema.safeParse({
      ...validJobData,
      matchId: 'not-a-valid-uuid',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a negative turnVersion', () => {
    const result = timerJobDataSchema.safeParse({
      ...validJobData,
      turnVersion: -1,
    });
    expect(result.success).toBe(false);
  });

  it('rejects an unsupported timeout policy', () => {
    const result = timerJobDataSchema.safeParse({
      ...validJobData,
      policy: 'INVALID_POLICY',
    });
    expect(result.success).toBe(false);
  });

  it('allows optional targetPlayerId to be omitted', () => {
    const { targetPlayerId: _, ...withoutPlayer } = validJobData;
    const result = timerJobDataSchema.safeParse(withoutPlayer);
    expect(result.success).toBe(true);
  });
});
