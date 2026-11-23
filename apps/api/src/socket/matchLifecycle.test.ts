import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  InMemoryMatchRepository,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';

describe('Server-Authoritative Match Lifecycle & Ready Check Integration', () => {
  let server: ReturnType<typeof createServer>;
  let port: number;
  let socket1: ClientSocket;
  let socket2: ClientSocket;

  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  const playerRepo = new InMemoryPlayerRepository();
  const roomRepo = new InMemoryRoomRepository();
  const matchRepo = new InMemoryMatchRepository();
  const matchmakingService = new InMemoryMatchmakingService();
  const coordinator = new MultiGameMatchCoordinator(matchRepo);

  const user1 = { id: '', displayName: 'Lifecycle Player 1' };
  const user2 = { id: '', displayName: 'Lifecycle Player 2' };

  beforeAll(async () => {
    const b1 = await playerRepo.bootstrapPlayer({ id: 50001, first_name: 'Lifecycle Player 1' });
    const b2 = await playerRepo.bootstrapPlayer({ id: 50002, first_name: 'Lifecycle Player 2' });
    await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);

    user1.id = b1.player.id;
    user2.id = b2.player.id;

    server = createServer();
    setupSocketIO(server, 'http://localhost:5173', {
      playerRepo,
      roomRepo,
      matchRepo,
      matchmakingService,
      multiGameCoordinator: coordinator,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (typeof addr === 'object' && addr !== null) {
          port = addr.port;
        }
        resolve();
      });
    });

    const token1 = jwt.sign({ sub: user1.id, displayName: user1.displayName }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
      expiresIn: '1h',
    });

    const token2 = jwt.sign({ sub: user2.id, displayName: user2.displayName }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
      expiresIn: '1h',
    });

    socket1 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: token1 },
      transports: ['websocket'],
    });

    socket2 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: token2 },
      transports: ['websocket'],
    });

    await Promise.all([
      new Promise<void>((resolve) => socket1.on('connect', resolve)),
      new Promise<void>((resolve) => socket2.on('connect', resolve)),
    ]);
  });

  afterAll(async () => {
    socket1.disconnect();
    socket2.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const gamesToTest = [
    { slug: 'xo', expectedRuleset: 'v1' },
    { slug: 'connect-four', expectedRuleset: 'standard-7x6-v1' },
    { slug: 'rps', expectedRuleset: 'standard-commit-reveal-v1' },
    { slug: 'trivia', expectedRuleset: 'standard-5r-v1' },
    { slug: 'chess', expectedRuleset: 'standard-fide-v1' },
    { slug: 'ludo', expectedRuleset: 'quick-2p-v1' },
  ];

  for (const game of gamesToTest) {
    it(`progresses 2 players through queue, ready check, and emits matchmaking:match_ready for ${game.slug}`, async () => {
      let matchedMatchId = '';

      // Setup ready_check listeners
      const matchFoundPromise1 = new Promise<{ matchId: string }>((resolve) => {
        socket1.once('matchmaking:match_found', (data: { matchId: string }) => {
          resolve(data);
        });
      });

      const matchFoundPromise2 = new Promise<{ matchId: string }>((resolve) => {
        socket2.once('matchmaking:match_found', (data: { matchId: string }) => {
          resolve(data);
        });
      });

      // Both players join queue for this game
      socket1.emit('matchmaking:queue_join', { gameSlug: game.slug });
      socket2.emit('matchmaking:queue_join', { gameSlug: game.slug });

      const found1 = await matchFoundPromise1;
      const found2 = await matchFoundPromise2;

      expect(found1.matchId).toBe(found2.matchId);
      matchedMatchId = found1.matchId;

      // Prepare promise for matchmaking:match_ready
      const matchReadyPromise1 = new Promise<{
        matchId: string;
        roomId: string;
        gameSlug: string;
        rulesetVersion: string;
        players: Array<{ id: string; seat: number; displayName: string }>;
        initialState: unknown;
      }>((resolve) => {
        socket1.once('matchmaking:match_ready', resolve);
      });

      const matchReadyPromise2 = new Promise<{
        matchId: string;
        roomId: string;
        gameSlug: string;
        rulesetVersion: string;
        players: Array<{ id: string; seat: number; displayName: string }>;
        initialState: unknown;
      }>((resolve) => {
        socket2.once('matchmaking:match_ready', resolve);
      });

      // Both players confirm ready check
      socket1.emit('matchmaking:ready_confirm', { matchId: matchedMatchId });
      socket2.emit('matchmaking:ready_confirm', { matchId: matchedMatchId });

      const [readyPayload1, readyPayload2] = await Promise.all([
        matchReadyPromise1,
        matchReadyPromise2,
      ]);

      // Verify server emitted valid match_ready payloads
      expect(readyPayload1.matchId).toBe(matchedMatchId);
      expect(readyPayload2.matchId).toBe(matchedMatchId);
      expect(readyPayload1.gameSlug).toBe(game.slug);
      expect(readyPayload1.rulesetVersion).toBe(game.expectedRuleset);
      expect(readyPayload1.players).toHaveLength(2);
      expect(readyPayload1.initialState).toBeDefined();
      expect(readyPayload2.initialState).toBeDefined();

      // Verify match is registered in coordinator and persisted in matchRepo
      const activeMatch = coordinator.getMatch(matchedMatchId);
      expect(activeMatch).toBeDefined();
      expect(activeMatch?.state.status).toBe('IN_PROGRESS');

      const persistedMatch = await matchRepo.getMatch(matchedMatchId);
      expect(persistedMatch).toBeDefined();
      expect(persistedMatch?.status).toBe('IN_PROGRESS');
      expect(persistedMatch?.rulesetVersion).toBe(game.expectedRuleset);
    });
  }
});
