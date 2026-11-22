import { describe, it, expect } from 'vitest';
import {
  createRoomSchema,
  joinRoomSchema,
  leaveRoomSchema,
  cancelRoomSchema,
  roomInviteQuerySchema,
} from './room.js';
import {
  matchmakingQueueSchema,
  readyConfirmSchema,
  readyDeclineSchema,
  matchResyncSchema,
} from './action.js';

describe('Room & Matchmaking Validation Schemas', () => {
  describe('createRoomSchema', () => {
    it('accepts valid room creation payload with defaults', () => {
      const parsed = createRoomSchema.parse({
        gameSlug: 'xo',
      });
      expect(parsed.gameSlug).toBe('xo');
      expect(parsed.visibility).toBe('PUBLIC');
      expect(parsed.maxPlayers).toBe(2);
      expect(parsed.durationMinutes).toBe(30);
    });

    it('accepts custom visibility and player limits', () => {
      const parsed = createRoomSchema.parse({
        gameSlug: 'ludo',
        visibility: 'PRIVATE',
        maxPlayers: 4,
        durationMinutes: 45,
      });
      expect(parsed.visibility).toBe('PRIVATE');
      expect(parsed.maxPlayers).toBe(4);
      expect(parsed.durationMinutes).toBe(45);
    });

    it('rejects invalid gameSlug or out-of-range player counts', () => {
      expect(() => createRoomSchema.parse({ gameSlug: 'x' })).toThrow();
      expect(() => createRoomSchema.parse({ gameSlug: 'xo', maxPlayers: 1 })).toThrow();
      expect(() => createRoomSchema.parse({ gameSlug: 'xo', maxPlayers: 9 })).toThrow();
    });
  });

  describe('joinRoomSchema', () => {
    it('accepts join by roomId', () => {
      const parsed = joinRoomSchema.parse({
        roomId: '11111111-1111-1111-1111-111111111111',
      });
      expect(parsed.roomId).toBe('11111111-1111-1111-1111-111111111111');
    });

    it('accepts join by roomCode', () => {
      const parsed = joinRoomSchema.parse({
        roomCode: 'ABC234',
      });
      expect(parsed.roomCode).toBe('ABC234');
    });

    it('accepts join by inviteToken', () => {
      const parsed = joinRoomSchema.parse({
        inviteToken: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      });
      expect(parsed.inviteToken).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f90');
    });

    it('rejects when none of roomId, roomCode, or inviteToken are provided', () => {
      expect(() => joinRoomSchema.parse({})).toThrow(
        'Must provide at least one of roomId, roomCode, or inviteToken'
      );
    });

    it('rejects invalid roomId UUID format', () => {
      expect(() => joinRoomSchema.parse({ roomId: 'not-a-uuid' })).toThrow();
    });
  });

  describe('leaveRoomSchema & cancelRoomSchema', () => {
    it('accepts valid UUID', () => {
      const uuid = '11111111-1111-1111-1111-111111111111';
      expect(leaveRoomSchema.parse({ roomId: uuid }).roomId).toBe(uuid);
      expect(cancelRoomSchema.parse({ roomId: uuid }).roomId).toBe(uuid);
    });

    it('rejects invalid UUID', () => {
      expect(() => leaveRoomSchema.parse({ roomId: '123' })).toThrow();
      expect(() => cancelRoomSchema.parse({ roomId: '123' })).toThrow();
    });
  });

  describe('roomInviteQuerySchema', () => {
    it('validates invite query token', () => {
      const token = '1234567890abcdef1234567890abcdef';
      expect(roomInviteQuerySchema.parse({ token }).token).toBe(token);
      expect(() => roomInviteQuerySchema.parse({ token: 'short' })).toThrow();
    });
  });

  describe('matchmaking schemas', () => {
    it('validates queue join payload', () => {
      expect(matchmakingQueueSchema.parse({ gameSlug: 'chess' }).gameSlug).toBe('chess');
      expect(() => matchmakingQueueSchema.parse({ gameSlug: '' })).toThrow();
    });

    it('validates ready confirm and decline payloads', () => {
      const matchId = '11111111-1111-1111-1111-111111111111';
      expect(readyConfirmSchema.parse({ matchId }).matchId).toBe(matchId);
      expect(readyDeclineSchema.parse({ matchId }).matchId).toBe(matchId);
      expect(() => readyConfirmSchema.parse({ matchId: 'not-uuid' })).toThrow();
    });

    it('validates match resync payload', () => {
      const matchId = '11111111-1111-1111-1111-111111111111';
      expect(matchResyncSchema.parse({ matchId, lastKnownVersion: 5 }).lastKnownVersion).toBe(5);
      expect(() => matchResyncSchema.parse({ matchId, lastKnownVersion: -1 })).toThrow();
    });
  });
});
