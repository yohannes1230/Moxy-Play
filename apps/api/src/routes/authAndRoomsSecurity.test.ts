import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as Client } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { buildServer } from '../server.js';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  InMemoryMatchRepository,
  InMemoryAuthSessionRepository,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '../socket/multiGameCoordinator.js';

describe('P0-2 Session Refresh & P0-3 Private-Room Authorization Security Tests', () => {
  const playerRepo = new InMemoryPlayerRepository();
  const roomRepo = new InMemoryRoomRepository();
  const matchRepo = new InMemoryMatchRepository();
  const authSessionRepo = new InMemoryAuthSessionRepository();

  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let hostUserId: string;
  let invitedUserId: string;
  let outsiderUserId: string;
  let hostToken: string;
  let invitedToken: string;
  let outsiderToken: string;

  const jwtSecret =
    process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';

  beforeAll(async () => {
    const server = await buildServer({
      playerRepo,
      roomRepo,
      matchRepo,
      authSessionRepo,
    });
    app = server.app;

    const p1 = await playerRepo.bootstrapPlayer({ id: 81001, first_name: 'Host User' });
    const p2 = await playerRepo.bootstrapPlayer({ id: 81002, first_name: 'Invited User' });
    const p3 = await playerRepo.bootstrapPlayer({ id: 81003, first_name: 'Outsider User' });

    await playerRepo.acceptTerms(p1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(p2.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(p3.player.id, ACTIVE_TERMS_POLICY_VERSION);

    hostUserId = p1.player.id;
    invitedUserId = p2.player.id;
    outsiderUserId = p3.player.id;

    const sign = (id: string, name: string) =>
      jwt.sign({ sub: id, displayName: name, status: 'ACTIVE' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });

    hostToken = sign(hostUserId, 'Host User');
    invitedToken = sign(invitedUserId, 'Invited User');
    outsiderToken = sign(outsiderUserId, 'Outsider User');
  });

  afterAll(async () => {
    await app.close();
  });

  it('P0-2: rotates single-use refresh tokens, detects replay and revokes token family, and supports logout revocation', async () => {
    const initial = await authSessionRepo.createSession({ userId: hostUserId });
    const firstRefresh = initial.refreshToken;

    // 1. Valid refresh rotates token and returns new JWT + new refreshToken
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: firstRefresh },
    });
    expect(res1.statusCode).toBe(200);
    const body1 = res1.json() as { token: string; refreshToken: string };
    expect(body1.token).toBeTruthy();
    expect(body1.refreshToken).toBeTruthy();
    expect(body1.refreshToken).not.toBe(firstRefresh);

    // 2. Advance the chain once so firstRefresh's successor is used (outside lost-response grace window)
    const res2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: body1.refreshToken },
    });
    expect(res2.statusCode).toBe(200);
    const body2 = res2.json() as { token: string; refreshToken: string };

    // 3. Replaying the already-used firstRefresh MUST fail with AUTH_REFRESH_REUSE_DETECTED
    //    AND revoke the entire token family (invalidating body2.refreshToken too!)
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: firstRefresh },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(replayRes.json().error.code).toBe('AUTH_REFRESH_REUSE_DETECTED');

    const compromisedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: body2.refreshToken },
    });
    expect(compromisedRes.statusCode).toBe(401);
    expect(compromisedRes.json().error.code).toBe('AUTH_SESSION_REVOKED');

    // 3. Logout revokes a fresh session cleanly
    const session2 = await authSessionRepo.createSession({ userId: hostUserId });
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: { refreshToken: session2.refreshToken },
    });
    expect(logoutRes.statusCode).toBe(200);
    expect(logoutRes.json().revoked).toBe(true);

    const postLogoutRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: session2.refreshToken },
    });
    expect(postLogoutRefresh.statusCode).toBe(401);
  });

  it('P0-3: enforces private-room visibility, password validation, invite-only joins, and omits passwordHash', async () => {
    // 1. Create a password-protected PRIVATE room
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        gameSlug: 'xo',
        visibility: 'PRIVATE',
        maxPlayers: 2,
        password: 'secret-pass-42',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as {
      room: { id: string; visibility: string; hasPassword?: boolean; passwordHash?: unknown };
      roomCode: string;
      inviteToken: string;
    };
    expect(created.room.visibility).toBe('PRIVATE');
    expect(created.room.hasPassword).toBe(true);
    expect(created.room.passwordHash).toBeUndefined();
    expect(JSON.stringify(created.room)).not.toContain('secret-pass-42');

    // 2. Host can view GET /rooms/:id
    const hostView = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${created.room.id}`,
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(hostView.statusCode).toBe(200);
    expect(hostView.json().room.passwordHash).toBeUndefined();

    // 3. Unauthorized outsider CANNOT view GET /rooms/:id
    const outsiderView = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${created.room.id}`,
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    expect(outsiderView.statusCode).toBe(403);
    expect(outsiderView.json().error.code).toBe('FORBIDDEN_PRIVATE_ROOM');

    // 4. Outsider guessing raw roomId CANNOT join PRIVATE room
    const guessJoin = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms/join',
      headers: { authorization: `Bearer ${outsiderToken}` },
      payload: { roomId: created.room.id, password: 'secret-pass-42' },
    });
    expect(guessJoin.statusCode).toBe(403);
    expect(guessJoin.json().error.code).toBe('PRIVATE_ROOM_REQUIRES_INVITE');

    // 5. Invited player with inviteToken but WRONG password is rejected
    const wrongPassJoin = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms/join',
      headers: { authorization: `Bearer ${invitedToken}` },
      payload: { inviteToken: created.inviteToken, password: 'wrong-password' },
    });
    expect(wrongPassJoin.statusCode).toBe(403);
    expect(wrongPassJoin.json().error.code).toBe('INVALID_ROOM_PASSWORD');

    // 6. Invited player with inviteToken + CORRECT password joins successfully
    const validJoin = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms/join',
      headers: { authorization: `Bearer ${invitedToken}` },
      payload: { inviteToken: created.inviteToken, password: 'secret-pass-42' },
    });
    expect(validJoin.statusCode).toBe(200);
    expect(validJoin.json().success).toBe(true);
    expect(validJoin.json().room.passwordHash).toBeUndefined();

    // 7. Invited member can now view GET /rooms/:id
    const memberView = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${created.room.id}`,
      headers: { authorization: `Bearer ${invitedToken}` },
    });
    expect(memberView.statusCode).toBe(200);
  });

  it('P0-2 + P0-4: refreshed session token reconnects over Socket.IO and recovers active match state', async () => {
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
    const addr = httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const matchId = '60606060-0000-4000-8000-000000000001';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'xo',
      roomId: '60606060-0000-4000-8000-000000000002',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [
        { id: hostUserId, seat: 0, displayName: 'Host User' },
        { id: invitedUserId, seat: 1, displayName: 'Invited User' },
      ],
    });

    // Issue refreshed session token via /api/v1/auth/refresh
    const sess = await authSessionRepo.createSession({ userId: hostUserId });
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: sess.refreshToken },
    });
    const refreshedToken = refreshRes.json().token as string;

    const socket = Client(`http://127.0.0.1:${port}`, {
      auth: { token: refreshedToken },
      transports: ['websocket'],
    });

    try {
      await new Promise<void>((resolve) => socket.on('connect', resolve));
      const resyncPromise = new Promise<{ matchId: string; stateVersion: number }>((resolve) => {
        socket.once('match:resync_state', resolve);
      });
      socket.emit('match:resync', { matchId, lastKnownVersion: 0 });
      const resync = await resyncPromise;
      expect(resync.matchId).toBe(matchId);
      expect(resync.stateVersion).toBe(0);
    } finally {
      socket.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('Phase 3: enforces Telegram-compatible security headers and blocks X-Forwarded-For rate-limit spoofing when TRUST_PROXY=false', async () => {
    const headerRes = await app.inject({ method: 'GET', url: '/api/v1/games' });
    expect(headerRes.statusCode).toBe(200);
    expect(headerRes.headers['x-content-type-options']).toBe('nosniff');
    expect(headerRes.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headerRes.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(String(headerRes.headers['content-security-policy'])).toContain(
      'https://web.telegram.org'
    );

    // Send 21 requests with rotating spoofed X-Forwarded-For headers from the same socket IP;
    // because TRUST_PROXY=false, request.ip remains 127.0.0.1 and the 21st request MUST be 429.
    let lastStatus = 200;
    for (let i = 0; i < 21; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        headers: { 'x-forwarded-for': `203.0.113.${i + 1}` },
        payload: { refreshToken: 'invalid-token-value' },
      });
      lastStatus = r.statusCode;
      if (lastStatus === 429) {
        expect(Number(r.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        break;
      }
    }
    expect(lastStatus).toBe(429);
  });
});
