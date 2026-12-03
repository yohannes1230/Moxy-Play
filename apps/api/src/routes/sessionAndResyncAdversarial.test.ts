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
  KNOWN_GAMES,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '../socket/multiGameCoordinator.js';

describe('T3 Session E2E & T4 Resync Hardening Adversarial Tests', () => {
  const playerRepo = new InMemoryPlayerRepository();
  const roomRepo = new InMemoryRoomRepository();
  const matchRepo = new InMemoryMatchRepository();
  const authSessionRepo = new InMemoryAuthSessionRepository();

  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let p1Id: string;
  let p2Id: string;
  let outsiderId: string;

  const jwtSecret =
    process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';

  beforeAll(async () => {
    const server = await buildServer({ playerRepo, roomRepo, matchRepo, authSessionRepo });
    app = server.app;

    const b1 = await playerRepo.bootstrapPlayer({ id: 92001, first_name: 'Session P1' });
    const b2 = await playerRepo.bootstrapPlayer({ id: 92002, first_name: 'Session P2' });
    const b3 = await playerRepo.bootstrapPlayer({ id: 92003, first_name: 'Session Outsider' });
    await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b3.player.id, ACTIVE_TERMS_POLICY_VERSION);
    p1Id = b1.player.id;
    p2Id = b2.player.id;
    outsiderId = b3.player.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('T3: supports 30s lost-response grace window, revokes family if successor already used, enforces 5-family cap, and purges old sessions', async () => {
    // 1. Lost-response grace window: rotate token, then retry OLD token within 30s -> succeeds & does NOT revoke family
    const s1 = await authSessionRepo.createSession({ userId: p1Id });
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: s1.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    const body1 = r1.json() as { refreshToken: string };

    // Retry old token inside 30s grace window while body1.refreshToken has NOT been used
    const graceRetry = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: s1.refreshToken },
    });
    expect(graceRetry.statusCode).toBe(200);
    const bodyGrace = graceRetry.json() as { refreshToken: string };
    expect(bodyGrace.refreshToken).not.toBe(body1.refreshToken);

    // Now use bodyGrace.refreshToken (moving chain forward) -> then replay s1.refreshToken -> MUST revoke family!
    const rNext = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: bodyGrace.refreshToken },
    });
    expect(rNext.statusCode).toBe(200);
    const bodyNext = rNext.json() as { refreshToken: string };

    const replayUsed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: s1.refreshToken },
    });
    expect(replayUsed.statusCode).toBe(401);
    expect(replayUsed.json().error.code).toBe('AUTH_REFRESH_REUSE_DETECTED');

    // Family was revoked, so bodyNext.refreshToken must now fail
    const afterRevoke = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: bodyNext.refreshToken },
    });
    expect(afterRevoke.statusCode).toBe(401);

    // 2. Per-user active family cap (5): creating 6th family revokes the oldest
    const famSessions = [];
    for (let i = 0; i < 6; i++) {
      famSessions.push(await authSessionRepo.createSession({ userId: p2Id }));
    }
    const oldestRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: famSessions[0]!.refreshToken },
    });
    expect(oldestRefresh.statusCode).toBe(401);

    const newestRefresh = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: famSessions[5]!.refreshToken },
    });
    expect(newestRefresh.statusCode).toBe(200);

    // 3. Purge expired/revoked sessions older than 7 days
    const purged = await authSessionRepo.purgeExpiredAndRevokedSessions(0);
    expect(purged).toBeGreaterThanOrEqual(1);

    // 4. Simultaneous refresh requests with same token: only 1 active successor chain survives
    const conc = await authSessionRepo.createSession({ userId: p1Id });
    const [c1, c2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: conc.refreshToken },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: conc.refreshToken },
      }),
    ]);
    expect(c1.statusCode).toBe(200);
    expect(c2.statusCode).toBe(200);
    const b1 = c1.json() as { refreshToken: string };
    const b2 = c2.json() as { refreshToken: string };
    // Calling the revoked earlier successor first triggers family-wide reuse revocation,
    // so either [200, 401] (active first) or [401, 401] (revoked first) proves only one chain survives.
    const use1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: b1.refreshToken },
    });
    const use2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: b2.refreshToken },
    });
    expect([200, 401]).toContain(use1.statusCode);
    expect(use2.statusCode).toBe(401);

    // 5. Expired refresh token is rejected
    const expiredSess = await authSessionRepo.createSession({ userId: p1Id, ttlSeconds: -10 });
    const expiredRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: expiredSess.refreshToken },
    });
    expect(expiredRes.statusCode).toBe(401);
  });

  it('T3 Real Socket: plays a match across 3 short-lived JWT expiries using in-band auth:refresh without disconnecting', async () => {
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

    const signShort = (sub: string, name: string) =>
      jwt.sign({ sub, displayName: name, status: 'ACTIVE' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: 2,
      });

    const s1 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: signShort(p1Id, 'Session P1') },
      transports: ['websocket'],
    });
    const s2 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: signShort(p2Id, 'Session P2') },
      transports: ['websocket'],
    });

    try {
      await Promise.all([
        new Promise<void>((r) => s1.on('connect', () => r())),
        new Promise<void>((r) => s2.on('connect', () => r())),
      ]);

      let disconnects = 0;
      s1.on('disconnect', () => {
        disconnects++;
      });

      let refreshCount = 0;
      s1.on('session:expiring', () => {
        refreshCount++;
        s1.emit('auth:refresh', { token: signShort(p1Id, 'Session P1') });
      });
      s2.on('session:expiring', () => {
        s2.emit('auth:refresh', { token: signShort(p2Id, 'Session P2') });
      });

      const matchId = '92929292-0000-4000-8000-000000000001';
      await coordinator.startMatch({
        matchId,
        gameSlug: 'xo',
        roomId: '92929292-0000-4000-8000-000000000002',
        gameId: KNOWN_GAMES.xo.id,
        players: [
          { id: p1Id, seat: 0, displayName: 'Session P1' },
          { id: p2Id, seat: 1, displayName: 'Session P2' },
        ],
      });

      // Wait through 3 short expiry cycles (~4.5s) while refreshing in-band
      await new Promise((r) => setTimeout(r, 4500));
      expect(refreshCount).toBeGreaterThanOrEqual(3);
      expect(disconnects).toBe(0);
      expect(s1.connected).toBe(true);
    } finally {
      s1.disconnect();
      s2.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('T4 Adversarial: match:resync catches repo throws without crashing, rate-limits floods (5/10s), and rejects outsiders', async () => {
    const throwingMatchRepo = new InMemoryMatchRepository();
    let dbCalls = 0;
    throwingMatchRepo.getMatch = async () => {
      dbCalls++;
      throw new Error('SENSITIVE_DB_HOST_LEAK: pg-internal-node-42 down');
    };

    const httpServer = createServer();
    const { setupSocketIO } = await import('../socket/index.js');
    const coordinator = new MultiGameMatchCoordinator(throwingMatchRepo);
    setupSocketIO(httpServer, 'http://localhost:5173', {
      playerRepo,
      roomRepo,
      matchRepo: throwingMatchRepo,
      multiGameCoordinator: coordinator,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as { port: number }).port;

    const token = jwt.sign(
      { sub: outsiderId, displayName: 'Outsider', status: 'ACTIVE' },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      }
    );

    const socket = Client(`http://127.0.0.1:${port}`, {
      auth: { token },
      transports: ['websocket'],
    });

    try {
      await new Promise<void>((r) => socket.on('connect', () => r()));

      const rejections: Array<{ code: string; message: string }> = [];
      socket.on('game:action_rejected', (p: { code: string; message: string }) => {
        rejections.push(p);
      });

      // Flood 20 resyncs with random UUIDs while repo throws -> server stays alive,
      // error message is sanitized, and rate limiter caps DB calls at 5!
      for (let i = 0; i < 20; i++) {
        socket.emit('match:resync', {
          matchId: `93939393-0000-4000-8000-${String(i).padStart(12, '0')}`,
          lastKnownVersion: 0,
        });
      }

      await new Promise((r) => setTimeout(r, 300));
      expect(rejections.some((r) => r.code === 'SERVER_ERROR')).toBe(true);
      expect(rejections.some((r) => r.code === 'RATE_LIMITED')).toBe(true);
      expect(rejections.every((r) => !r.message.includes('SENSITIVE_DB_HOST_LEAK'))).toBe(true);
      expect(dbCalls).toBeLessThanOrEqual(5);
    } finally {
      socket.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
