import { describe, it, expect, afterEach } from 'vitest';
import { io as Client } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  InMemoryMatchRepository,
  InMemoryAuthSessionRepository,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { buildServer } from '../server.js';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';
import { InMemoryPresenceService } from '../services/presence.js';
import { RedisMatchmakingService } from '../services/redisMatchmaking.js';

describe('Stage 9 Production Guards & Recovery Error Visibility', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevWebAppUrl = process.env.WEB_APP_URL;
  const prevWebhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const prevMockAuth = process.env.ENABLE_DEV_MOCK_AUTH;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.WEB_APP_URL = prevWebAppUrl;
    process.env.TELEGRAM_WEBHOOK_SECRET = prevWebhookSecret;
    process.env.ENABLE_DEV_MOCK_AUTH = prevMockAuth;
  });

  it('Trivia production guard: returns HTTP 503 GAME_TEMPORARILY_DISABLED on POST /api/v1/rooms while keeping XO enabled', async () => {
    process.env.NODE_ENV = 'production';
    process.env.WEB_APP_URL = 'https://example.com';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'prod_webhook_secret_min_16_chars';
    process.env.ENABLE_DEV_MOCK_AUTH = 'false';

    const playerRepo = new InMemoryPlayerRepository();
    const roomRepo = new InMemoryRoomRepository();
    const matchRepo = new InMemoryMatchRepository();
    const authSessionRepo = new InMemoryAuthSessionRepository();

    const { player } = await playerRepo.bootstrapPlayer({
      id: 900101,
      first_name: 'ProdUser',
    });
    await playerRepo.acceptTerms(player.id, ACTIVE_TERMS_POLICY_VERSION);

    const jwtSecret =
      process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
    const token = jwt.sign({ sub: player.id, displayName: 'ProdUser' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
      expiresIn: '1h',
    });

    const noopScheduler = {
      scheduleTimer: async () => {},
      cancelTimer: async () => {},
      hasTimer: async () => false,
      getTimerJobState: async () => 'missing' as const,
      getFailedTimerInfo: async () => null,
      requeueFailedTimer: async () => ({ requeued: false, generation: 0 }),
    };
    const noopSubscriber = {
      subscribe: async () => 0,
      on: () => {},
      quit: async () => 'OK',
    } as unknown as import('ioredis').Redis;

    const { app } = await buildServer({
      playerRepo,
      roomRepo,
      matchRepo,
      authSessionRepo,
      matchmakingService: new InMemoryMatchmakingService(),
      presenceService: new InMemoryPresenceService(),
      timerScheduler: noopScheduler,
      matchEventSubscriber: noopSubscriber,
    });

    try {
      const triviaRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${token}` },
        payload: { gameSlug: 'trivia', visibility: 'PUBLIC', maxPlayers: 2 },
      });
      expect(triviaRes.statusCode).toBe(503);
      expect(triviaRes.json()).toMatchObject({
        error: { code: 'GAME_TEMPORARILY_DISABLED' },
      });

      const xoRes = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        headers: { authorization: `Bearer ${token}` },
        payload: { gameSlug: 'xo', visibility: 'PUBLIC', maxPlayers: 2 },
      });
      expect(xoRes.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('Trivia production guard: emits GAME_TEMPORARILY_DISABLED on Socket.IO matchmaking:queue_join while keeping XO enabled', async () => {
    process.env.NODE_ENV = 'production';
    process.env.WEB_APP_URL = 'https://example.com';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'prod_webhook_secret_min_16_chars';
    process.env.ENABLE_DEV_MOCK_AUTH = 'false';

    const playerRepo = new InMemoryPlayerRepository();
    const roomRepo = new InMemoryRoomRepository();
    const matchRepo = new InMemoryMatchRepository();
    const authSessionRepo = new InMemoryAuthSessionRepository();

    const { player } = await playerRepo.bootstrapPlayer({
      id: 900102,
      first_name: 'ProdSocketUser',
    });
    await playerRepo.acceptTerms(player.id, ACTIVE_TERMS_POLICY_VERSION);

    const jwtSecret =
      process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
    const token = jwt.sign({ sub: player.id, displayName: 'ProdSocketUser' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
      expiresIn: '1h',
    });

    const noopScheduler = {
      scheduleTimer: async () => {},
      cancelTimer: async () => {},
      hasTimer: async () => false,
      getTimerJobState: async () => 'missing' as const,
      getFailedTimerInfo: async () => null,
      requeueFailedTimer: async () => ({ requeued: false, generation: 0 }),
    };
    const noopSubscriber = {
      subscribe: async () => 0,
      on: () => {},
      quit: async () => 'OK',
    } as unknown as import('ioredis').Redis;

    const { app } = await buildServer({
      playerRepo,
      roomRepo,
      matchRepo,
      authSessionRepo,
      matchmakingService: new InMemoryMatchmakingService(),
      presenceService: new InMemoryPresenceService(),
      timerScheduler: noopScheduler,
      matchEventSubscriber: noopSubscriber,
    });

    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address() as { port: number };
    const client = Client(`http://127.0.0.1:${addr.port}`, {
      auth: { token },
      transports: ['websocket'],
    });

    try {
      await new Promise<void>((resolve, reject) => {
        client.on('connect', () => resolve());
        client.on('connect_error', (e) => reject(e));
      });

      const rejected = await new Promise<{ code: string; message: string }>((resolve) => {
        client.once('game:action_rejected', (d: { code: string; message: string }) => resolve(d));
        client.emit('matchmaking:queue_join', { gameSlug: 'trivia' });
      });
      expect(rejected.code).toBe('GAME_TEMPORARILY_DISABLED');

      const queued = await new Promise<{ gameSlug: string }>((resolve) => {
        client.once('matchmaking:queue_status', (d: { gameSlug: string }) => resolve(d));
        client.emit('matchmaking:queue_join', { gameSlug: 'xo' });
      });
      expect(queued.gameSlug).toBe('xo');
    } finally {
      client.disconnect();
      await app.close();
    }
  });

  it('Matchmaking recovery error visibility: invokes onRecoveryError when periodic recovery fails', async () => {
    const mockRedis = {
      zrangebyscore: async () => {
        throw new Error('SIMULATED_REDIS_TIMEOUT');
      },
    } as unknown as import('ioredis').Redis;

    const captured: string[] = [];
    const svc = new RedisMatchmakingService(mockRedis, {
      recoveryIntervalMs: 25,
      onRecoveryError: (err) => {
        captured.push(err instanceof Error ? err.message : String(err));
      },
    });

    try {
      const waitUntil = Date.now() + 500;
      while (Date.now() < waitUntil && captured.length === 0) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(captured.length).toBeGreaterThanOrEqual(1);
      expect(captured[0]).toContain('SIMULATED_REDIS_TIMEOUT');
    } finally {
      await svc.close();
    }
  });

  it('Trivia production guard: hides Trivia rooms from GET /rooms/public and blocks POST /rooms/join & Socket room:join while keeping XO open', async () => {
    process.env.NODE_ENV = 'production';
    process.env.WEB_APP_URL = 'https://example.com';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'prod_webhook_secret_min_16_chars';
    process.env.ENABLE_DEV_MOCK_AUTH = 'false';

    const playerRepo = new InMemoryPlayerRepository();
    const roomRepo = new InMemoryRoomRepository();
    const matchRepo = new InMemoryMatchRepository();
    const authSessionRepo = new InMemoryAuthSessionRepository();

    const { player: host } = await playerRepo.bootstrapPlayer({ id: 900103, first_name: 'Host' });
    const { player: joiner } = await playerRepo.bootstrapPlayer({
      id: 900104,
      first_name: 'Joiner',
    });
    await playerRepo.acceptTerms(host.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(joiner.id, ACTIVE_TERMS_POLICY_VERSION);

    // Pre-existing Trivia and XO public rooms in repository
    const triviaRoom = await roomRepo.createRoom({
      gameId: '10000000-0000-0000-0000-000000000006',
      hostUserId: host.id,
      visibility: 'PUBLIC',
      maxPlayers: 2,
    });
    const xoRoom = await roomRepo.createRoom({
      gameId: '10000000-0000-0000-0000-000000000001',
      hostUserId: host.id,
      visibility: 'PUBLIC',
      maxPlayers: 2,
    });

    const jwtSecret =
      process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
    const joinerToken = jwt.sign({ sub: joiner.id, displayName: 'Joiner' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
      expiresIn: '1h',
    });

    const noopScheduler = {
      scheduleTimer: async () => {},
      cancelTimer: async () => {},
      hasTimer: async () => false,
      getTimerJobState: async () => 'missing' as const,
      getFailedTimerInfo: async () => null,
      requeueFailedTimer: async () => ({ requeued: false, generation: 0 }),
    };
    const noopSubscriber = {
      subscribe: async () => 0,
      on: () => {},
      quit: async () => 'OK',
    } as unknown as import('ioredis').Redis;

    const { app } = await buildServer({
      playerRepo,
      roomRepo,
      matchRepo,
      authSessionRepo,
      matchmakingService: new InMemoryMatchmakingService(),
      presenceService: new InMemoryPresenceService(),
      timerScheduler: noopScheduler,
      matchEventSubscriber: noopSubscriber,
    });

    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address() as { port: number };
    const client = Client(`http://127.0.0.1:${addr.port}`, {
      auth: { token: joinerToken },
      transports: ['websocket'],
    });

    try {
      await new Promise<void>((resolve, reject) => {
        client.on('connect', () => resolve());
        client.on('connect_error', (e) => reject(e));
      });

      // 1. GET /api/v1/rooms/public hides Trivia rooms
      const publicAll = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/public',
        headers: { authorization: `Bearer ${joinerToken}` },
      });
      expect(publicAll.statusCode).toBe(200);
      const ids = (publicAll.json() as { rooms: Array<{ id: string }> }).rooms.map((r) => r.id);
      expect(ids).toContain(xoRoom.room.id);
      expect(ids).not.toContain(triviaRoom.room.id);

      const publicTrivia = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/public?gameSlug=trivia',
        headers: { authorization: `Bearer ${joinerToken}` },
      });
      expect(publicTrivia.statusCode).toBe(200);
      expect((publicTrivia.json() as { rooms: unknown[] }).rooms).toEqual([]);

      // 2. POST /api/v1/rooms/join blocks Trivia by roomId and roomCode (503)
      const joinById = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${joinerToken}` },
        payload: { roomId: triviaRoom.room.id },
      });
      expect(joinById.statusCode).toBe(503);
      expect(joinById.json()).toMatchObject({ error: { code: 'GAME_TEMPORARILY_DISABLED' } });

      const joinByCode = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${joinerToken}` },
        payload: { roomCode: triviaRoom.roomCode },
      });
      expect(joinByCode.statusCode).toBe(503);
      expect(joinByCode.json()).toMatchObject({ error: { code: 'GAME_TEMPORARILY_DISABLED' } });

      // 3. Socket.IO room:join rejects Trivia room with GAME_TEMPORARILY_DISABLED
      const sockRejected = await new Promise<{ code: string }>((resolve) => {
        client.once('game:action_rejected', (d: { code: string }) => resolve(d));
        client.emit('room:join', { roomId: triviaRoom.room.id });
      });
      expect(sockRejected.code).toBe('GAME_TEMPORARILY_DISABLED');

      // 4. GET /api/v1/rooms/:id and GET /api/v1/rooms/invite/:token block Trivia (503) while keeping XO open
      const getTriviaRoom = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${triviaRoom.room.id}`,
        headers: { authorization: `Bearer ${joinerToken}` },
      });
      expect(getTriviaRoom.statusCode).toBe(503);
      expect(getTriviaRoom.json()).toMatchObject({ error: { code: 'GAME_TEMPORARILY_DISABLED' } });

      const getTriviaInvite = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/invite/${triviaRoom.inviteToken}`,
        headers: { authorization: `Bearer ${joinerToken}` },
      });
      expect(getTriviaInvite.statusCode).toBe(503);
      expect(getTriviaInvite.json()).toMatchObject({
        error: { code: 'GAME_TEMPORARILY_DISABLED' },
      });

      const getXoInvite = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/invite/${xoRoom.inviteToken}`,
        headers: { authorization: `Bearer ${joinerToken}` },
      });
      expect(getXoInvite.statusCode).toBe(200);

      // 5. XO room remains joinable
      const joinXo = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${joinerToken}` },
        payload: { roomId: xoRoom.room.id },
      });
      expect(joinXo.statusCode).toBe(200);
    } finally {
      client.disconnect();
      await app.close();
    }
  });
});
