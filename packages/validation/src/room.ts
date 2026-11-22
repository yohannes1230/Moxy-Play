import { z } from 'zod';

export const createRoomSchema = z.object({
  gameSlug: z.string().min(2).max(50),
  visibility: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
  maxPlayers: z.number().int().min(2).max(8).default(2),
  durationMinutes: z.number().int().min(5).max(120).optional().default(30),
  password: z.string().min(4).max(32).optional(),
});

export const joinRoomSchema = z
  .object({
    roomId: z.string().uuid({ message: 'roomId must be a valid UUIDv4' }).optional(),
    roomCode: z.string().min(4).max(16).optional(),
    inviteToken: z.string().min(16).max(128).optional(),
    password: z.string().max(32).optional(),
  })
  .refine((data) => Boolean(data.roomId || data.roomCode || data.inviteToken), {
    message: 'Must provide at least one of roomId, roomCode, or inviteToken',
  });

export const leaveRoomSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUIDv4' }),
});

export const cancelRoomSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUIDv4' }),
});

export const roomInviteQuerySchema = z.object({
  token: z.string().min(16).max(128),
});
