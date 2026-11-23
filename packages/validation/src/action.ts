import { z } from 'zod';

export const clientActionEnvelopeSchema = z.object({
  matchId: z.string().uuid(),
  actionId: z.string().min(1).max(64),
  expectedVersion: z.number().int().nonnegative(),
  action: z.record(z.string(), z.unknown()),
});

export const matchmakingQueueSchema = z.object({
  gameSlug: z.string().min(2).max(50),
});

export const readyConfirmSchema = z.object({
  matchId: z.string().uuid(),
});

export const readyDeclineSchema = z.object({
  matchId: z.string().uuid(),
});

export const matchResyncSchema = z.object({
  matchId: z.string().uuid(),
  lastKnownVersion: z.number().int().nonnegative().optional().default(0),
});
