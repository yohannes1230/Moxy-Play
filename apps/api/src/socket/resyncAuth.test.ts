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
import type { RPSPublicState, TriviaPublicState } from '@moxy-play/game-engine';

describe('Match Resynchronization Authorization & Information Masking Gateway', () => {
  let server: ReturnType<typeof createServer>;
  let port: number;
  let socket1: ClientSocket;
  let socket2: ClientSocket;
  let socketOutsider: ClientSocket;

  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  const playerRepo = new InMemoryPlayerRepository();
  const roomRepo = new InMemoryRoomRepository();
  const matchRepo = new InMemoryMatchRepository();
  const coordinator = new MultiGameMatchCoordinator(matchRepo);

  const user1 = { id: '', displayName: 'Resync Player 1' };
  const user2 = { id: '', displayName: 'Resync Player 2' };
  const userOutsider = { id: '', displayName: 'Outsider Player 3' };

  beforeAll(async () => {
    const b1 = await playerRepo.bootstrapPlayer({ id: 60001, first_name: 'Resync Player 1' });
    const b2 = await playerRepo.bootstrapPlayer({ id: 60002, first_name: 'Resync Player 2' });
    const b3 = await playerRepo.bootstrapPlayer({ id: 60003, first_name: 'Outsider Player 3' });
    await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);
    await playerRepo.acceptTerms(b3.player.id, ACTIVE_TERMS_POLICY_VERSION);

    user1.id = b1.player.id;
    user2.id = b2.player.id;
    userOutsider.id = b3.player.id;

    server = createServer();
    setupSocketIO(server, 'http://localhost:5173', {
      playerRepo,
      roomRepo,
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

    const tokenOutsider = jwt.sign(
      { sub: userOutsider.id, displayName: userOutsider.displayName },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '1h',
      }
    );

    socket1 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: token1 },
      transports: ['websocket'],
    });

    socket2 = Client(`http://127.0.0.1:${port}`, {
      auth: { token: token2 },
      transports: ['websocket'],
    });

    socketOutsider = Client(`http://127.0.0.1:${port}`, {
      auth: { token: tokenOutsider },
      transports: ['websocket'],
    });

    await Promise.all([
      new Promise<void>((resolve) => socket1.on('connect', resolve)),
      new Promise<void>((resolve) => socket2.on('connect', resolve)),
      new Promise<void>((resolve) => socketOutsider.on('connect', resolve)),
    ]);
  });

  afterAll(async () => {
    socket1.disconnect();
    socket2.disconnect();
    socketOutsider.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('authorizes resync for participating players and delivers initial state', async () => {
    const matchId = '30000000-0000-0000-0000-000000000001';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'rps',
      rulesetVersion: 'standard-commit-reveal-v1',
      players: [
        { id: user1.id, seat: 0, displayName: user1.displayName },
        { id: user2.id, seat: 1, displayName: user2.displayName },
      ],
      roomId: 'room-auth-resync-1',
      gameId: '10000000-0000-0000-0000-000000000005',
      startingPlayerSeat: 0,
    });

    const resyncPromise = new Promise<{
      matchId: string;
      stateVersion: number;
      fullState: unknown;
    }>((resolve) => {
      socket1.once('match:resync_state', resolve);
    });

    socket1.emit('match:resync', { matchId, lastKnownVersion: 0 });
    const res = await resyncPromise;

    expect(res.matchId).toBe(matchId);
    expect(res.stateVersion).toBe(0);
    expect(res.fullState).toBeDefined();
  });

  it('rejects resync with MATCH_NOT_FOUND if match does not exist', async () => {
    const unknownMatchId = '00000000-0000-0000-0000-999999999999';

    const rejectedPromise = new Promise<{ code: string; matchId: string }>((resolve) => {
      socket1.once('game:action_rejected', resolve);
    });

    socket1.emit('match:resync', { matchId: unknownMatchId });
    const rejection = await rejectedPromise;

    expect(rejection.matchId).toBe(unknownMatchId);
    expect(rejection.code).toBe('MATCH_NOT_FOUND');
  });

  it('rejects resync with VALIDATION_ERROR when matchId is missing', async () => {
    const rejectedPromise = new Promise<{ code: string }>((resolve) => {
      socket1.once('game:action_rejected', resolve);
    });

    socket1.emit('match:resync', {} as unknown as { matchId: string });
    const rejection = await rejectedPromise;

    expect(rejection.code).toBe('VALIDATION_ERROR');
  });

  it('rejects resync with UNAUTHORIZED_PARTICIPANT when authenticated user is not in the match', async () => {
    const matchId = '30000000-0000-0000-0000-000000000002';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'chess',
      rulesetVersion: 'standard-fide-v1',
      players: [
        { id: user1.id, seat: 0, displayName: user1.displayName },
        { id: user2.id, seat: 1, displayName: user2.displayName },
      ],
      roomId: 'room-auth-resync-2',
      gameId: '10000000-0000-0000-0000-000000000003',
      startingPlayerSeat: 0,
    });

    const rejectedPromise = new Promise<{ code: string; matchId: string }>((resolve) => {
      socketOutsider.once('game:action_rejected', resolve);
    });

    // Outsider socket attempts to inspect user1 and user2's match
    socketOutsider.emit('match:resync', { matchId, lastKnownVersion: 0 });
    const rejection = await rejectedPromise;

    expect(rejection.matchId).toBe(matchId);
    expect(rejection.code).toBe('UNAUTHORIZED_PARTICIPANT');
  });

  it('conceals unrevealed RPS opponent choice during resynchronization', async () => {
    const matchId = '30000000-0000-0000-0000-000000000003';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'rps',
      rulesetVersion: 'standard-commit-reveal-v1',
      players: [
        { id: user1.id, seat: 0, displayName: user1.displayName },
        { id: user2.id, seat: 1, displayName: user2.displayName },
      ],
      roomId: 'room-rps-conceal-3',
      gameId: '10000000-0000-0000-0000-000000000005',
      startingPlayerSeat: 0,
    });

    // Player 1 commits ROCK with hash
    await coordinator.handleAction({
      matchId,
      actorUserId: user1.id,
      actionId: 'rps-commit-p1',
      expectedVersion: 0,
      action: {
        type: 'COMMIT_CHOICE',
        commitmentHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
    });

    // Player 2 resyncs match state
    const resyncPromise = new Promise<{ fullState: RPSPublicState }>((resolve) => {
      socket2.once('match:resync_state', resolve);
    });

    socket2.emit('match:resync', { matchId, lastKnownVersion: 0 });
    const { fullState } = await resyncPromise;

    // Player 1 has committed, but revealedChoice MUST BE null to Player 2
    const p1InState = fullState.players.find((p) => p.playerId === user1.id);
    expect(p1InState?.hasCommitted).toBe(true);
    expect(p1InState?.revealedChoice).toBeNull();
  });

  it('masks correct trivia answer during ANSWERING phase resynchronization', async () => {
    const matchId = '30000000-0000-0000-0000-000000000004';
    await coordinator.startMatch({
      matchId,
      gameSlug: 'trivia',
      rulesetVersion: 'standard-5r-v1',
      players: [
        { id: user1.id, seat: 0, displayName: user1.displayName },
        { id: user2.id, seat: 1, displayName: user2.displayName },
      ],
      roomId: 'room-trivia-mask-4',
      gameId: '10000000-0000-0000-0000-000000000006',
      startingPlayerSeat: 0,
    });

    const resyncPromise = new Promise<{ fullState: TriviaPublicState }>((resolve) => {
      socket1.once('match:resync_state', resolve);
    });

    socket1.emit('match:resync', { matchId, lastKnownVersion: 0 });
    const { fullState } = await resyncPromise;

    expect(fullState.phase).toBe('ANSWERING');
    // Security check: correctOptionIndex MUST be null during answering phase!
    expect(fullState.currentQuestion.correctOptionIndex).toBeNull();
  });
});
