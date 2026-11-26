import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import { xoEngine } from '@moxy-play/game-engine';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  InMemoryMatchRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  KNOWN_GAMES,
  resolveCanonicalGame,
} from '@moxy-play/shared';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';

describe('Canonical Game Identity & Ready-Check Fail-Closed Verification', () => {
  const players = [
    { id: '11111111-1111-4111-8111-111111111111', seat: 0, displayName: 'Alice' },
    { id: '22222222-2222-4222-8222-222222222222', seat: 1, displayName: 'Bob' },
  ] as const;

  it('resolves all canonical game slugs and aliases to their exact canonical IDs', () => {
    expect(resolveCanonicalGame('xo')?.id).toBe(KNOWN_GAMES.xo.id);
    expect(resolveCanonicalGame('ludo')?.id).toBe(KNOWN_GAMES.ludo.id);
    expect(resolveCanonicalGame('chess')?.id).toBe(KNOWN_GAMES.chess.id);
    expect(resolveCanonicalGame('connect-four')?.id).toBe(KNOWN_GAMES['connect-four'].id);
    expect(resolveCanonicalGame('connect4')?.id).toBe(KNOWN_GAMES['connect-four'].id);
    expect(resolveCanonicalGame('c4')?.id).toBe(KNOWN_GAMES['connect-four'].id);
    expect(resolveCanonicalGame('rps')?.id).toBe(KNOWN_GAMES.rps.id);
    expect(resolveCanonicalGame('rock-paper-scissors')?.id).toBe(KNOWN_GAMES.rps.id);
    expect(resolveCanonicalGame('trivia')?.id).toBe(KNOWN_GAMES.trivia.id);
    expect(resolveCanonicalGame('quick-trivia')?.id).toBe(KNOWN_GAMES.trivia.id);
    expect(resolveCanonicalGame('unknown-game')).toBeNull();
  });

  it('accepts valid canonical slug/ID combinations and aliases in MultiGameMatchCoordinator', async () => {
    const repo = new InMemoryMatchRepository();
    const coordinator = new MultiGameMatchCoordinator(repo);

    const validPairs: Array<{ slug: string; gameId: string; ruleset?: string }> = [
      { slug: 'xo', gameId: KNOWN_GAMES.xo.id, ruleset: 'v1' },
      { slug: 'ludo', gameId: KNOWN_GAMES.ludo.id, ruleset: 'quick-2p-v1' },
      { slug: 'chess', gameId: KNOWN_GAMES.chess.id, ruleset: 'standard-fide-v1' },
      { slug: 'connect-four', gameId: KNOWN_GAMES['connect-four'].id, ruleset: 'standard-7x6-v1' },
      { slug: 'connect4', gameId: KNOWN_GAMES['connect-four'].id, ruleset: 'standard-7x6-v1' },
      { slug: 'c4', gameId: KNOWN_GAMES['connect-four'].id, ruleset: 'standard-7x6-v1' },
      { slug: 'rps', gameId: KNOWN_GAMES.rps.id, ruleset: 'standard-commit-reveal-v1' },
      {
        slug: 'rock-paper-scissors',
        gameId: KNOWN_GAMES.rps.id,
        ruleset: 'standard-commit-reveal-v1',
      },
      { slug: 'trivia', gameId: KNOWN_GAMES.trivia.id, ruleset: 'standard-5r-v1' },
      { slug: 'quick-trivia', gameId: KNOWN_GAMES.trivia.id, ruleset: 'standard-5r-v1' },
    ];

    for (let i = 0; i < validPairs.length; i++) {
      const pair = validPairs[i]!;
      const matchId = `30000000-0000-4000-8000-00000000000${i}`;
      await coordinator.startMatch({
        matchId,
        gameSlug: pair.slug,
        rulesetVersion: pair.ruleset,
        roomId: `40000000-0000-4000-8000-00000000000${i}`,
        gameId: pair.gameId,
        players,
      });
      expect(coordinator.getMatch(matchId)).toBeDefined();
      const persisted = await repo.getMatch(matchId);
      expect(persisted?.gameId).toBe(pair.gameId);
    }
  });

  it('rejects mismatched slug/ID combinations and unsupported game slugs before match creation', async () => {
    const repo = new InMemoryMatchRepository();
    const coordinator = new MultiGameMatchCoordinator(repo);

    // Mismatched slug & gameId (ludo slug with xo gameId)
    const mismatchId = '30000000-0000-4000-8000-000000000091';
    await expect(
      coordinator.startMatch({
        matchId: mismatchId,
        gameSlug: 'ludo',
        rulesetVersion: 'quick-2p-v1',
        roomId: '40000000-0000-4000-8000-000000000091',
        gameId: KNOWN_GAMES.xo.id,
        players,
      })
    ).rejects.toThrow(/GAME_IDENTITY_MISMATCH/);
    expect(coordinator.getMatch(mismatchId)).toBeUndefined();
    expect(await repo.getMatch(mismatchId)).toBeNull();

    // Unsupported slug
    const unsupportedId = '30000000-0000-4000-8000-000000000092';
    await expect(
      coordinator.startMatch({
        matchId: unsupportedId,
        gameSlug: 'mahjong',
        roomId: '40000000-0000-4000-8000-000000000092',
        gameId: KNOWN_GAMES.xo.id,
        players,
      })
    ).rejects.toThrow(/UNSUPPORTED_GAME/);
    expect(coordinator.getMatch(unsupportedId)).toBeUndefined();
    expect(await repo.getMatch(unsupportedId)).toBeNull();
  });

  it('rejects recovery of an unsupported persisted gameId in restoreMatch without falling back to XO', async () => {
    const repo = new InMemoryMatchRepository();
    const coordinator = new MultiGameMatchCoordinator(repo);
    const badMatchId = '30000000-0000-4000-8000-000000000099';
    const unsupportedGameId = '99999999-9999-4999-8999-999999999999';

    await repo.createMatchWithInitialSnapshot(
      {
        id: badMatchId,
        roomId: '40000000-0000-4000-8000-000000000099',
        gameId: unsupportedGameId,
        rulesetVersion: 'v1',
        stateVersion: 0,
      },
      { matchId: badMatchId, stateVersion: 0, status: 'IN_PROGRESS', players }
    );

    const xoReduceSpy = vi.spyOn(xoEngine, 'reduce');
    const xoPublicSpy = vi.spyOn(xoEngine, 'getPublicState');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const restored = await coordinator.restoreMatch(badMatchId);
      expect(restored).toBeNull();
      expect(coordinator.getMatch(badMatchId)).toBeUndefined();
      expect(xoReduceSpy).not.toHaveBeenCalled();
      expect(xoPublicSpy).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      xoReduceSpy.mockRestore();
      xoPublicSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  describe('Socket.IO Ready-Check Fail-Closed Behavior', () => {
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

    let user1Id = '';
    let user2Id = '';

    beforeAll(async () => {
      const b1 = await playerRepo.bootstrapPlayer({ id: 70001, first_name: 'Identity P1' });
      const b2 = await playerRepo.bootstrapPlayer({ id: 70002, first_name: 'Identity P2' });
      await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
      await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);
      user1Id = b1.player.id;
      user2Id = b2.player.id;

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

      const token1 = jwt.sign({ sub: user1Id, displayName: 'Identity P1' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      });
      const token2 = jwt.sign({ sub: user2Id, displayName: 'Identity P2' }, jwtSecret, {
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
        new Promise<void>((r) => socket1.on('connect', () => r())),
        new Promise<void>((r) => socket2.on('connect', () => r())),
      ]);
    });

    afterAll(async () => {
      socket1.disconnect();
      socket2.disconnect();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('rejects unsupported game slugs in ready_confirm without falling back to XO or emitting match_ready', async () => {
      // Seed a matchmaking ready-check session with an unsupported game slug directly via service
      await matchmakingService.joinQueue({
        gameSlug: 'unsupported-xyz',
        userId: user1Id,
        displayName: 'Identity P1',
      });
      const join2 = await matchmakingService.joinQueue({
        gameSlug: 'unsupported-xyz',
        userId: user2Id,
        displayName: 'Identity P2',
      });
      expect(join2.match).toBeDefined();
      const matchId = join2.match!.matchId;

      let matchReadyEmitted = false;
      const onMatchReady = () => {
        matchReadyEmitted = true;
      };
      socket1.on('matchmaking:match_ready', onMatchReady);
      socket2.on('matchmaking:match_ready', onMatchReady);

      const cancelledPromise = new Promise<{ matchId: string; reason: string }>((resolve) => {
        socket1.once('matchmaking:ready_check_cancelled', (p) => resolve(p));
      });
      const rejectedPromise = new Promise<{ code: string }>((resolve) => {
        socket2.once('game:action_rejected', (p) => resolve(p));
      });

      socket1.emit('matchmaking:ready_confirm', { matchId });
      await new Promise((r) => setTimeout(r, 50));
      socket2.emit('matchmaking:ready_confirm', { matchId });

      const [cancelled, rejected] = await Promise.all([cancelledPromise, rejectedPromise]);

      expect(cancelled.matchId).toBe(matchId);
      expect(cancelled.reason).toBe('INITIALIZATION_FAILED');
      expect(rejected.code).toBe('INITIALIZATION_FAILED');
      expect(matchReadyEmitted).toBe(false);
      expect(coordinator.getMatch(matchId)).toBeUndefined();

      socket1.off('matchmaking:match_ready', onMatchReady);
      socket2.off('matchmaking:match_ready', onMatchReady);
    });

    it('cancels newly created room on failure after room creation (joinRoom failure) without touching unrelated rooms', async () => {
      // Create an unrelated room that must remain untouched
      const unrelated = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: user1Id,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      const originalJoinRoom = roomRepo.joinRoom.bind(roomRepo);
      let createdRoomIdCaptured = '';
      const originalCreateRoom = roomRepo.createRoom.bind(roomRepo);

      roomRepo.createRoom = async (params) => {
        const res = await originalCreateRoom(params);
        createdRoomIdCaptured = res.room.id;
        return res;
      };
      roomRepo.joinRoom = async () => {
        throw new Error('SIMULATED_JOIN_ROOM_FAILURE');
      };

      try {
        await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: user1Id,
          displayName: 'Identity P1',
        });
        const join2 = await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: user2Id,
          displayName: 'Identity P2',
        });
        const matchId = join2.match!.matchId;

        let matchReadyEmitted = false;
        const onMatchReady = () => {
          matchReadyEmitted = true;
        };
        socket1.on('matchmaking:match_ready', onMatchReady);
        socket2.on('matchmaking:match_ready', onMatchReady);

        const cancelledPromise = new Promise<{ matchId: string; reason: string }>((resolve) => {
          socket1.once('matchmaking:ready_check_cancelled', (p) => resolve(p));
        });

        socket1.emit('matchmaking:ready_confirm', { matchId });
        await new Promise((r) => setTimeout(r, 50));
        socket2.emit('matchmaking:ready_confirm', { matchId });

        const cancelled = await cancelledPromise;
        expect(cancelled.reason).toBe('INITIALIZATION_FAILED');
        expect(matchReadyEmitted).toBe(false);
        expect(createdRoomIdCaptured).not.toBe('');

        const failedRoom = await roomRepo.getRoomById(createdRoomIdCaptured);
        expect(failedRoom?.status).toBe('CANCELLED');

        const untouchedRoom = await roomRepo.getRoomById(unrelated.room.id);
        expect(untouchedRoom?.status).toBe('WAITING');

        socket1.off('matchmaking:match_ready', onMatchReady);
        socket2.off('matchmaking:match_ready', onMatchReady);
      } finally {
        roomRepo.createRoom = originalCreateRoom;
        roomRepo.joinRoom = originalJoinRoom;
      }
    });

    it('cancels newly created room when startMatch fails after players joined without touching unrelated rooms', async () => {
      const unrelated = await roomRepo.createRoom({
        gameId: KNOWN_GAMES.xo.id,
        hostUserId: user2Id,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      });

      const originalCreateMatch = matchRepo.createMatchWithInitialSnapshot.bind(matchRepo);
      let createdRoomIdCaptured = '';
      const originalCreateRoom = roomRepo.createRoom.bind(roomRepo);

      roomRepo.createRoom = async (params) => {
        const res = await originalCreateRoom(params);
        createdRoomIdCaptured = res.room.id;
        return res;
      };
      matchRepo.createMatchWithInitialSnapshot = async () => {
        throw new Error('SIMULATED_START_MATCH_DB_FAILURE');
      };

      try {
        await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: user1Id,
          displayName: 'Identity P1',
        });
        const join2 = await matchmakingService.joinQueue({
          gameSlug: 'xo',
          userId: user2Id,
          displayName: 'Identity P2',
        });
        const matchId = join2.match!.matchId;

        let matchReadyEmitted = false;
        const onMatchReady = () => {
          matchReadyEmitted = true;
        };
        socket1.on('matchmaking:match_ready', onMatchReady);
        socket2.on('matchmaking:match_ready', onMatchReady);

        const cancelledPromise = new Promise<{ matchId: string; reason: string }>((resolve) => {
          socket1.once('matchmaking:ready_check_cancelled', (p) => resolve(p));
        });

        socket1.emit('matchmaking:ready_confirm', { matchId });
        await new Promise((r) => setTimeout(r, 50));
        socket2.emit('matchmaking:ready_confirm', { matchId });

        const cancelled = await cancelledPromise;
        expect(cancelled.reason).toBe('INITIALIZATION_FAILED');
        expect(matchReadyEmitted).toBe(false);
        expect(coordinator.getMatch(matchId)).toBeUndefined();

        const failedRoom = await roomRepo.getRoomById(createdRoomIdCaptured);
        expect(failedRoom?.status).toBe('CANCELLED');

        const untouchedRoom = await roomRepo.getRoomById(unrelated.room.id);
        expect(untouchedRoom?.status).toBe('WAITING');

        socket1.off('matchmaking:match_ready', onMatchReady);
        socket2.off('matchmaking:match_ready', onMatchReady);
      } finally {
        roomRepo.createRoom = originalCreateRoom;
        matchRepo.createMatchWithInitialSnapshot = originalCreateMatch;
      }
    });
  });
});
