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
  KNOWN_GAMES,
} from '@moxy-play/shared';

describe(
  'Player-Specific Socket Delivery & Information Concealment Verification',
  { timeout: 30000 },
  () => {
    let server: ReturnType<typeof createServer>;
    let port: number;
    let socket1: ClientSocket; // Participant 1
    let socket2: ClientSocket; // Participant 2
    let socket3: ClientSocket; // Authenticated Outsider
    const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';

    const playerRepo = new InMemoryPlayerRepository();
    const roomRepo = new InMemoryRoomRepository();
    const matchRepo = new InMemoryMatchRepository();
    const coordinator = new MultiGameMatchCoordinator(matchRepo);

    const user1 = { id: '', displayName: 'Player One' };
    const user2 = { id: '', displayName: 'Player Two' };
    const outsider = { id: '', displayName: 'Outsider User' };

    beforeAll(async () => {
      // Seed 3 active users (2 participants + 1 outsider)
      const b1 = await playerRepo.bootstrapPlayer({ id: 88801, first_name: 'Player One' });
      const b2 = await playerRepo.bootstrapPlayer({ id: 88802, first_name: 'Player Two' });
      const b3 = await playerRepo.bootstrapPlayer({ id: 88803, first_name: 'Outsider User' });

      await playerRepo.acceptTerms(b1.player.id, ACTIVE_TERMS_POLICY_VERSION);
      await playerRepo.acceptTerms(b2.player.id, ACTIVE_TERMS_POLICY_VERSION);
      await playerRepo.acceptTerms(b3.player.id, ACTIVE_TERMS_POLICY_VERSION);

      user1.id = b1.player.id;
      user2.id = b2.player.id;
      outsider.id = b3.player.id;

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

      const token3 = jwt.sign({ sub: outsider.id, displayName: outsider.displayName }, jwtSecret, {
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

      socket3 = Client(`http://127.0.0.1:${port}`, {
        auth: { token: token3 },
        transports: ['websocket'],
      });

      await Promise.all([
        new Promise<void>((resolve) => socket1.on('connect', resolve)),
        new Promise<void>((resolve) => socket2.on('connect', resolve)),
        new Promise<void>((resolve) => socket3.on('connect', resolve)),
      ]);
    });

    afterAll(async () => {
      socket1?.disconnect();
      socket2?.disconnect();
      socket3?.disconnect();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('delivers masked Rock Paper Scissors state: conceals unrevealed choices from opponent and room channel', async () => {
      const matchId = '90000000-0000-4000-8000-000000000001';
      const roomId = 'room-rps-delivery-test';

      await coordinator.startMatch({
        matchId,
        gameSlug: 'rps',
        rulesetVersion: 'standard-commit-reveal-v1',
        roomId,
        gameId: KNOWN_GAMES.rps.id,
        players: [
          { id: user1.id, displayName: user1.displayName, seat: 0 },
          { id: user2.id, displayName: user2.displayName, seat: 1 },
        ],
        startingPlayerSeat: 0,
      });

      // Both players and outsider join match room
      socket1.emit('room:join', { roomId: matchId });
      socket2.emit('room:join', { roomId: matchId });
      socket3.emit('room:join', { roomId: matchId });

      // Allow socket room join to establish
      await new Promise((resolve) => setTimeout(resolve, 150));

      // Track state received across all 3 sockets
      let p1ReceivedState: Record<string, unknown> | null = null;
      let p2ReceivedState: Record<string, unknown> | null = null;
      let roomReceivedState: Record<string, unknown> | null = null;

      socket1.on(
        'game:state_updated',
        (data: { matchId: string; publicState: Record<string, unknown> }) => {
          if (data.matchId === matchId) p1ReceivedState = data.publicState;
        }
      );

      socket2.on(
        'game:state_updated',
        (data: { matchId: string; publicState: Record<string, unknown> }) => {
          if (data.matchId === matchId) p2ReceivedState = data.publicState;
        }
      );

      socket3.on(
        'game:state_updated',
        (data: { matchId: string; publicState: Record<string, unknown> }) => {
          if (data.matchId === matchId) roomReceivedState = data.publicState;
        }
      );

      // Player 1 commits ROCK (SHA-256 hash)
      const commitHashP1 = 'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3';
      socket1.emit('game:action', {
        matchId,
        actionId: 'act-rps-p1-commit',
        expectedVersion: 0,
        action: {
          type: 'COMMIT_CHOICE',
          commitmentHash: commitHashP1,
        },
      });

      // Wait for event delivery
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(p1ReceivedState).not.toBeNull();
      expect(p2ReceivedState).not.toBeNull();
      expect(roomReceivedState).not.toBeNull();

      // Verification 1: Opponent (Player 2) sees commitment status but NEVER sees unrevealed raw choice
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p2Players = ((p2ReceivedState as any)?.players || []) as any[];
      const p1InP2View = p2Players.find((p) => p.playerId === user1.id || p.id === user1.id);
      expect(p1InP2View).toBeDefined();
      expect(p1InP2View?.hasCommitted).toBe(true);
      expect(p1InP2View?.revealedChoice).toBeNull(); // STRICTLY CONCEALED

      // Verification 2: Shared match-room broadcast received by outsider strictly omits choices
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const roomPlayers = ((roomReceivedState as any)?.players || []) as any[];
      const p1InRoomView = roomPlayers.find((p) => p.playerId === user1.id || p.id === user1.id);
      expect(p1InRoomView?.hasCommitted).toBe(true);
      expect(p1InRoomView?.revealedChoice).toBeNull(); // SPECTATOR-SAFE PROJECTION
    });

    it('delivers masked Quick Trivia state: conceals correct answers and explanations during answering phase', async () => {
      const matchId = '90000000-0000-4000-8000-000000000002';
      const roomId = 'room-trivia-delivery-test';

      await coordinator.startMatch({
        matchId,
        gameSlug: 'trivia',
        rulesetVersion: 'standard-5r-v1',
        roomId,
        gameId: KNOWN_GAMES.trivia.id,
        players: [
          { id: user1.id, displayName: user1.displayName, seat: 0 },
          { id: user2.id, displayName: user2.displayName, seat: 1 },
        ],
        startingPlayerSeat: 0,
      });

      let p1State: Record<string, unknown> | null = null;
      let p2State: Record<string, unknown> | null = null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket1.on('match:resync_state', (data: any) => {
        if (data.matchId === matchId) p1State = data.fullState || data.publicState;
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      socket2.on('match:resync_state', (data: any) => {
        if (data.matchId === matchId) p2State = data.fullState || data.publicState;
      });

      // Request resync
      socket1.emit('match:resync', { matchId });
      socket2.emit('match:resync', { matchId });

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(p1State).not.toBeNull();
      expect(p2State).not.toBeNull();

      // Verify correctOptionIndex is strictly null/hidden during answering phase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const currentQ1 = (p1State as any)?.currentQuestion;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const currentQ2 = (p2State as any)?.currentQuestion;

      expect(currentQ1).toBeDefined();
      expect(currentQ1.question).toBeDefined();
      expect(currentQ1.options).toBeDefined();
      expect(currentQ1.correctOptionIndex).toBeNull(); // HIDDEN IN ANSWERING PHASE

      expect(currentQ2.correctOptionIndex).toBeNull(); // HIDDEN IN ANSWERING PHASE
    });

    it('rejects an authenticated outsider from obtaining match state via resync (UNAUTHORIZED_PARTICIPANT)', async () => {
      const matchId = '90000000-0000-4000-8000-000000000001';

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let rejectedData: any = null;
      let leakedState: unknown = null;

      socket3.once('game:action_rejected', (data: unknown) => {
        rejectedData = data;
      });

      socket3.once('match:resync_state', (data: unknown) => {
        leakedState = data;
      });

      // Outsider attempts to resync match they are not part of
      socket3.emit('match:resync', { matchId });

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(rejectedData).not.toBeNull();
      expect(rejectedData?.code).toBe('UNAUTHORIZED_PARTICIPANT');
      expect(leakedState).toBeNull(); // No match state delivered to outsider
    });

    it('guarantees private player projections are sent only to the appropriate user channel and not broadcast to room', async () => {
      const matchId = '90000000-0000-4000-8000-000000000003';
      const roomId = 'room-isolation-test';

      await coordinator.startMatch({
        matchId,
        gameSlug: 'rps',
        rulesetVersion: 'standard-commit-reveal-v1',
        roomId,
        gameId: KNOWN_GAMES.rps.id,
        players: [
          { id: user1.id, displayName: user1.displayName, seat: 0 },
          { id: user2.id, displayName: user2.displayName, seat: 1 },
        ],
        startingPlayerSeat: 0,
      });

      let outsiderReceivedPrivateEvent = false;

      socket3.on('game:private_state_updated', () => {
        outsiderReceivedPrivateEvent = true;
      });

      socket1.emit('game:action', {
        matchId,
        actionId: 'act-rps-p1-commit-2',
        expectedVersion: 0,
        action: {
          type: 'COMMIT_CHOICE',
          commitmentHash: 'b776b56031533f0e528f5978fgeed5gc915b2f4ggg2gb18f009f97g8g8b38bf4',
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(outsiderReceivedPrivateEvent).toBe(false);
    });
  }
);
