import crypto, { createHash, randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  PostgresAuthSessionRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  runMigrations,
  ensureCanonicalGames,
  KNOWN_GAMES,
  postgres,
  requireIntegration,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '@moxy-play/game-engine';
import { buildServer } from '../server.js';
import {
  BullMQMatchTimerScheduler,
  type MatchTimerJobPayload,
} from '../services/timerScheduler.js';
import { RedisMatchmakingService } from '../services/redisMatchmaking.js';
import { RedisPresenceService } from '../services/redisPresence.js';

function buildSignedInitData(
  botToken: string,
  user: { id: number; first_name: string; username: string }
): string {
  const authDate = Math.floor(Date.now() / 1000);
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(user),
  });
  const pairs: string[] = [];
  params.forEach((v, k) => pairs.push(`${k}=${v}`));
  pairs.sort();
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(pairs.join('\n')).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

describe(
  'Controlled Staging E2E: Real Multiplayer Gameplay, Auth/Onboarding & Controlled Restarts',
  { timeout: 120000 },
  () => {
    const dbUrl =
      process.env.STAGING_DATABASE_URL ||
      process.env.DATABASE_URL ||
      'postgresql://moxy_staging:moxy_staging_local_only_pw@127.0.0.1:5434/moxy_play_staging';
    const redisUrl =
      process.env.STAGING_REDIS_URL ||
      process.env.REDIS_URL ||
      'redis://:moxy_staging_redis_local_only_pw@127.0.0.1:6380';
    const queueName = 'match-timers-staging-e2e';
    const botToken = process.env.TELEGRAM_BOT_TOKEN || '123456789:ABCdefGHIjklMNOpqrsTUVwxyz';

    let sql: ReturnType<typeof postgres> | null = null;
    let redis: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let authSessionRepo: PostgresAuthSessionRepository;
    let queue: Queue<MatchTimerJobPayload>;

    let token1 = '';
    let token2 = '';
    let userId1 = '';
    let userId2 = '';

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, { connect_timeout: 5, max: 15, onnotice: () => {} });
        await sql`SELECT 1`;

        redis = new Redis(redisUrl, {
          connectTimeout: 3000,
          maxRetriesPerRequest: null,
          retryStrategy: () => null,
        });
        await redis.ping();

        await runMigrations(dbUrl);
        await ensureCanonicalGames(sql);

        matchRepo = new PostgresMatchRepository(sql);
        roomRepo = new PostgresRoomRepository(sql);
        playerRepo = new PostgresPlayerRepository(sql);
        authSessionRepo = new PostgresAuthSessionRepository(sql);

        await sql`DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))`;
        await sql`DELETE FROM user_consents WHERE user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))`;
        await sql`DELETE FROM game_events WHERE actor_user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))`;
        await sql`DELETE FROM match_snapshots WHERE match_id IN (SELECT id FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))))`;
        await sql`DELETE FROM matches WHERE room_id IN (SELECT id FROM rooms WHERE host_user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002)))`;
        await sql`DELETE FROM room_players WHERE user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))`;
        await sql`DELETE FROM rooms WHERE host_user_id IN (SELECT id FROM users WHERE telegram_user_id IN (99990001, 99990002))`;
        await sql`DELETE FROM users WHERE telegram_user_id IN (99990001, 99990002)`;

        const mmKeys = await redis.keys('mm:*');
        if (mmKeys.length > 0) await redis.del(...mmKeys);

        const parsed = new URL(redisUrl);
        queue = new Queue<MatchTimerJobPayload>(queueName, {
          connection: {
            host: parsed.hostname,
            port: parseInt(parsed.port || '6379', 10),
            password: parsed.password || undefined,
          },
        });
        await queue.obliterate({ force: true }).catch(() => {});
        isInfraAvailable = true;
      } catch {
        isInfraAvailable = false;
      }
    });

    afterAll(async () => {
      await queue?.obliterate({ force: true }).catch(() => {});
      await queue?.close().catch(() => {});
      await redis?.quit().catch(() => {});
      await sql?.end().catch(() => {});
    });

    async function startStagingApi() {
      const mm = new RedisMatchmakingService(redisUrl, { recoveryIntervalMs: 5000 });
      const presence = new RedisPresenceService(redisUrl);
      const scheduler = new BullMQMatchTimerScheduler(queue);
      const { app } = await buildServer({
        playerRepo,
        roomRepo,
        matchRepo,
        authSessionRepo,
        matchmakingService: mm,
        presenceService: presence,
        timerScheduler: scheduler,
      });
      await app.listen({ port: 0, host: '127.0.0.1' });
      const port = (app.server.address() as { port: number }).port;
      return {
        app,
        url: `http://127.0.0.1:${port}`,
        close: async () => {
          await new Promise((r) => setTimeout(r, 100));
          await app.close();
          await mm.close().catch(() => {});
          await presence.close?.().catch(() => {});
        },
      };
    }

    function connectSocket(url: string, token: string): Promise<ClientSocket> {
      return new Promise((resolve, reject) => {
        const s = Client(url, { auth: { token }, transports: ['websocket'] });
        s.on('connect', () => resolve(s));
        s.on('connect_error', (e) => reject(e));
      });
    }

    function emitAction(
      sock: ClientSocket,
      matchId: string,
      expectedVersion: number,
      action: Record<string, unknown>
    ): Promise<{ accepted: boolean; newVersion?: number; code?: string }> {
      const actionId = randomUUID();
      return new Promise((resolve) => {
        const onAcc = (d: { actionId: string; newVersion: number }) => {
          if (d.actionId === actionId) {
            sock.off('game:action_accepted', onAcc);
            sock.off('game:action_rejected', onRej);
            resolve({ accepted: true, newVersion: d.newVersion });
          }
        };
        const onRej = (d: { actionId: string; code: string }) => {
          if (d.actionId === actionId) {
            sock.off('game:action_accepted', onAcc);
            sock.off('game:action_rejected', onRej);
            resolve({ accepted: false, code: d.code });
          }
        };
        sock.on('game:action_accepted', onAcc);
        sock.on('game:action_rejected', onRej);
        sock.emit('game:action', { matchId, actionId, expectedVersion, action });
      });
    }

    it('1. Auth, Onboarding, Health & XO full matchmaking->ready->play->disconnect->resync->win E2E', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      let s1: ClientSocket | null = null;
      let s2: ClientSocket | null = null;
      try {
        // Health checks
        const live = await api.app.inject({ method: 'GET', url: '/api/v1/health/live' });
        const ready = await api.app.inject({ method: 'GET', url: '/api/v1/health/ready' });
        expect(live.statusCode).toBe(200);
        expect(ready.statusCode).toBe(200);

        // Telegram initData authentication for 2 players
        const auth1 = await api.app.inject({
          method: 'POST',
          url: '/api/v1/auth/telegram',
          payload: {
            initData: buildSignedInitData(botToken, {
              id: 99990001,
              first_name: 'StagingP1',
              username: 'staging_p1',
            }),
          },
        });
        const auth2 = await api.app.inject({
          method: 'POST',
          url: '/api/v1/auth/telegram',
          payload: {
            initData: buildSignedInitData(botToken, {
              id: 99990002,
              first_name: 'StagingP2',
              username: 'staging_p2',
            }),
          },
        });
        expect(auth1.statusCode).toBe(200);
        expect(auth2.statusCode).toBe(200);
        const b1 = auth1.json() as { token: string; user: { id: string } };
        const b2 = auth2.json() as { token: string; user: { id: string } };
        token1 = b1.token;
        token2 = b2.token;
        userId1 = b1.user.id;
        userId2 = b2.user.id;

        // Terms acceptance (onboarding)
        const t1 = await api.app.inject({
          method: 'POST',
          url: '/api/v1/players/me/accept-terms',
          headers: { authorization: `Bearer ${token1}` },
          payload: {
            policyVersion: ACTIVE_TERMS_POLICY_VERSION,
            acceptedTerms: true,
            acceptedPrivacy: true,
          },
        });
        const t2 = await api.app.inject({
          method: 'POST',
          url: '/api/v1/players/me/accept-terms',
          headers: { authorization: `Bearer ${token2}` },
          payload: {
            policyVersion: ACTIVE_TERMS_POLICY_VERSION,
            acceptedTerms: true,
            acceptedPrivacy: true,
          },
        });
        expect(t1.statusCode).toBe(200);
        expect(t2.statusCode).toBe(200);

        // Connect 2 Socket.IO clients -> Matchmaking -> Ready Check -> Match Ready
        s1 = await connectSocket(api.url, token1);
        s2 = await connectSocket(api.url, token2);

        const matchFound1 = new Promise<{ matchId: string }>((r) =>
          s1!.once('matchmaking:match_found', r)
        );
        const matchFound2 = new Promise<{ matchId: string }>((r) =>
          s2!.once('matchmaking:match_found', r)
        );
        s1.emit('matchmaking:queue_join', { gameSlug: 'xo' });
        s2.emit('matchmaking:queue_join', { gameSlug: 'xo' });
        const [mf1, mf2] = await Promise.all([matchFound1, matchFound2]);
        expect(mf1.matchId).toBe(mf2.matchId);

        const ready1 = new Promise<{ matchId: string }>((r) =>
          s1!.once('matchmaking:match_ready', r)
        );
        const ready2 = new Promise<{ matchId: string }>((r) =>
          s2!.once('matchmaking:match_ready', r)
        );
        s1.emit('matchmaking:ready_confirm', { matchId: mf1.matchId });
        s2.emit('matchmaking:ready_confirm', { matchId: mf1.matchId });
        await Promise.all([ready1, ready2]);

        const matchId = mf1.matchId;

        // Play XO: P1(0) -> P2 invalid out-of-turn/occupied -> P2(3) -> P1(1) -> disconnect/resync -> P2(4) -> P1(2) wins!
        expect(
          (await emitAction(s1, matchId, 0, { type: 'PLACE_MARK', cellIndex: 0 })).accepted
        ).toBe(true);
        // Stale version rejected
        expect(
          (await emitAction(s2, matchId, 0, { type: 'PLACE_MARK', cellIndex: 3 })).accepted
        ).toBe(false);
        // Occupied cell rejected
        expect(
          (await emitAction(s2, matchId, 1, { type: 'PLACE_MARK', cellIndex: 0 })).accepted
        ).toBe(false);
        expect(
          (await emitAction(s2, matchId, 1, { type: 'PLACE_MARK', cellIndex: 3 })).accepted
        ).toBe(true);

        // Disconnect & reconnect s1 -> match:resync
        s1.disconnect();
        s1 = await connectSocket(api.url, token1);
        const resynced = await new Promise<{ stateVersion: number }>((r) => {
          s1!.once('match:resync_state', r);
          s1!.emit('match:resync', { matchId, lastKnownVersion: 0 });
        });
        expect(resynced.stateVersion).toBe(2);

        expect(
          (await emitAction(s1, matchId, 2, { type: 'PLACE_MARK', cellIndex: 1 })).accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, matchId, 3, { type: 'PLACE_MARK', cellIndex: 4 })).accepted
        ).toBe(true);

        const completed = new Promise<{ matchId: string }>((r) => s2!.once('game:completed', r));
        expect(
          (await emitAction(s1, matchId, 4, { type: 'PLACE_MARK', cellIndex: 2 })).accepted
        ).toBe(true);
        await completed;

        const dbMatch = await matchRepo.getMatch(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(5);
      } finally {
        s1?.disconnect();
        s2?.disconnect();
        await api.close();
      }
    });

    it('2. Real Multiplayer Validation: Ludo, Chess, Connect Four, and RPS via live matchmaking & Socket.IO', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      const s1 = await connectSocket(api.url, token1);
      const s2 = await connectSocket(api.url, token2);

      const startMatchedGame = async (gameSlug: string) => {
        const mmKeys = await redis!.keys('mm:*');
        if (mmKeys.length > 0) await redis!.del(...mmKeys);

        const mf1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_found', r));
        const mf2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_found', r));
        s1.emit('matchmaking:queue_join', { gameSlug });
        s2.emit('matchmaking:queue_join', { gameSlug });
        const [m1] = await Promise.all([mf1, mf2]);

        const mr1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_ready', r));
        const mr2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_ready', r));
        s1.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
        s2.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
        await Promise.all([mr1, mr2]);
        return { matchId: m1.matchId };
      };

      try {
        // A. Ludo (standard-et-v1): dice roll + resign completion (if roll != 6, turn passes to s2)
        const ludo = await startMatchedGame('ludo');
        const roll = await emitAction(s1, ludo.matchId, 0, { type: 'ROLL_DICE' });
        expect(roll.accepted).toBe(true);
        let resign = await emitAction(s1, ludo.matchId, roll.newVersion!, { type: 'RESIGN' });
        if (!resign.accepted) {
          resign = await emitAction(s2, ludo.matchId, roll.newVersion!, { type: 'RESIGN' });
        }
        expect(resign.accepted).toBe(true);
        expect((await matchRepo.getMatch(ludo.matchId))?.status).toBe('COMPLETED');

        // B. Connect Four: valid drop + invalid column + resign completion
        const c4 = await startMatchedGame('connect-four');
        expect(
          (await emitAction(s1, c4.matchId, 0, { type: 'DROP_DISC', column: 3 })).accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, c4.matchId, 1, { type: 'DROP_DISC', column: 9 })).accepted
        ).toBe(false);
        expect((await emitAction(s2, c4.matchId, 1, { type: 'RESIGN' })).accepted).toBe(true);
        expect((await matchRepo.getMatch(c4.matchId))?.status).toBe('COMPLETED');

        // C. RPS: simultaneous commit (masked) -> reveal -> completion
        const rps = await startMatchedGame('rps');
        const h1 = createHash('sha256').update('ROCK:s8n1').digest('hex');
        const h2 = createHash('sha256').update('SCISSORS:s8n2').digest('hex');
        expect(
          (await emitAction(s1, rps.matchId, 0, { type: 'COMMIT_CHOICE', commitmentHash: h1 }))
            .accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, rps.matchId, 1, { type: 'COMMIT_CHOICE', commitmentHash: h2 }))
            .accepted
        ).toBe(true);
        expect(
          (
            await emitAction(s1, rps.matchId, 2, {
              type: 'REVEAL_CHOICE',
              choice: 'ROCK',
              nonce: 's8n1',
            })
          ).accepted
        ).toBe(true);
        expect(
          (
            await emitAction(s2, rps.matchId, 3, {
              type: 'REVEAL_CHOICE',
              choice: 'SCISSORS',
              nonce: 's8n2',
            })
          ).accepted
        ).toBe(true);
        expect((await emitAction(s1, rps.matchId, 4, { type: 'RESIGN' })).accepted).toBe(true);
        expect((await matchRepo.getMatch(rps.matchId))?.status).toBe('COMPLETED');

        // D. Chess: legal move -> invalid move rejected -> resign
        const chess = await startMatchedGame('chess');
        expect(
          (await emitAction(s1, chess.matchId, 0, { type: 'MOVE', from: 'e2', to: 'e4' })).accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, chess.matchId, 1, { type: 'MOVE', from: 'e7', to: 'e9' })).accepted
        ).toBe(false);
        expect((await emitAction(s2, chess.matchId, 1, { type: 'RESIGN' })).accepted).toBe(true);
        expect((await matchRepo.getMatch(chess.matchId))?.status).toBe('COMPLETED');
      } finally {
        s1.disconnect();
        s2.disconnect();
        await api.close();
      }
    });

    it('3. Operational Validation: controlled API restart preserves active match resync & controlled Worker restart executes pending timeout', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const mmKeys = await redis!.keys('mm:*');
      if (mmKeys.length > 0) await redis!.del(...mmKeys);

      // A. Controlled API restart mid-match
      const api1 = await startStagingApi();
      const s1 = await connectSocket(api1.url, token1);
      const s2 = await connectSocket(api1.url, token2);

      const mf1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_found', r));
      const mf2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_found', r));
      s1.emit('matchmaking:queue_join', { gameSlug: 'xo' });
      s2.emit('matchmaking:queue_join', { gameSlug: 'xo' });
      const [m1] = await Promise.all([mf1, mf2]);

      const mr1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_ready', r));
      const mr2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_ready', r));
      s1.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
      s2.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
      await Promise.all([mr1, mr2]);

      const matchId = m1.matchId;
      expect(
        (await emitAction(s1, matchId, 0, { type: 'PLACE_MARK', cellIndex: 4 })).accepted
      ).toBe(true);
      s1.disconnect();
      s2.disconnect();
      await api1.close(); // Controlled shutdown of API 1

      // Start API 2 and resync match from PostgreSQL 16
      const api2 = await startStagingApi();
      const s1After = await connectSocket(api2.url, token1);
      try {
        const resynced = await new Promise<{ stateVersion: number }>((r) => {
          s1After.once('match:resync_state', r);
          s1After.emit('match:resync', { matchId, lastKnownVersion: 0 });
        });
        expect(resynced.stateVersion).toBe(1);
      } finally {
        s1After.disconnect();
        await api2.close();
      }

      // B. Controlled Worker restart while a BullMQ deadline job is pending
      const createdRoom = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: userId1,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });
      await roomRepo.joinRoom({ roomId: createdRoom.room.id, userId: userId2 });
      const parsed = new URL(redisUrl);
      const conn = {
        host: parsed.hostname,
        port: parseInt(parsed.port || '6379', 10),
        password: parsed.password || undefined,
      };
      const wQueueName = 'match-timers-staging-worker-restart';
      const wQueue = new Queue<MatchTimerJobPayload>(wQueueName, { connection: conn });
      await wQueue.obliterate({ force: true }).catch(() => {});
      const wSched = new BullMQMatchTimerScheduler(wQueue);
      const wCoordInit = new MultiGameMatchCoordinator(matchRepo);
      const tMatchId = randomUUID();
      await wCoordInit.startMatch({
        matchId: tMatchId,
        gameSlug: 'xo',
        roomId: createdRoom.room.id,
        gameId: KNOWN_GAMES.xo.id,
        players: [
          { id: userId1, displayName: 'StagingP1', seat: 0 },
          { id: userId2, displayName: 'StagingP2', seat: 1 },
        ],
      });
      await wSched.scheduleTimer({
        matchId: tMatchId,
        deadlineId: 'deadline-0',
        turnVersion: 0,
        deadlineAtMs: Date.now() + 800,
        policy: 'FORFEIT',
      });

      // Start Worker 1, then close it before the 800ms job fires
      const w1 = new Worker<MatchTimerJobPayload>(wQueueName, async () => {}, { connection: conn });
      await w1.close();

      // Start Worker 2 and verify it completes the pending timeout job against PG16
      let completedByWorker2 = false;
      const w2Coord = new MultiGameMatchCoordinator(matchRepo, wSched);
      const w2 = new Worker<MatchTimerJobPayload>(
        wQueueName,
        async (job) => {
          const res = await w2Coord.applyTimeout({
            matchId: job.data.matchId,
            deadlineId: job.data.deadlineId,
            turnVersion: job.data.turnVersion,
            expectedPolicy: 'FORFEIT',
          });
          if (res.success) completedByWorker2 = true;
        },
        { connection: conn }
      );

      try {
        const waitEnd = Date.now() + 5000;
        while (Date.now() < waitEnd && !completedByWorker2) {
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(completedByWorker2).toBe(true);
        expect((await matchRepo.getMatch(tMatchId))?.status).toBe('COMPLETED');
      } finally {
        await w2.close().catch(() => {});
        await wQueue.obliterate({ force: true }).catch(() => {});
        await wQueue.close().catch(() => {});
      }
    });
  }
);
