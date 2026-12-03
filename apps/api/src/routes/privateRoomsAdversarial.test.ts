import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { buildServer } from '../server.js';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  InMemoryMatchRepository,
  InMemoryAuthSessionRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  KNOWN_GAMES,
  ACTIVE_TERMS_POLICY_VERSION,
  ensureCanonicalGames,
  runMigrations,
  postgres,
  type IRoomRepository,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '../socket/multiGameCoordinator.js';

async function runRoomContractSuite(
  label: string,
  roomRepo: IRoomRepository,
  hostId: string,
  inviteeId: string,
  outsiderId: string,
  extraUserIds: string[]
) {
  // 1. Passwordless PRIVATE room
  const priv = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PRIVATE',
    maxPlayers: 2,
  });

  // Second private room (for cross-room locator attack)
  const otherPriv = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PRIVATE',
    maxPlayers: 2,
  });

  // Adversarial cases against priv.room.id:
  const r1 = await roomRepo.joinRoom({ roomId: priv.room.id, userId: outsiderId });
  expect(r1.success, `${label}: outsider + roomId only`).toBe(false);

  const r2 = await roomRepo.joinRoom({
    roomId: priv.room.id,
    userId: outsiderId,
    roomCode: 'FAKE99',
  });
  expect(r2.success, `${label}: outsider + roomId + fake roomCode`).toBe(false);

  const r3 = await roomRepo.joinRoom({
    roomId: priv.room.id,
    userId: outsiderId,
    inviteToken: 'a'.repeat(32),
  });
  expect(r3.success, `${label}: outsider + roomId + fake inviteToken`).toBe(false);

  const r4 = await roomRepo.joinRoom({
    roomId: priv.room.id,
    userId: outsiderId,
    roomCode: otherPriv.roomCode,
  });
  expect(r4.success, `${label}: outsider + roomId + OTHER roomCode`).toBe(false);

  const r5 = await roomRepo.joinRoom({
    roomId: priv.room.id,
    userId: outsiderId,
    inviteToken: otherPriv.inviteToken,
  });
  expect(r5.success, `${label}: outsider + roomId + OTHER inviteToken`).toBe(false);

  // Valid roomCode only
  const r6 = await roomRepo.joinRoom({
    roomCode: priv.roomCode,
    userId: inviteeId,
  });
  expect(r6.success, `${label}: invitee + valid roomCode only`).toBe(true);

  // Valid inviteToken only on otherPriv
  const r7 = await roomRepo.joinRoom({
    inviteToken: otherPriv.inviteToken,
    userId: inviteeId,
  });
  expect(r7.success, `${label}: invitee + valid inviteToken only`).toBe(true);

  // roomId + matching roomCode on a fresh private room
  const priv3 = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PRIVATE',
    maxPlayers: 2,
  });
  const r8 = await roomRepo.joinRoom({
    roomId: priv3.room.id,
    roomCode: priv3.roomCode,
    userId: inviteeId,
  });
  expect(r8.success, `${label}: roomId + matching roomCode`).toBe(true);

  // PUBLIC room by roomId works
  const pub = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PUBLIC',
    maxPlayers: 2,
  });
  const rPub = await roomRepo.joinRoom({ roomId: pub.room.id, userId: outsiderId });
  expect(rPub.success, `${label}: PUBLIC room by roomId`).toBe(true);

  // Password-protected PRIVATE room
  const passRoom = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PRIVATE',
    maxPlayers: 2,
    password: 'my-secret-room-password',
  });
  const pMissing = await roomRepo.joinRoom({
    inviteToken: passRoom.inviteToken,
    userId: inviteeId,
  });
  expect(pMissing.success, `${label}: invite holder without password`).toBe(false);

  const pWrong = await roomRepo.joinRoom({
    inviteToken: passRoom.inviteToken,
    userId: inviteeId,
    password: 'wrong-password',
  });
  expect(pWrong.success, `${label}: wrong password`).toBe(false);

  const pOk = await roomRepo.joinRoom({
    inviteToken: passRoom.inviteToken,
    userId: inviteeId,
    password: 'my-secret-room-password',
  });
  expect(pOk.success, `${label}: correct password`).toBe(true);

  // 10 concurrent joins for 1 free seat -> exactly 1 success
  const raceRoom = await roomRepo.createRoom({
    gameId: KNOWN_GAMES.xo.id,
    hostUserId: hostId,
    visibility: 'PUBLIC',
    maxPlayers: 2,
  });
  const raceResults = await Promise.all(
    extraUserIds
      .slice(0, 10)
      .map((uid) => roomRepo.joinRoom({ roomId: raceRoom.room.id, userId: uid }))
  );
  const raceSuccesses = raceResults.filter((r) => r.success).length;
  expect(raceSuccesses, `${label}: 10 concurrent joins for 1 free seat`).toBe(1);
}

describe('T1 & T2 Adversarial Private Room Auth, DTOs, Rate Limit & Match Channel Join', () => {
  const playerRepo = new InMemoryPlayerRepository();
  const roomRepo = new InMemoryRoomRepository();
  const matchRepo = new InMemoryMatchRepository();
  const authSessionRepo = new InMemoryAuthSessionRepository();

  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let hostId: string;
  let inviteeId: string;
  let outsiderId: string;
  const extraIds: string[] = [];
  let hostToken: string;
  let outsiderToken: string;

  const jwtSecret =
    process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';

  beforeAll(async () => {
    const server = await buildServer({ playerRepo, roomRepo, matchRepo, authSessionRepo });
    app = server.app;

    const p1 = await playerRepo.bootstrapPlayer({ id: 91001, first_name: 'Host' });
    const p2 = await playerRepo.bootstrapPlayer({ id: 91002, first_name: 'Invitee' });
    const p3 = await playerRepo.bootstrapPlayer({ id: 91003, first_name: 'Outsider' });
    await playerRepo.acceptTerms(p1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(p2.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(p3.player.id, ACTIVE_TERMS_POLICY_VERSION);
    hostId = p1.player.id;
    inviteeId = p2.player.id;
    outsiderId = p3.player.id;

    for (let i = 0; i < 10; i++) {
      const b = await playerRepo.bootstrapPlayer({ id: 91100 + i, first_name: `Racer ${i}` });
      await playerRepo.acceptTerms(b.player.id, ACTIVE_TERMS_POLICY_VERSION);
      extraIds.push(b.player.id);
    }

    const sign = (id: string, name: string) =>
      jwt.sign({ sub: id, displayName: name, status: 'ACTIVE' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
    hostToken = sign(hostId, 'Host');
    outsiderToken = sign(outsiderId, 'Outsider');
  });

  afterAll(async () => {
    await app.close();
  });

  it('T1 Contract (InMemoryRoomRepository): blocks fake/other-room locators & allows exactly 1 of 10 concurrent joins', async () => {
    await runRoomContractSuite('InMemory', roomRepo, hostId, inviteeId, outsiderId, extraIds);
  });

  it('T1 Contract (PostgresRoomRepository): blocks fake/other-room locators & allows exactly 1 of 10 concurrent joins', async ({
    skip,
  }) => {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      skip();
      return;
    }
    const sql = postgres(dbUrl, { connect_timeout: 3, max: 5, onnotice: () => {} });
    try {
      await sql`SELECT 1`;
      await runMigrations(dbUrl);
      await ensureCanonicalGames(sql);
      const pgPlayerRepo = new PostgresPlayerRepository(sql);
      const pgRoomRepo = new PostgresRoomRepository(sql);
      const p1 = await pgPlayerRepo.bootstrapPlayer({ id: 991001, first_name: 'PG Host' });
      const p2 = await pgPlayerRepo.bootstrapPlayer({ id: 991002, first_name: 'PG Invitee' });
      const p3 = await pgPlayerRepo.bootstrapPlayer({ id: 991003, first_name: 'PG Outsider' });
      const pgExtras: string[] = [];
      for (let i = 0; i < 10; i++) {
        const b = await pgPlayerRepo.bootstrapPlayer({
          id: 991100 + i,
          first_name: `PG Racer ${i}`,
        });
        pgExtras.push(b.player.id);
      }
      await runRoomContractSuite(
        'Postgres',
        pgRoomRepo,
        p1.player.id,
        p2.player.id,
        p3.player.id,
        pgExtras
      );
    } finally {
      await sql.end({ timeout: 2 }).catch(() => {});
    }
  });

  it('T1 REST + Socket: blocks fake-code bypass, omits roomCodeHash/inviteTokenHash, and rate-limits after 10 attempts', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { gameSlug: 'xo', visibility: 'PRIVATE', maxPlayers: 2 },
    });
    expect(createRes.statusCode).toBe(201);
    const createdText = createRes.body;
    expect(createdText).not.toContain('roomCodeHash');
    expect(createdText).not.toContain('inviteTokenHash');
    const created = createRes.json() as {
      room: { id: string };
      roomCode: string;
      inviteToken: string;
    };

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${created.room.id}`,
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body).not.toContain('roomCodeHash');
    expect(getRes.body).not.toContain('inviteTokenHash');

    const invRes = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/invite/${created.inviteToken}`,
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    expect(invRes.statusCode).toBe(200);
    expect(invRes.body).not.toContain('roomCodeHash');
    expect(invRes.body).not.toContain('inviteTokenHash');

    // Fake-code bypass attempt MUST be rejected (403), and 11th attempt MUST be 429 RATE_LIMITED
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const attempt = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        headers: { authorization: `Bearer ${outsiderToken}` },
        payload: { roomId: created.room.id, roomCode: 'FAKE99' },
      });
      if (i < 10) {
        expect(attempt.statusCode).toBe(403);
      }
      lastStatus = attempt.statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  it('T2 Socket: blocks non-participant from joining active match channel via room:join and blocks game:state_updated', async () => {
    const httpServer = createServer();
    const { setupSocketIO } = await import('../socket/index.js');
    const coordinator = new MultiGameMatchCoordinator(matchRepo);
    setupSocketIO(httpServer, 'http://localhost:5173', {
      playerRepo,
      roomRepo,
      matchRepo,
      multiGameCoordinator: coordinator,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as { port: number }).port;

    const matchId = '90909090-0000-4000-8000-000000000001';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'xo',
      roomId: '90909090-0000-4000-8000-000000000002',
      gameId: KNOWN_GAMES.xo.id,
      players: [
        { id: hostId, seat: 0, displayName: 'Host' },
        { id: inviteeId, seat: 1, displayName: 'Invitee' },
      ],
    });

    const hostSocket: ClientSocket = Client(`http://127.0.0.1:${port}`, {
      auth: { token: hostToken },
      transports: ['websocket'],
    });
    const outsiderSocket: ClientSocket = Client(`http://127.0.0.1:${port}`, {
      auth: { token: outsiderToken },
      transports: ['websocket'],
    });

    try {
      await Promise.all([
        new Promise<void>((r) => hostSocket.on('connect', () => r())),
        new Promise<void>((r) => outsiderSocket.on('connect', () => r())),
      ]);

      const rejectedPromise = new Promise<{ code: string }>((resolve) => {
        outsiderSocket.once('game:action_rejected', resolve);
      });
      let outsiderReceivedState = false;
      outsiderSocket.on('game:state_updated', () => {
        outsiderReceivedState = true;
      });

      outsiderSocket.emit('room:join', { roomId: matchId });
      const rejected = await rejectedPromise;
      expect(rejected.code).toBe('UNAUTHORIZED_PARTICIPANT');

      hostSocket.emit('room:join', { roomId: matchId });
      await new Promise((r) => setTimeout(r, 50));
      hostSocket.emit('game:action', {
        matchId,
        actionId: 't2-move-1',
        expectedVersion: 0,
        action: { type: 'PLACE_MARK', cellIndex: 0 },
      });
      await new Promise((r) => setTimeout(r, 150));
      expect(outsiderReceivedState).toBe(false);
    } finally {
      hostSocket.disconnect();
      outsiderSocket.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
