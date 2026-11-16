import { z } from 'zod';

export const createRoomSchema = z.object({
  gameSlug: z.string().min(2).max(50),
  visibility: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
  maxPlayers: z.number().int().min(2).max(8).default(2),
  password: z.string().min(4).max(32).optional(),
});

export const joinRoomSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUIDv4' }),
  password: z.string().max(32).optional(),
});

export const leaveRoomSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUIDv4' }),
});

export const roomInviteQuerySchema = z.object({
  token: z.string().min(16).max(128),
});
