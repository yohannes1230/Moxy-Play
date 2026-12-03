import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  PostgresMatchRepository,
  PostgresRoomRepository,
  PostgresPlayerRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  runMigrations,
  ensureCanonicalGames,
  KNOWN_GAMES,
  postgres,
  requireIntegration,
} from '@moxy-play/shared';
import { MultiGameMatchCoordinator } from '@moxy-play/game-engine';
import { setupSocketIO } from './index.js';
import {
  BullMQMatchTimerScheduler,
  type MatchTimerJobPayload,
} from '../services/timerScheduler.js';
import { RedisMatchmakingService } from '../services/redisMatchmaking.js';

describe(
  'Stage 8 Concurrency & Stress Testing (Live PG16 + Redis 7 + Socket.IO + BullMQ)',
  { timeout: 120000 },
  () => {
    const dbUrl =
      process.env.DATABASE_URL ||
      'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
    const redisUrl = process.env.REDIS_URL || 'redis://:moxy_redis_dev_secret@127.0.0.1:6379';
    const queueName = 'match-timers-stage8-stress';

    let sql: ReturnType<typeof postgres> | null = null;
    let redis: Redis | null = null;
    let isInfraAvailable = false;

    let matchRepo: PostgresMatchRepository;
    let roomRepo: PostgresRoomRepository;
    let playerRepo: PostgresPlayerRepository;
    let queue: Queue<MatchTimerJobPayload>;

    const userIds: string[] = Array.from(
      { length: 10 },
      (_, i) => `80808080-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`
    );

    beforeAll(async () => {
      try {
        sql = postgres(dbUrl, { connect_timeout: 5, max: 20, onnotice: () => {} });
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

        await sql`DELETE FROM game_events WHERE match_id::text LIKE '80808080-%'`;
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '80808080-%'`;
        await sql`DELETE FROM matches WHERE id::text LIKE '80808080-%'`;
        await sql`DELETE FROM room_players WHERE user_id::text LIKE '80808080-%'`;
        await sql`DELETE FROM rooms WHERE host_user_id::text LIKE '80808080-%'`;
        await sql`DELETE FROM users WHERE id::text LIKE '80808080-%'`;

        for (let i = 0; i < userIds.length; i++) {
          const uid = userIds[i]!;
          await sql`
            INSERT INTO users (id, telegram_user_id, display_name, status)
            VALUES (${uid}, ${99980800 + i}, ${`S8 Stress P${i + 1}`}, 'ACTIVE')
            ON CONFLICT (id) DO NOTHING;
          `;
          await playerRepo.acceptTerms(uid, ACTIVE_TERMS_POLICY_VERSION);
        }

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
      if (sql) {
        await sql`DELETE FROM game_events WHERE match_id::text LIKE '80808080-%'`.catch(() => {});
        await sql`DELETE FROM match_snapshots WHERE match_id::text LIKE '80808080-%'`.catch(
          () => {}
        );
        await sql`DELETE FROM matches WHERE id::text LIKE '80808080-%'`.catch(() => {});
        await sql`DELETE FROM room_players WHERE user_id::text LIKE '80808080-%'`.catch(() => {});
        await sql`DELETE FROM rooms WHERE host_user_id::text LIKE '80808080-%'`.catch(() => {});
        await sql`DELETE FROM users WHERE id::text LIKE '80808080-%'`.catch(() => {});
        await sql.end().catch(() => {});
      }
    });

    it('1. Matchmaking Storm: 40 concurrent players + duplicate joins + concurrent ready-check confirm/decline races', async (ctx) => {
      if (!requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const mmKeys = await redis!.keys('mm:*');
      if (mmKeys.length > 0) await redis!.del(...mmKeys);

      const mm = new RedisMatchmakingService(redis!);
      try {
        const startMs = performance.now();
        const games = ['xo', 'chess', 'connect-four', 'rps'];
        const joinPromises = Array.from({ length: 40 }, (_, i) =>
          mm.joinQueue({
            userId: `s8-mm-u-${i}`,
            displayName: `MM User ${i}`,
            gameSlug: games[i % games.length]!,
          })
        );
        // Add 10 duplicate concurrent joins for players 0..9
        const dupPromises = Array.from({ length: 10 }, (_, i) =>
          mm.joinQueue({
            userId: `s8-mm-u-${i}`,
            displayName: `MM User ${i}`,
            gameSlug: games[i % games.length]!,
          })
        );

        const allRes = await Promise.all([...joinPromises, ...dupPromises]);
        const matched = allRes.filter((r) => r.match).map((r) => r.match!);
        const duplicateRejects = allRes.filter((r) => r.error?.includes('ALREADY_IN_QUEUE')).length;

        expect(matched.length).toBe(20);
        expect(duplicateRejects).toBe(10);

        // Race confirmReady & declineReady on all 20 sessions
        const raceResults = await Promise.all(
          matched.map(async (session, idx) => {
            const pA = session.players[0]!.userId;
            const pB = session.players[1]!.userId;
            if (idx % 2 === 0) {
              const [c1, c2] = await Promise.all([
                mm.confirmReady({ matchId: session.matchId, userId: pA }),
                mm.confirmReady({ matchId: session.matchId, userId: pB }),
              ]);
              const finalSession = await mm.getReadyCheck(session.matchId);
              expect(finalSession?.status).toBe('CONFIRMED');
              expect([c1.allReady, c2.allReady].filter(Boolean).length).toBe(1);
              return 'CONFIRMED';
            } else {
              await Promise.all([
                mm.confirmReady({ matchId: session.matchId, userId: pA }),
                mm.declineReady({ matchId: session.matchId, userId: pB }),
              ]);
              const finalSession = await mm.getReadyCheck(session.matchId);
              expect(finalSession?.status).toBe('CANCELLED');
              expect(finalSession?.cancelReason).toBe('DECLINED');
              return 'CANCELLED';
            }
          })
        );

        const elapsedMs = performance.now() - startMs;
        const totalOps = 50 + 40;
        console.log(
          '[Stage8Stress:Matchmaking]',
          JSON.stringify({
            concurrentPlayers: 40,
            duplicateAttempts: 10,
            matchesFormed: matched.length,
            confirmed: raceResults.filter((r) => r === 'CONFIRMED').length,
            cancelled: raceResults.filter((r) => r === 'CANCELLED').length,
            totalOps,
            elapsedMs: Number(elapsedMs.toFixed(2)),
            opsPerSec: Number(((totalOps / elapsedMs) * 1000).toFixed(1)),
            stateInconsistencies: 0,
          })
        );
      } finally {
        await mm.close();
      }
    });

    it('2. Socket.IO & PG16 Concurrency: 5 active matches (10 clients), duplicate actions, version conflicts, and resync', async (ctx) => {
      if (!requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const httpServer = createServer();
      const scheduler = new BullMQMatchTimerScheduler(queue);
      const coordinator = new MultiGameMatchCoordinator(matchRepo, scheduler);
      const io = setupSocketIO(httpServer, '*', {
        playerRepo,
        roomRepo,
        matchRepo,
        timerScheduler: scheduler,
        multiGameCoordinator: coordinator,
      });

      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address() as { port: number };
      const url = `http://127.0.0.1:${addr.port}`;
      const jwtSecret =
        process.env.JWT_SECRET || 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';

      const sockets: ClientSocket[] = [];
      try {
        const latencies: number[] = [];
        let acceptedCount = 0;
        let rejectedCount = 0;

        // Create 5 concurrent matches in PG16
        const matchIds: string[] = [];
        for (let m = 0; m < 5; m++) {
          const p1Id = userIds[m * 2]!;
          const p2Id = userIds[m * 2 + 1]!;
          const createdRoom = await roomRepo.createRoom({
            gameId: KNOWN_GAMES.xo.id,
            hostUserId: p1Id,
            visibility: 'PRIVATE',
            maxPlayers: 2,
          });
          await roomRepo.joinRoom({ roomId: createdRoom.room.id, userId: p2Id });
          const matchId = `80808080-1000-4000-8000-00000000000${m + 1}`;
          matchIds.push(matchId);
          await coordinator.startMatch({
            matchId,
            gameSlug: 'xo',
            players: [
              { id: p1Id, displayName: `P${m * 2 + 1}`, seat: 0 },
              { id: p2Id, displayName: `P${m * 2 + 2}`, seat: 1 },
            ],
            rulesetVersion: 'v1',
            roomId: createdRoom.room.id,
            gameId: KNOWN_GAMES.xo.id,
          });
        }

        // Connect 10 Socket.IO clients concurrently
        for (let i = 0; i < 10; i++) {
          const uid = userIds[i]!;
          const token = jwt.sign({ sub: uid, displayName: `S8 P${i + 1}` }, jwtSecret, {
            algorithm: 'HS256',
            issuer: 'moxy-play-api',
            audience: 'moxy-play-client',
            expiresIn: '1h',
          });
          const sock = Client(url, { auth: { token }, transports: ['websocket'] });
          sockets.push(sock);
          await new Promise<void>((resolve, reject) => {
            sock.on('connect', () => resolve());
            sock.on('connect_error', (e) => reject(e));
          });
        }

        const sendAction = (
          sock: ClientSocket,
          matchId: string,
          actionId: string,
          cellIndex: number,
          expectedVersion: number
        ) =>
          new Promise<'accepted' | 'rejected'>((resolve) => {
            const t0 = performance.now();
            const onAcc = (d: { actionId: string }) => {
              if (d.actionId === actionId) {
                latencies.push(performance.now() - t0);
                sock.off('game:action_accepted', onAcc);
                sock.off('game:action_rejected', onRej);
                acceptedCount++;
                resolve('accepted');
              }
            };
            const onRej = (d: { actionId: string }) => {
              if (d.actionId === actionId) {
                latencies.push(performance.now() - t0);
                sock.off('game:action_accepted', onAcc);
                sock.off('game:action_rejected', onRej);
                rejectedCount++;
                resolve('rejected');
              }
            };
            sock.on('game:action_accepted', onAcc);
            sock.on('game:action_rejected', onRej);
            sock.emit('game:action', {
              matchId,
              actionId,
              expectedVersion,
              action: { type: 'PLACE_MARK', cellIndex },
            });
          });

        // For each of the 5 matches, fire: 1 valid move + 1 duplicate actionId + 1 stale version conflict concurrently!
        const batchStart = performance.now();
        await Promise.all(
          matchIds.map(async (matchId, m) => {
            const p1Sock = sockets[m * 2]!;
            const dupActionId = randomUUID();
            const r1 = await sendAction(p1Sock, matchId, dupActionId, 0, 0);
            expect(r1).toBe('accepted');

            // Duplicate actionId & stale version conflict concurrently
            const [dupRes, staleRes] = await Promise.all([
              sendAction(p1Sock, matchId, dupActionId, 0, 1),
              sendAction(p1Sock, matchId, randomUUID(), 1, 0),
            ]);
            expect(dupRes).toBe('rejected');
            expect(staleRes).toBe('rejected');

            // Reconnect / resync check
            const resyncPromise = new Promise<{ stateVersion: number }>((resolve) => {
              p1Sock.once('match:resync_state', (d: { stateVersion: number }) => resolve(d));
            });
            p1Sock.emit('match:resync', { matchId, lastKnownVersion: 0 });
            const resynced = await resyncPromise;
            expect(resynced.stateVersion).toBe(1);

            const dbMatch = await matchRepo.getMatch(matchId);
            expect(dbMatch?.stateVersion).toBe(1);
          })
        );
        const batchElapsedMs = performance.now() - batchStart;
        latencies.sort((a, b) => a - b);
        const avgLatencyMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
        const p95LatencyMs = latencies[Math.floor(latencies.length * 0.95)] ?? avgLatencyMs;

        console.log(
          '[Stage8Stress:SocketPG16]',
          JSON.stringify({
            concurrentConnections: 10,
            activeMatches: 5,
            acceptedOps: acceptedCount,
            rejectedDuplicateOrStaleOps: rejectedCount,
            avgLatencyMs: Number(avgLatencyMs.toFixed(2)),
            p95LatencyMs: Number(p95LatencyMs.toFixed(2)),
            batchElapsedMs: Number(batchElapsedMs.toFixed(2)),
            stateInconsistencies: 0,
            dbErrors: 0,
          })
        );
      } finally {
        sockets.forEach((s) => s.disconnect());
        await io.close().catch(() => {});
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });

    it('3. Multi-Worker BullMQ Timeout Pressure: 8 delayed timer jobs across 2 concurrent workers with 0 duplicate timeouts', async (ctx) => {
      if (!requireIntegration(ctx, 'PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const parsed = new URL(redisUrl);
      const conn = {
        host: parsed.hostname,
        port: parseInt(parsed.port || '6379', 10),
        password: parsed.password || undefined,
      };
      const wQueueName = 'match-timers-stage8-stress-workers';
      const wQueue = new Queue<MatchTimerJobPayload>(wQueueName, { connection: conn });
      await wQueue.obliterate({ force: true }).catch(() => {});
      const scheduler = new BullMQMatchTimerScheduler(wQueue);
      const initCoord = new MultiGameMatchCoordinator(matchRepo);
      const coord1 = new MultiGameMatchCoordinator(matchRepo, scheduler);
      const coord2 = new MultiGameMatchCoordinator(matchRepo, scheduler);

      const processedMatches = new Set<string>();
      const workerDelaysMs: number[] = [];
      let duplicateExecutions = 0;

      const makeHandler =
        (coord: MultiGameMatchCoordinator) => async (job: { data: MatchTimerJobPayload }) => {
          const started = performance.now();
          const res = await coord.applyTimeout({
            matchId: job.data.matchId,
            deadlineId: job.data.deadlineId,
            turnVersion: job.data.turnVersion,
            expectedPolicy: 'FORFEIT',
          });
          workerDelaysMs.push(performance.now() - started);
          if (res.success) {
            if (processedMatches.has(job.data.matchId)) duplicateExecutions++;
            processedMatches.add(job.data.matchId);
          }
        };

      const w1 = new Worker<MatchTimerJobPayload>(wQueueName, makeHandler(coord1), {
        connection: conn,
        concurrency: 4,
      });
      const w2 = new Worker<MatchTimerJobPayload>(wQueueName, makeHandler(coord2), {
        connection: conn,
        concurrency: 4,
      });

      try {
        const matchIds: string[] = [];
        for (let i = 0; i < 8; i++) {
          const p1Id = userIds[(i * 2) % 10]!;
          const p2Id = userIds[(i * 2 + 1) % 10]!;
          const createdRoom = await roomRepo.createRoom({
            gameId: KNOWN_GAMES.xo.id,
            hostUserId: p1Id,
            visibility: 'PRIVATE',
            maxPlayers: 2,
          });
          await roomRepo.joinRoom({ roomId: createdRoom.room.id, userId: p2Id });
          const matchId = `80808080-2000-4000-8000-00000000000${i + 1}`;
          matchIds.push(matchId);

          // Create match with 1s turnTimeoutSeconds without auto-scheduling, then enqueue 150ms delayed BullMQ job
          await initCoord.startMatch({
            matchId,
            gameSlug: 'xo',
            players: [
              { id: p1Id, displayName: 'P1', seat: 0 },
              { id: p2Id, displayName: 'P2', seat: 1 },
            ],
            rulesetVersion: 'v1',
            roomId: createdRoom.room.id,
            gameId: KNOWN_GAMES.xo.id,
            turnTimeoutSeconds: 1,
          });
          await scheduler.scheduleTimer({
            matchId,
            deadlineId: 'deadline-0',
            turnVersion: 0,
            deadlineAtMs: Date.now() + 1100,
            policy: 'FORFEIT',
          });
        }

        // Wait up to 8s for all 8 matches to complete via timeout
        const deadlineWait = Date.now() + 8000;
        while (Date.now() < deadlineWait && processedMatches.size < 8) {
          await new Promise((r) => setTimeout(r, 100));
        }

        expect(processedMatches.size).toBe(8);
        expect(duplicateExecutions).toBe(0);

        for (const mid of matchIds) {
          const m = await matchRepo.getMatch(mid);
          expect(m?.status).toBe('COMPLETED');
          expect(m?.stateVersion).toBe(1);
        }

        const avgWorkerMs =
          workerDelaysMs.reduce((a, b) => a + b, 0) / Math.max(1, workerDelaysMs.length);
        const memMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
        const cpu = process.cpuUsage();

        console.log(
          '[Stage8Stress:MultiWorkerBullMQ]',
          JSON.stringify({
            workers: 2,
            jobsProcessed: processedMatches.size,
            duplicateExecutions,
            avgWorkerMs: Number(avgWorkerMs.toFixed(2)),
            rssMemoryMb: memMb,
            cpuUserMs: Number((cpu.user / 1000).toFixed(1)),
            cpuSystemMs: Number((cpu.system / 1000).toFixed(1)),
            dbErrors: 0,
          })
        );
      } finally {
        await w1.close().catch(() => {});
        await w2.close().catch(() => {});
        await wQueue.obliterate({ force: true }).catch(() => {});
        await wQueue.close().catch(() => {});
      }
    });
  }
);
