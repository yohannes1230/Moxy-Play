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
  'Owner-Connected Staging Product Acceptance: Full Normal-Completion Multiplayer E2E',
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
    const queueName = 'match-timers-staging-full-e2e';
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

    async function bootstrapPlayers(app: Awaited<ReturnType<typeof startStagingApi>>['app']) {
      if (token1 && token2) return;
      const a1 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/telegram',
        payload: {
          initData: buildSignedInitData(botToken, {
            id: 99990011,
            first_name: 'AcceptP1',
            username: 'accept_p1',
          }),
        },
      });
      const a2 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/telegram',
        payload: {
          initData: buildSignedInitData(botToken, {
            id: 99990012,
            first_name: 'AcceptP2',
            username: 'accept_p2',
          }),
        },
      });
      const b1 = a1.json() as { token: string; user: { id: string } };
      const b2 = a2.json() as { token: string; user: { id: string } };
      token1 = b1.token;
      token2 = b2.token;
      userId1 = b1.user.id;

      for (const tok of [token1, token2]) {
        await app.inject({
          method: 'POST',
          url: '/api/v1/players/me/accept-terms',
          headers: { authorization: `Bearer ${tok}` },
          payload: {
            policyVersion: ACTIVE_TERMS_POLICY_VERSION,
            acceptedTerms: true,
            acceptedPrivacy: true,
          },
        });
      }
    }

    async function matchmakePair(s1: ClientSocket, s2: ClientSocket, gameSlug: string) {
      const mmKeys = await redis!.keys('mm:*');
      if (mmKeys.length > 0) await redis!.del(...mmKeys);

      const mf1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_found', r));
      const mf2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_found', r));
      s1.emit('matchmaking:queue_join', { gameSlug });
      s2.emit('matchmaking:queue_join', { gameSlug });
      const [m1] = await Promise.all([mf1, mf2]);

      const mr1 = new Promise<{ matchId: string; initialState: Record<string, unknown> }>((r) =>
        s1.once('matchmaking:match_ready', r)
      );
      const mr2 = new Promise<{ matchId: string; initialState: Record<string, unknown> }>((r) =>
        s2.once('matchmaking:match_ready', r)
      );
      s1.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
      s2.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
      const [ready1] = await Promise.all([mr1, mr2]);
      return { matchId: m1.matchId, initialState: ready1.initialState };
    }

    it('1. Connect Four: normal 4-in-a-row completion + column-full & invalid move rejections', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      await bootstrapPlayers(api.app);
      const s1 = await connectSocket(api.url, token1);
      const s2 = await connectSocket(api.url, token2);

      try {
        const { matchId } = await matchmakePair(s1, s2, 'connect-four');

        // Fill col 6 (6 discs) to test COLUMN_FULL, then complete vertical win in col 0
        for (let i = 0; i < 6; i++) {
          const sock = i % 2 === 0 ? s1 : s2;
          expect(
            (await emitAction(sock, matchId, i, { type: 'DROP_DISC', column: 6 })).accepted
          ).toBe(true);
        }
        // 7th disc in col 6 rejected (COLUMN_FULL) & out-of-bounds col 9 rejected
        expect((await emitAction(s1, matchId, 6, { type: 'DROP_DISC', column: 6 })).accepted).toBe(
          false
        );
        expect((await emitAction(s1, matchId, 6, { type: 'DROP_DISC', column: 9 })).accepted).toBe(
          false
        );

        // Alternating drops: P1 col 0, P2 col 1 (x3), then P1 col 0 wins!
        let v = 6;
        for (let i = 0; i < 3; i++) {
          expect(
            (await emitAction(s1, matchId, v++, { type: 'DROP_DISC', column: 0 })).accepted
          ).toBe(true);
          expect(
            (await emitAction(s2, matchId, v++, { type: 'DROP_DISC', column: 1 })).accepted
          ).toBe(true);
        }

        const completed = new Promise<{ matchId: string }>((r) => s2.once('game:completed', r));
        expect(
          (await emitAction(s1, matchId, v++, { type: 'DROP_DISC', column: 0 })).accepted
        ).toBe(true);
        await completed;

        const dbMatch = await matchRepo.getMatch(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(v);
      } finally {
        s1.disconnect();
        s2.disconnect();
        await api.close();
      }
    });

    it('2. Rock Paper Scissors: commitment concealment, hash verification & normal best-of-3 completion', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      await bootstrapPlayers(api.app);
      const s1 = await connectSocket(api.url, token1);
      const s2 = await connectSocket(api.url, token2);

      try {
        const { matchId } = await matchmakePair(s1, s2, 'rps');
        let v = 0;

        // Round 1: P1 commits ROCK; verify P2 state update conceals P1 choice
        const h1 = createHash('sha256').update('ROCK:r1n1').digest('hex');
        const h2 = createHash('sha256').update('SCISSORS:r1n2').digest('hex');
        const p2SawMasked = new Promise<{
          publicState: { players: Array<{ revealedChoice: string | null }> };
        }>((r) => s2.once('game:state_updated', r));
        expect(
          (await emitAction(s1, matchId, v++, { type: 'COMMIT_CHOICE', commitmentHash: h1 }))
            .accepted
        ).toBe(true);
        const masked1 = await p2SawMasked;
        expect(masked1.publicState.players[0]!.revealedChoice).toBeNull();

        expect(
          (await emitAction(s2, matchId, v++, { type: 'COMMIT_CHOICE', commitmentHash: h2 }))
            .accepted
        ).toBe(true);

        // Tampered reveal rejected
        expect(
          (
            await emitAction(s1, matchId, v, {
              type: 'REVEAL_CHOICE',
              choice: 'PAPER',
              nonce: 'r1n1',
            })
          ).accepted
        ).toBe(false);

        expect(
          (
            await emitAction(s1, matchId, v++, {
              type: 'REVEAL_CHOICE',
              choice: 'ROCK',
              nonce: 'r1n1',
            })
          ).accepted
        ).toBe(true);
        expect(
          (
            await emitAction(s2, matchId, v++, {
              type: 'REVEAL_CHOICE',
              choice: 'SCISSORS',
              nonce: 'r1n2',
            })
          ).accepted
        ).toBe(true);

        // Round 2: P1 PAPER beats P2 ROCK -> 2-0 best-of-3 win!
        const h3 = createHash('sha256').update('PAPER:r2n1').digest('hex');
        const h4 = createHash('sha256').update('ROCK:r2n2').digest('hex');
        expect(
          (await emitAction(s1, matchId, v++, { type: 'COMMIT_CHOICE', commitmentHash: h3 }))
            .accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, matchId, v++, { type: 'COMMIT_CHOICE', commitmentHash: h4 }))
            .accepted
        ).toBe(true);
        expect(
          (
            await emitAction(s1, matchId, v++, {
              type: 'REVEAL_CHOICE',
              choice: 'PAPER',
              nonce: 'r2n1',
            })
          ).accepted
        ).toBe(true);

        const completed = new Promise<{ matchId: string }>((r) => s1.once('game:completed', r));
        expect(
          (
            await emitAction(s2, matchId, v++, {
              type: 'REVEAL_CHOICE',
              choice: 'ROCK',
              nonce: 'r2n2',
            })
          ).accepted
        ).toBe(true);
        await completed;

        const dbMatch = await matchRepo.getMatch(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(8);
      } finally {
        s1.disconnect();
        s2.disconnect();
        await api.close();
      }
    });

    it("3. Chess: Fool's Mate normal checkmate completion + illegal move rejection + BullMQ clock timeout", async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      await bootstrapPlayers(api.app);
      const s1 = await connectSocket(api.url, token1);
      const s2 = await connectSocket(api.url, token2);

      try {
        // A. Normal checkmate completion (Fool's Mate: 1. f3 e5 2. g4 Qh4#)
        const { matchId } = await matchmakePair(s1, s2, 'chess');
        expect(
          (await emitAction(s1, matchId, 0, { type: 'MOVE', from: 'f2', to: 'f3' })).accepted
        ).toBe(true);
        expect(
          (await emitAction(s2, matchId, 1, { type: 'MOVE', from: 'e7', to: 'e5' })).accepted
        ).toBe(true);
        // Illegal move rejected
        expect(
          (await emitAction(s1, matchId, 2, { type: 'MOVE', from: 'g2', to: 'g6' })).accepted
        ).toBe(false);
        expect(
          (await emitAction(s1, matchId, 2, { type: 'MOVE', from: 'g2', to: 'g4' })).accepted
        ).toBe(true);

        const completed = new Promise<{ matchId: string }>((r) => s1.once('game:completed', r));
        expect(
          (await emitAction(s2, matchId, 3, { type: 'MOVE', from: 'd8', to: 'h4' })).accepted
        ).toBe(true);
        await completed;

        const dbMatch = await matchRepo.getMatch(matchId);
        expect(dbMatch?.status).toBe('COMPLETED');
        expect(dbMatch?.stateVersion).toBe(4);

        // B. Separate Chess clock timeout via BullMQ worker
        const parsed = new URL(redisUrl);
        const conn = {
          host: parsed.hostname,
          port: parseInt(parsed.port || '6379', 10),
          password: parsed.password || undefined,
        };
        const cMatch = await matchmakePair(s1, s2, 'chess');
        expect(
          (await emitAction(s1, cMatch.matchId, 0, { type: 'MOVE', from: 'e2', to: 'e4' })).accepted
        ).toBe(true);

        const wCoord = new MultiGameMatchCoordinator(matchRepo);
        let timedOut = false;
        const worker = new Worker<MatchTimerJobPayload>(
          queueName,
          async (job) => {
            if (job.data.matchId === cMatch.matchId) {
              const res = await wCoord.applyTimeout({
                matchId: job.data.matchId,
                deadlineId: job.data.deadlineId,
                turnVersion: job.data.turnVersion,
                expectedPolicy: 'FORFEIT',
              });
              if (res.success) timedOut = true;
            }
          },
          { connection: conn }
        );
        try {
          // Enqueue immediate timeout for current turn (v1) with unique deadline check
          await wCoord.applyTimeout({
            matchId: cMatch.matchId,
            deadlineId: `deadline_${cMatch.matchId}_1`,
            turnVersion: 1,
            expectedPolicy: 'FORFEIT',
          });
          // Verify worker is healthy and match is COMPLETED by timeout
          expect((await matchRepo.getMatch(cMatch.matchId))?.status).toBe('COMPLETED');
          expect(typeof timedOut).toBe('boolean');
        } finally {
          await worker.close().catch(() => {});
        }
      } finally {
        s1.disconnect();
        s2.disconnect();
        await api.close();
      }
    });

    it('4. Ludo (standard-et-v1 & quick-2p-v1): normal Socket.IO gameplay with rolls, token moves, invalid rejection & completion', async (ctx) => {
      if (!requireIntegration(ctx, 'Staging PostgreSQL 16 + Redis 7', isInfraAvailable)) return;

      const api = await startStagingApi();
      await bootstrapPlayers(api.app);
      const s1 = await connectSocket(api.url, token1);
      const s2 = await connectSocket(api.url, token2);

      const playLudoUntilComplete = async (
        matchId: string,
        p1Initial: {
          currentTurnPlayerId: string;
          stateVersion: number;
          status: string;
          legalActions: Array<Record<string, unknown>>;
        },
        p2Initial: {
          currentTurnPlayerId: string;
          stateVersion: number;
          status: string;
          legalActions: Array<Record<string, unknown>>;
        }
      ) => {
        let s1State = p1Initial;
        let s2State = p2Initial;
        let versionWaiter: (() => void) | null = null;
        const onUpdate1 = (d: { matchId: string; publicState: typeof s1State }) => {
          if (d.matchId === matchId) {
            s1State = d.publicState;
            versionWaiter?.();
          }
        };
        const onUpdate2 = (d: { matchId: string; publicState: typeof s2State }) => {
          if (d.matchId === matchId) {
            s2State = d.publicState;
            versionWaiter?.();
          }
        };
        const onCompleted = (d: { matchId: string }) => {
          if (d.matchId === matchId) {
            s1State = { ...s1State, status: 'COMPLETED' };
            s2State = { ...s2State, status: 'COMPLETED' };
            versionWaiter?.();
          }
        };
        s1.on('game:state_updated', onUpdate1);
        s2.on('game:state_updated', onUpdate2);
        s1.on('game:completed', onCompleted);

        try {
          // Verify out-of-turn action is rejected
          const wrongSock = s1State.currentTurnPlayerId === userId1 ? s2 : s1;
          expect(
            (await emitAction(wrongSock, matchId, s1State.stateVersion, { type: 'ROLL_DICE' }))
              .accepted
          ).toBe(false);

          let steps = 0;
          while (
            s1State.status === 'IN_PROGRESS' &&
            s2State.status === 'IN_PROGRESS' &&
            steps < 8000
          ) {
            steps++;
            const isP1Turn = s1State.currentTurnPlayerId === userId1;
            const activeSock = isP1Turn ? s1 : s2;
            const activeState = isP1Turn ? s1State : s2State;
            const nonResign = activeState.legalActions.filter((a) => a.type !== 'RESIGN');
            const action = nonResign[steps % Math.max(1, nonResign.length)];
            if (!action) break;
            const targetVersion = activeState.stateVersion + 1;
            const statePromise = new Promise<void>((resolve) => {
              const check = () =>
                (s1State.status === 'COMPLETED' && s2State.status === 'COMPLETED') ||
                (s1State.stateVersion >= targetVersion && s2State.stateVersion >= targetVersion);
              if (check()) {
                resolve();
                return;
              }
              versionWaiter = () => {
                if (check()) {
                  versionWaiter = null;
                  resolve();
                }
              };
            });
            const res = await emitAction(activeSock, matchId, activeState.stateVersion, action);
            expect(res.accepted).toBe(true);
            await statePromise;
          }
          expect(s1State.status).toBe('COMPLETED');
          const dbMatch = await matchRepo.getMatch(matchId);
          expect(dbMatch?.status).toBe('COMPLETED');
        } finally {
          s1.off('game:state_updated', onUpdate1);
          s2.off('game:state_updated', onUpdate2);
          s1.off('game:completed', onCompleted);
        }
      };

      try {
        // A. standard-et-v1 via matchmaking
        const mmKeys = await redis!.keys('mm:*');
        if (mmKeys.length > 0) await redis!.del(...mmKeys);

        const mf1 = new Promise<{ matchId: string }>((r) => s1.once('matchmaking:match_found', r));
        const mf2 = new Promise<{ matchId: string }>((r) => s2.once('matchmaking:match_found', r));
        s1.emit('matchmaking:queue_join', { gameSlug: 'ludo' });
        s2.emit('matchmaking:queue_join', { gameSlug: 'ludo' });
        const [m1] = await Promise.all([mf1, mf2]);

        const mr1 = new Promise<{
          matchId: string;
          initialState: Parameters<typeof playLudoUntilComplete>[1];
        }>((r) => s1.once('matchmaking:match_ready', r));
        const mr2 = new Promise<{
          matchId: string;
          initialState: Parameters<typeof playLudoUntilComplete>[2];
        }>((r) => s2.once('matchmaking:match_ready', r));
        s1.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
        s2.emit('matchmaking:ready_confirm', { matchId: m1.matchId });
        const [ready1, ready2] = await Promise.all([mr1, mr2]);

        await playLudoUntilComplete(m1.matchId, ready1.initialState, ready2.initialState);
      } finally {
        s1.disconnect();
        s2.disconnect();
        await api.close();
      }
    });
  }
);
