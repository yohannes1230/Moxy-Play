import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import jwt from 'jsonwebtoken';
import { setupSocketIO } from './index.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import { InMemoryPlayerRepository, ACTIVE_TERMS_POLICY_VERSION } from '@moxy-play/shared';

describe('Multi-Game Socket.IO Real-Time Multiplayer Gateway', () => {
  let server: ReturnType<typeof createServer>;
  let port: number;
  let socket1: ClientSocket;
  let socket2: ClientSocket;
  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  const playerRepo = new InMemoryPlayerRepository();
  const coordinator = new MultiGameMatchCoordinator();

  const user1 = { id: '', displayName: 'Player One' };
  const user2 = { id: '', displayName: 'Player Two' };

  beforeAll(async () => {
    // Seed players in active state
    const b1 = await playerRepo.bootstrapPlayer({ id: 20001, first_name: 'Player One' });
    const b2 = await playerRepo.bootstrapPlayer({ id: 20002, first_name: 'Player Two' });
    await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);

    user1.id = b1.player.id;
    user2.id = b2.player.id;

    server = createServer();
    setupSocketIO(server, 'http://localhost:5173', {
      playerRepo,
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

  it('coordinates live Connect Four turns with authoritative state broadcasts and stale action rejection', async () => {
    const matchId = '44444444-4444-4444-8444-444444444444';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'connect-four',
      roomId: 'room-c4-multi-1',
      gameId: '10000000-0000-0000-0000-000000000004',
      players: [
        { id: user1.id, displayName: user1.displayName, seat: 0 },
        { id: user2.id, displayName: user2.displayName, seat: 1 },
      ],
      startingPlayerSeat: 0,
    });

    socket1.emit('room:join', { roomId: matchId });
    socket2.emit('room:join', { roomId: matchId });

    // 1. Player 1 drops disc in column 3
    const moveAcceptedPromise = new Promise<void>((resolve) => {
      socket1.once('game:action_accepted', (data: { matchId: string; newVersion: number }) => {
        expect(data.matchId).toBe(matchId);
        expect(data.newVersion).toBe(1);
        resolve();
      });
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stateUpdatedPromise = new Promise<any>((resolve) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket2.once('game:state_updated', (data: any) => {
        expect(data.matchId).toBe(matchId);
        expect(data.stateVersion).toBe(1);
        // Bottom cell in col 3 is index 5 * 7 + 3 = 38
        expect(data.publicState.board[38]).toBe('R');
        resolve(data);
      });
    });

    socket1.emit('game:action', {
      matchId,
      actionId: 'act-c4-1',
      expectedVersion: 0,
      action: { type: 'DROP_DISC', column: 3 },
    });

    await Promise.all([moveAcceptedPromise, stateUpdatedPromise]);

    // 2. Stale action rejection: Player 2 attempts move with stale expectedVersion 0
    const staleRejectedPromise = new Promise<void>((resolve) => {
      socket2.once('game:action_rejected', (err: { code: string; message: string }) => {
        expect(err.code).toBe('STALE_STATE');
        resolve();
      });
    });

    socket2.emit('game:action', {
      matchId,
      actionId: 'act-c4-stale',
      expectedVersion: 0, // Stale! Current version is 1
      action: { type: 'DROP_DISC', column: 3 },
    });

    await staleRejectedPromise;

    // 3. Resync: Client requests match:resync and receives current authoritative state
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const resyncPromise = new Promise<any>((resolve) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket2.once('match:resync_state', (data: any) => {
        expect(data.matchId).toBe(matchId);
        expect(data.stateVersion).toBe(1);
        expect(data.fullState.board[38]).toBe('R');
        resolve(data);
      });
    });

    socket2.emit('match:resync', { matchId, lastKnownVersion: 0 });
    await resyncPromise;
  });

  it('coordinates Rock Paper Scissors dual-blind commit and synchronized reveal', async () => {
    const matchId = '55555555-5555-4555-8555-555555555555';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'rps',
      roomId: 'room-rps-multi-1',
      gameId: '10000000-0000-0000-0000-000000000005',
      players: [
        { id: user1.id, displayName: user1.displayName, seat: 0 },
        { id: user2.id, displayName: user2.displayName, seat: 1 },
      ],
    });

    socket1.emit('room:join', { roomId: matchId });
    socket2.emit('room:join', { roomId: matchId });

    // Player 1 commits ROCK (nonce1)
    const p1Nonce = 'p1-secret-nonce-123';
    // SHA256 of "ROCK:p1-secret-nonce-123"
    const { createHash } = await import('node:crypto');
    const p1Hash = createHash('sha256').update(`ROCK:${p1Nonce}`).digest('hex');

    socket1.emit('game:action', {
      matchId,
      actionId: 'act-rps-p1-commit',
      expectedVersion: 0,
      action: { type: 'COMMIT_CHOICE', commitmentHash: p1Hash },
    });

    await new Promise<void>((resolve) => {
      socket1.once('game:action_accepted', () => resolve());
    });

    // Player 2 commits SCISSORS (nonce2)
    const p2Nonce = 'p2-secret-nonce-456';
    const p2Hash = createHash('sha256').update(`SCISSORS:${p2Nonce}`).digest('hex');

    // Both committed -> transitions to REVEAL phase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const revealPhasePromise = new Promise<any>((resolve) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket1.once('game:state_updated', (data: any) => {
        if (data.publicState.phase === 'REVEAL') {
          resolve(data.publicState);
        }
      });
    });

    socket2.emit('game:action', {
      matchId,
      actionId: 'act-rps-p2-commit',
      expectedVersion: 1,
      action: { type: 'COMMIT_CHOICE', commitmentHash: p2Hash },
    });

    const revealState = await revealPhasePromise;
    expect(revealState.phase).toBe('REVEAL');
    expect(revealState.players[0].revealedChoice).toBeNull(); // Still concealed before reveal!
  });

  it('coordinates Quick Trivia answer submission and masks correct answers during active answering', async () => {
    const matchId = '66666666-6666-4666-8666-666666666666';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'trivia',
      roomId: 'room-trivia-multi-1',
      gameId: '10000000-0000-0000-0000-000000000006',
      players: [
        { id: user1.id, displayName: user1.displayName, seat: 0 },
        { id: user2.id, displayName: user2.displayName, seat: 1 },
      ],
    });

    socket1.emit('room:join', { roomId: matchId });
    socket2.emit('room:join', { roomId: matchId });

    // Request resync to inspect initial public state
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const triviaState = await new Promise<any>((resolve) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket1.once('match:resync_state', (data: any) => resolve(data.fullState));
      socket1.emit('match:resync', { matchId });
    });

    // Verify Information Protection Invariant: correct option MUST be null in answering phase
    expect(triviaState.phase).toBe('ANSWERING');
    expect(triviaState.currentQuestion.correctOptionIndex).toBeNull();
  });
});
