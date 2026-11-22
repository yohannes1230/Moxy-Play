import { describe, it, expect, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { buildServer } from '../server.js';

describe('Room Management REST Routes (/api/v1/rooms)', () => {
  const env = loadEnv();
  let playerRepo: InMemoryPlayerRepository;
  let roomRepo: InMemoryRoomRepository;
  let app: Awaited<ReturnType<typeof buildServer>>['app'];

  beforeEach(async () => {
    playerRepo = new InMemoryPlayerRepository();
    roomRepo = new InMemoryRoomRepository();
    const server = await buildServer({ playerRepo, roomRepo });
    app = server.app;
  });

  function generateTestToken(userId: string) {
    return jwt.sign(
      {
        sub: userId,
        displayName: 'Test User',
      },
      env.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: 3600,
      }
    );
  }

  async function createActivePlayer(tgId: number, name: string) {
    const { player } = await playerRepo.bootstrapPlayer({
      id: tgId,
      first_name: name,
    });
    await playerRepo.acceptTerms(player.id, ACTIVE_TERMS_POLICY_VERSION);
    return player;
  }

  describe('POST /api/v1/rooms (Create Room)', () => {
    it('rejects unauthenticated request with 401', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        payload: {
          gameSlug: 'xo',
        },
      });
      expect(res.statusCode).toBe(401);
    });

    it('creates a room and returns plain roomCode and inviteToken once to creator', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const token = generateTestToken(host.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          gameSlug: 'xo',
          visibility: 'PUBLIC',
          maxPlayers: 2,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.room).toBeDefined();
      expect(body.room.id).toBeDefined();
      expect(body.room.status).toBe('WAITING');
      expect(body.room.players).toHaveLength(1);
      expect(body.room.players[0].userId).toBe(host.id);
      expect(body.roomCode).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      expect(body.inviteToken).toHaveLength(64);
    });

    it('rejects creation from non-active players with 403', async () => {
      const { player: newPlayer } = await playerRepo.bootstrapPlayer({
        id: 1002,
        first_name: 'Pending Player',
      });
      const token = generateTestToken(newPlayer.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${token}` },
        payload: { gameSlug: 'xo' },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('ONBOARDING_REQUIRED');
    });
  });

  describe('GET /api/v1/rooms/public (List Public Rooms)', () => {
    it('returns public waiting rooms', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const token = generateTestToken(host.id);

      // Create a public room
      await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/public',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.rooms).toBeInstanceOf(Array);
      expect(body.rooms.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('POST /api/v1/rooms/join (Join Room)', () => {
    it('allows joining via 6-character roomCode', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const player2 = await createActivePlayer(1002, 'Second Player');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      const token2 = generateTestToken(player2.id);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${token2}` },
        payload: {
          roomCode: createRes.roomCode,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.seat).toBe(1);
      expect(body.room.status).toBe('READY');
      expect(body.room.players).toHaveLength(2);
    });

    it('allows joining via 32-byte inviteToken', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const player2 = await createActivePlayer(1002, 'Second Player');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PRIVATE',
        maxPlayers: 2,
      });

      const token2 = generateTestToken(player2.id);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${token2}` },
        payload: {
          inviteToken: createRes.inviteToken,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.seat).toBe(1);
    });

    it('rejects joining when room is already full with 409', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const p2 = await createActivePlayer(1002, 'Player 2');
      const p3 = await createActivePlayer(1003, 'Player 3');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      await roomRepo.joinRoom({ roomId: createRes.room.id, userId: p2.id });

      const token3 = generateTestToken(p3.id);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${token3}` },
        payload: {
          roomId: createRes.room.id,
        },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ROOM_NOT_JOINABLE');
    });
  });

  describe('POST /api/v1/rooms/:id/leave', () => {
    it('allows a player to leave a room', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const p2 = await createActivePlayer(1002, 'Player 2');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
        maxPlayers: 3,
      });

      await roomRepo.joinRoom({ roomId: createRes.room.id, userId: p2.id });

      const token2 = generateTestToken(p2.id);
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${createRes.room.id}/leave`,
        headers: { authorization: `Bearer ${token2}` },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.room.players).toHaveLength(1);
    });
  });

  describe('POST /api/v1/rooms/:id/cancel', () => {
    it('rejects cancellation from non-host with 403', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const nonHost = await createActivePlayer(1002, 'Non Host');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
      });

      const tokenNonHost = generateTestToken(nonHost.id);
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${createRes.room.id}/cancel`,
        headers: { authorization: `Bearer ${tokenNonHost}` },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('UNAUTHORIZED_HOST');
    });

    it('allows host to cancel room', async () => {
      const host = await createActivePlayer(1001, 'Host User');

      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PUBLIC',
      });

      const tokenHost = generateTestToken(host.id);
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${createRes.room.id}/cancel`,
        headers: { authorization: `Bearer ${tokenHost}` },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().room.status).toBe('CANCELLED');
    });
  });

  describe('GET /api/v1/rooms/invite/:token', () => {
    it('resolves room by invite token', async () => {
      const host = await createActivePlayer(1001, 'Host User');
      const createRes = await roomRepo.createRoom({
        gameId: '10000000-0000-0000-0000-000000000001',
        hostUserId: host.id,
        visibility: 'PRIVATE',
      });

      const token = generateTestToken(host.id);
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/invite/${createRes.inviteToken}`,
        headers: { authorization: `Bearer ${token}` },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().room.id).toBe(createRes.room.id);
    });
  });
});
