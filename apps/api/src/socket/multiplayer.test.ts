import { createServer, type Server as HttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import {
  InMemoryPlayerRepository,
  InMemoryRoomRepository,
  ACTIVE_TERMS_POLICY_VERSION,
} from '@moxy-play/shared';
import { setupSocketIO } from './index.js';
import { InMemoryMatchmakingService } from '../services/matchmaking.js';
import { InMemoryPresenceService } from '../services/presence.js';

describe('Stage 4 Real-Time Socket Coordination (Rooms, Matchmaking & Ready-Check)', () => {
  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  let httpServer: HttpServer;
  let serverPort: number;

  let playerRepo: InMemoryPlayerRepository;
  let roomRepo: InMemoryRoomRepository;
  let matchmakingService: InMemoryMatchmakingService;
  let presenceService: InMemoryPresenceService;

  let tokenPlayer1: string;
  let tokenPlayer2: string;
  let p1Id: string;
  let p2Id: string;

  beforeAll(async () => {
    playerRepo = new InMemoryPlayerRepository();
    roomRepo = new InMemoryRoomRepository();
    matchmakingService = new InMemoryMatchmakingService();
    presenceService = new InMemoryPresenceService();

    // Create 2 active players
    const { player: p1 } = await playerRepo.bootstrapPlayer({
      id: 11001,
      first_name: 'Player One',
    });
    await playerRepo.acceptTerms(p1.id, ACTIVE_TERMS_POLICY_VERSION);
    p1Id = p1.id;

    const { player: p2 } = await playerRepo.bootstrapPlayer({
      id: 11002,
      first_name: 'Player Two',
    });
    await playerRepo.acceptTerms(p2.id, ACTIVE_TERMS_POLICY_VERSION);
    p2Id = p2.id;

    tokenPlayer1 = jwt.sign(
      { sub: p1Id, username: 'player_one', displayName: 'Player One' },
      jwtSecret,
      { algorithm: 'HS256', issuer: 'moxy-play-api', audience: 'moxy-play-client', expiresIn: '1h' }
    );

    tokenPlayer2 = jwt.sign(
      { sub: p2Id, username: 'player_two', displayName: 'Player Two' },
      jwtSecret,
      { algorithm: 'HS256', issuer: 'moxy-play-api', audience: 'moxy-play-client', expiresIn: '1h' }
    );

    httpServer = createServer();
    setupSocketIO(httpServer, 'http://localhost:5173', {
      playerRepo,
      roomRepo,
      matchmakingService,
      presenceService,
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        serverPort = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    matchmakingService.clear();
    presenceService.clear();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  function createClient(token: string): ClientSocket {
    return ioClient(`http://127.0.0.1:${serverPort}`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
  }

  it('broadcasts room:state_updated to all room occupants when a new player joins via socket', async () => {
    // 1. Host creates a room
    const createRes = await roomRepo.createRoom({
      gameId: '10000000-0000-0000-0000-000000000001',
      hostUserId: p1Id,
      visibility: 'PUBLIC',
      maxPlayers: 2,
    });
    const roomId = createRes.room.id;

    const hostClient = createClient(tokenPlayer1);
    const joinerClient = createClient(tokenPlayer2);

    await new Promise<void>((resolve, reject) => {
      let hostJoined = false;

      hostClient.on('connect', () => {
        hostClient.emit('room:join', { roomId });
      });

      hostClient.on(
        'room:state_updated',
        (data: { roomId: string; players: unknown[]; status: string }) => {
          if (!hostJoined && data.players.length === 1) {
            hostJoined = true;
            // Now joiner connects and joins
            joinerClient.emit('room:join', { roomId });
          } else if (data.players.length === 2) {
            // Host receives state update showing both players!
            expect(data.status).toBe('READY');
            expect(data.players).toHaveLength(2);
            hostClient.disconnect();
            joinerClient.disconnect();
            resolve();
          }
        }
      );

      hostClient.on('connect_error', reject);
      joinerClient.on('connect_error', reject);
    });
  });

  it('manages 5-second matchmaking ready-check lifecycle across multiple clients', async () => {
    const client1 = createClient(tokenPlayer1);
    const client2 = createClient(tokenPlayer2);

    let matchIdReceived: string | null = null;

    await new Promise<void>((resolve, reject) => {
      let c1Matched = false;
      let c2Matched = false;

      const checkBothMatched = () => {
        if (c1Matched && c2Matched && matchIdReceived) {
          // Both confirm ready
          client1.emit('matchmaking:ready_confirm', { matchId: matchIdReceived });
          client2.emit('matchmaking:ready_confirm', { matchId: matchIdReceived });
        }
      };

      client1.on('connect', () => {
        client1.emit('matchmaking:queue_join', { gameSlug: 'xo' });
      });

      client2.on('connect', () => {
        client2.emit('matchmaking:queue_join', { gameSlug: 'xo' });
      });

      client1.on('matchmaking:match_found', (data: { matchId: string; deadlineMs: number }) => {
        matchIdReceived = data.matchId;
        expect(data.deadlineMs).toBeGreaterThan(Date.now());
        c1Matched = true;
        checkBothMatched();
      });

      client2.on('matchmaking:match_found', () => {
        c2Matched = true;
        checkBothMatched();
      });

      // When both confirmed, room:state_updated is emitted to players
      client1.on('room:state_updated', (data: { status: string; players: unknown[] }) => {
        expect(data.status).toBe('READY');
        expect(data.players).toHaveLength(2);
        client1.disconnect();
        client2.disconnect();
        resolve();
      });

      client1.on('connect_error', reject);
      client2.on('connect_error', reject);
    });
  });

  it('cancels ready check when a matched player declines', async () => {
    const client1 = createClient(tokenPlayer1);
    const client2 = createClient(tokenPlayer2);

    await new Promise<void>((resolve, reject) => {
      client1.on('connect', () => {
        client1.emit('matchmaking:queue_join', { gameSlug: 'chess' });
      });

      client2.on('connect', () => {
        client2.emit('matchmaking:queue_join', { gameSlug: 'chess' });
      });

      client1.on('matchmaking:match_found', (data: { matchId: string }) => {
        // Player 1 declines the match
        client1.emit('matchmaking:ready_decline', { matchId: data.matchId });
      });

      client2.on('matchmaking:ready_check_cancelled', (data: { reason: string }) => {
        expect(data.reason).toBe('DECLINED');
        client1.disconnect();
        client2.disconnect();
        resolve();
      });

      client1.on('connect_error', reject);
      client2.on('connect_error', reject);
    });
  });
});
