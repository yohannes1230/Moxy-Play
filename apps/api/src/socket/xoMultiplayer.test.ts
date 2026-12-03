import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import {
  InMemoryPlayerRepository,
  InMemoryMatchRepository,
  ACTIVE_TERMS_POLICY_VERSION,
  KNOWN_GAMES,
} from '@moxy-play/shared';

describe('XO Socket.IO Real-Time Multiplayer Gameplay', () => {
  let server: ReturnType<typeof createServer>;
  let port: number;
  let socket1: ClientSocket;
  let socket2: ClientSocket;
  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  const playerRepo = new InMemoryPlayerRepository();
  const matchRepo = new InMemoryMatchRepository();
  const coordinator = new MultiGameMatchCoordinator(matchRepo);

  const user1 = { id: '', displayName: 'Player One' };
  const user2 = { id: '', displayName: 'Player Two' };

  beforeAll(async () => {
    // Seed players in active state
    const b1 = await playerRepo.bootstrapPlayer({ id: 10001, first_name: 'Player One' });
    const b2 = await playerRepo.bootstrapPlayer({ id: 10002, first_name: 'Player Two' });
    await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);

    user1.id = b1.player.id;
    user2.id = b2.player.id;

    server = createServer();
    setupSocketIO(server, 'http://localhost:5173', {
      playerRepo,
      matchRepo,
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
      new Promise<void>((res) => socket1.on('connect', res)),
      new Promise<void>((res) => socket2.on('connect', res)),
    ]);
  });

  afterAll(async () => {
    socket1.disconnect();
    socket2.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    coordinator.clear();
  });

  it('coordinates a live XO match: action acceptance, turn advancement, and win detection', async () => {
    const matchId = '33333333-3333-4333-8333-333333333333';

    // Start match: Player 1 has 'X' (seat 0), Player 2 has 'O' (seat 1)
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-multi-1',
      gameSlug: 'xo',
      gameId: KNOWN_GAMES.xo.id,
      players: [
        { id: user1.id, displayName: user1.displayName, seat: 0 },
        { id: user2.id, displayName: user2.displayName, seat: 1 },
      ],
    });

    // 1. Player 1 makes first legal move: PLACE_MARK on cell 4 (center)
    const acceptedP1 = new Promise<{ matchId: string; actionId: string; newVersion: number }>(
      (resolve) => {
        socket1.once('game:action_accepted', resolve);
      }
    );

    socket1.emit('game:action', {
      matchId,
      actionId: 'act-1',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });

    const res1 = await acceptedP1;
    expect(res1.matchId).toBe(matchId);
    expect(res1.actionId).toBe('act-1');
    expect(res1.newVersion).toBe(1);

    // 2. Out-of-turn or stale move rejection: Player 1 tries to move again
    const rejectedP1 = new Promise<{
      matchId: string;
      actionId: string;
      code: string;
      message: string;
    }>((resolve) => {
      socket1.once('game:action_rejected', resolve);
    });

    socket1.emit('game:action', {
      matchId,
      actionId: 'act-stale',
      expectedVersion: 0, // Stale version
      action: { type: 'PLACE_MARK', cellIndex: 0 },
    });

    const rejectRes = await rejectedP1;
    expect(rejectRes.code).toBe('STALE_STATE');

    // 3. Player 2 makes legal move: PLACE_MARK on cell 0
    const acceptedP2 = new Promise<{ matchId: string; actionId: string; newVersion: number }>(
      (resolve) => {
        socket2.once('game:action_accepted', resolve);
      }
    );

    socket2.emit('game:action', {
      matchId,
      actionId: 'act-2',
      expectedVersion: 1,
      action: { type: 'PLACE_MARK', cellIndex: 0 },
    });

    const res2 = await acceptedP2;
    expect(res2.actionId).toBe('act-2');
    expect(res2.newVersion).toBe(2);

    // 4. Continue moves leading to Player 1 win on Row 1 (cells 3, 4, 5)
    // Current board: cell 4 = X, cell 0 = O
    // P1 -> cell 3
    socket1.emit('game:action', {
      matchId,
      actionId: 'act-3',
      expectedVersion: 2,
      action: { type: 'PLACE_MARK', cellIndex: 3 },
    });
    await new Promise((r) => socket1.once('game:action_accepted', r));

    // P2 -> cell 1
    socket2.emit('game:action', {
      matchId,
      actionId: 'act-4',
      expectedVersion: 3,
      action: { type: 'PLACE_MARK', cellIndex: 1 },
    });
    await new Promise((r) => socket2.once('game:action_accepted', r));

    // P1 -> cell 5 (WINNING MOVE for row [3, 4, 5])
    const completedPromise = new Promise<{ matchId: string; actionId: string; newVersion: number }>(
      (resolve) => {
        // In Socket.IO, client joins private user room and receives broadcasts
        socket1.once('game:action_accepted', resolve);
      }
    );

    socket1.emit('game:action', {
      matchId,
      actionId: 'act-5',
      expectedVersion: 4,
      action: { type: 'PLACE_MARK', cellIndex: 5 },
    });

    const finalAccept = await completedPromise;
    expect(finalAccept.newVersion).toBe(5);

    const finalMatch = coordinator.getMatch(matchId);
    expect(finalMatch?.state.status).toBe('COMPLETED');
    expect(finalMatch?.state.winnerPlayerId).toBe(user1.id);
    expect(finalMatch?.state.winningLine).toEqual([3, 4, 5]);
    expect(finalMatch?.state.outcome?.reason).toBe('WIN');
  });

  it('handles player resignation over Socket.IO', async () => {
    const resignMatchId = '44444444-4444-4444-8444-444444444444';
    await coordinator.startMatch({
      matchId: resignMatchId,
      roomId: 'room-xo-multi-2',
      gameSlug: 'xo',
      gameId: KNOWN_GAMES.xo.id,
      players: [
        { id: user1.id, displayName: user1.displayName, seat: 0 },
        { id: user2.id, displayName: user2.displayName, seat: 1 },
      ],
    });

    // Player 2 resigns
    socket2.emit('game:action', {
      matchId: resignMatchId,
      actionId: 'act-resign-1',
      expectedVersion: 0,
      action: { type: 'RESIGN' },
    });

    await new Promise((r) => socket2.once('game:action_accepted', r));

    const finalMatch = coordinator.getMatch(resignMatchId);
    expect(finalMatch?.state.status).toBe('COMPLETED');
    expect(finalMatch?.state.winnerPlayerId).toBe(user1.id);
    expect(finalMatch?.state.outcome?.reason).toBe('RESIGN');
  });
});
