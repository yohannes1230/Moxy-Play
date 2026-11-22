import { describe, it, expect, beforeEach } from 'vitest';
import {
  InMemoryRoomRepository,
  generateRoomCode,
  generateInviteToken,
  hashToken,
  hashInviteToken,
} from './rooms.js';

describe('InMemoryRoomRepository & Room Utilities', () => {
  let roomRepo: InMemoryRoomRepository;

  beforeEach(() => {
    roomRepo = new InMemoryRoomRepository();
  });

  describe('Tokens and Codes', () => {
    it('generates 6-character uppercase unguessable room codes without ambiguous characters', () => {
      const code = generateRoomCode();
      expect(code).toHaveLength(6);
      expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      // Ensure no 0, O, 1, I
      expect(code).not.toMatch(/[01OI]/);
    });

    it('generates 64-hex-character invite tokens (32 bytes)', () => {
      const token = generateInviteToken();
      expect(token).toHaveLength(64);
      expect(token).toMatch(/^[0-9a-f]{64}$/);
    });

    it('hashes room codes deterministically in uppercase', () => {
      const h1 = hashToken('abc234');
      const h2 = hashToken('ABC234');
      const h3 = hashToken('  ABC234  ');
      expect(h1).toBe(h2);
      expect(h2).toBe(h3);
    });

    it('hashes invite tokens deterministically', () => {
      const token = 'abcdef1234567890abcdef1234567890';
      const h1 = hashInviteToken(token);
      const h2 = hashInviteToken(`  ${token}  `);
      expect(h1).toBe(h2);
    });
  });

  describe('Room Lifecycle & Seat Allocation', () => {
    it('creates a room and adds host to seat 0 with WAITING status', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const result = await roomRepo.createRoom({
        gameId: '22222222-2222-2222-2222-222222222222',
        hostUserId: hostId,
        visibility: 'PUBLIC',
        maxPlayers: 2,
        hostDisplayName: 'HostPlayer',
      });

      expect(result.room).toBeDefined();
      expect(result.room.id).toBeDefined();
      expect(result.room.status).toBe('WAITING');
      expect(result.room.hostUserId).toBe(hostId);
      expect(result.room.maxPlayers).toBe(2);
      expect(result.roomCode).toHaveLength(6);
      expect(result.inviteToken).toHaveLength(64);

      expect(result.room.players).toHaveLength(1);
      expect(result.room.players[0]!.userId).toBe(hostId);
      expect(result.room.players[0]!.seat).toBe(0);
      expect(result.room.players[0]!.displayName).toBe('HostPlayer');
    });

    it('allows looking up room by id, code, and invite token', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const { room, roomCode, inviteToken } = await roomRepo.createRoom({
        gameId: '22222222-2222-2222-2222-222222222222',
        hostUserId: hostId,
        visibility: 'PUBLIC',
      });

      const byId = await roomRepo.getRoomById(room.id);
      expect(byId?.id).toBe(room.id);

      const byCode = await roomRepo.getRoomByCode(roomCode);
      expect(byCode?.id).toBe(room.id);

      const byToken = await roomRepo.getRoomByInviteToken(inviteToken);
      expect(byToken?.id).toBe(room.id);

      const notFound = await roomRepo.getRoomByCode('NONEXIST');
      expect(notFound).toBeNull();
    });

    it('allocates the next available seat and transitions room to READY when maxPlayers reached', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const player2Id = '33333333-3333-3333-3333-333333333333';

      const { room } = await roomRepo.createRoom({
        gameId: '22222222-2222-2222-2222-222222222222',
        hostUserId: hostId,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      const joinResult = await roomRepo.joinRoom({
        roomId: room.id,
        userId: player2Id,
        displayName: 'SecondPlayer',
      });

      expect(joinResult.success).toBe(true);
      expect(joinResult.seat).toBe(1);
      expect(joinResult.room?.status).toBe('READY');
      expect(joinResult.room?.players).toHaveLength(2);
      expect(joinResult.room?.roomVersion).toBe(1);
    });

    it('rejects joining when room is full (capacity enforcement)', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const p2 = '33333333-3333-3333-3333-333333333333';
      const p3 = '44444444-4444-4444-4444-444444444444';

      const { room } = await roomRepo.createRoom({
        gameId: '22222222-2222-2222-2222-222222222222',
        hostUserId: hostId,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      await roomRepo.joinRoom({ roomId: room.id, userId: p2 });

      // Room is now full (status: READY)
      const join3 = await roomRepo.joinRoom({ roomId: room.id, userId: p3 });
      expect(join3.success).toBe(false);
      expect(join3.error?.code).toBe('ROOM_NOT_JOINABLE');
    });

    it('prevents a player from joining the same room twice', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';

      const { room } = await roomRepo.createRoom({
        gameId: '22222222-2222-2222-2222-222222222222',
        hostUserId: hostId,
        visibility: 'PUBLIC',
        maxPlayers: 3,
      });

      // Host tries to join again
      const joinHostAgain = await roomRepo.joinRoom({ roomId: room.id, userId: hostId });
      expect(joinHostAgain.success).toBe(false);
      expect(joinHostAgain.error?.code).toBe('ALREADY_IN_ROOM');
    });

    it('reuses lowest available seat when a player leaves', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const p2 = '22222222-2222-2222-2222-222222222222';
      const p3 = '33333333-3333-3333-3333-333333333333';
      const p4 = '44444444-4444-4444-4444-444444444444';

      const { room } = await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: hostId,
        visibility: 'PUBLIC',
        maxPlayers: 4,
      });

      // P2 joins -> seat 1
      await roomRepo.joinRoom({ roomId: room.id, userId: p2 });
      // P3 joins -> seat 2
      await roomRepo.joinRoom({ roomId: room.id, userId: p3 });

      // P2 leaves -> seat 1 becomes free
      const leaveResult = await roomRepo.leaveRoom({ roomId: room.id, userId: p2 });
      expect(leaveResult.success).toBe(true);

      // P4 joins -> should get seat 1 (lowest free), not seat 3
      const joinP4 = await roomRepo.joinRoom({ roomId: room.id, userId: p4 });
      expect(joinP4.success).toBe(true);
      expect(joinP4.seat).toBe(1);
    });

    it('cancels the room if the host leaves while room is WAITING', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const { room } = await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: hostId,
        visibility: 'PUBLIC',
      });

      const leaveResult = await roomRepo.leaveRoom({ roomId: room.id, userId: hostId });
      expect(leaveResult.success).toBe(true);
      expect(leaveResult.room?.status).toBe('CANCELLED');
    });

    it('allows host to explicitly cancel a room', async () => {
      const hostId = '11111111-1111-1111-1111-111111111111';
      const nonHost = '99999999-9999-9999-9999-999999999999';

      const { room } = await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: hostId,
        visibility: 'PUBLIC',
      });

      // Non-host cannot cancel
      const unauthorized = await roomRepo.cancelRoom({ roomId: room.id, hostUserId: nonHost });
      expect(unauthorized.success).toBe(false);
      expect(unauthorized.error?.code).toBe('UNAUTHORIZED_HOST');

      // Host cancels
      const hostCancel = await roomRepo.cancelRoom({ roomId: room.id, hostUserId: hostId });
      expect(hostCancel.success).toBe(true);
      expect(hostCancel.room?.status).toBe('CANCELLED');
    });

    it('lists only public, non-expired, waiting/ready rooms', async () => {
      const host1 = '11111111-1111-1111-1111-111111111111';
      const host2 = '22222222-2222-2222-2222-222222222222';
      const host3 = '33333333-3333-3333-3333-333333333333';

      // Public room
      await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: host1,
        visibility: 'PUBLIC',
      });

      // Private room
      await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: host2,
        visibility: 'PRIVATE',
      });

      // Cancelled room
      const { room: room3 } = await roomRepo.createRoom({
        gameId: '00000000-0000-0000-0000-000000000000',
        hostUserId: host3,
        visibility: 'PUBLIC',
      });
      await roomRepo.cancelRoom({ roomId: room3.id, hostUserId: host3 });

      const publicRooms = await roomRepo.listPublicRooms();
      expect(publicRooms).toHaveLength(1);
      expect(publicRooms[0]!.hostUserId).toBe(host1);
    });
  });
});
