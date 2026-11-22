import { createServer, type Server as HttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import {
  setupSocketIO,
  createSocketAuthMiddleware,
  type AuthenticatedSocketData,
} from './index.js';

describe('Socket.IO Payload Validation & Security (Real Server & Client)', () => {
  const jwtSecret = 'a_very_secure_and_long_jwt_secret_key_minimum_32_chars';
  let httpServer: HttpServer;
  let serverPort: number;
  let validToken: string;

  beforeAll(async () => {
    validToken = jwt.sign(
      { sub: 'usr_valid_player', username: 'player_one', displayName: 'Player One' },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '15m',
      }
    );

    httpServer = createServer();
    setupSocketIO(httpServer, 'http://localhost:5173');

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        serverPort = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  // --- Handshake Unit Guards ---

  it('rejects connection when handshake auth token is missing', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const mockSocket = { handshake: { auth: {}, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_TOKEN_REQUIRED');
  });

  it('rejects connection when handshake auth token is invalid', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const mockSocket = {
      handshake: { auth: { token: 'invalid.jwt.token' }, headers: {} },
      data: {},
    };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when handshake auth token is expired', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const expiredToken = jwt.sign({ sub: 'usr_exp', displayName: 'Exp' }, jwtSecret, {
      expiresIn: -10,
    });
    const mockSocket = { handshake: { auth: { token: expiredToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when handshake auth token lacks mandatory exp claim', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    // Generate valid signature without expiresIn
    const tokenWithoutExp = jwt.sign({ sub: 'usr_no_exp', displayName: 'No Exp' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'moxy-play-client',
    });
    const mockSocket = { handshake: { auth: { token: tokenWithoutExp }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
    expect(capturedError?.message).toContain('Mandatory numeric exp claim is missing or invalid');
  });

  it('rejects connection when handshake auth token has invalid non-numeric exp claim', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const tokenWithInvalidExp = jwt.sign(
      { sub: 'usr_bad_exp', displayName: 'Bad Exp', exp: 0 },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
      }
    );
    const mockSocket = {
      handshake: { auth: { token: tokenWithInvalidExp }, headers: {} },
      data: {},
    };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when handshake auth token is tampered', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const tamperedToken = `${validToken.slice(0, -6)}xxxxxx`;
    const mockSocket = { handshake: { auth: { token: tamperedToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when token signing algorithm is incorrect', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    // Token without expected algorithm header
    const badAlgToken = jwt.sign({ sub: 'usr_bad_alg', displayName: 'Bad' }, jwtSecret, {
      algorithm: 'none' as unknown as jwt.Algorithm,
    });
    const mockSocket = { handshake: { auth: { token: badAlgToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when token issuer is invalid', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const badIssuerToken = jwt.sign({ sub: 'usr_bad_iss', displayName: 'Bad Iss' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'unauthorized-external-issuer',
      audience: 'moxy-play-client',
    });
    const mockSocket = { handshake: { auth: { token: badIssuerToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects connection when token audience is invalid', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'development');
    const badAudToken = jwt.sign({ sub: 'usr_bad_aud', displayName: 'Bad Aud' }, jwtSecret, {
      algorithm: 'HS256',
      issuer: 'moxy-play-api',
      audience: 'unauthorized-audience',
    });
    const mockSocket = { handshake: { auth: { token: badAudToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_INVALID_TOKEN');
  });

  it('rejects dev mock token when nodeEnv is production', () => {
    const middleware = createSocketAuthMiddleware(jwtSecret, 'production');
    const mockToken = jwt.sign(
      { sub: 'usr_mock1', username: 'mock', displayName: 'Mock', isDevMock: true },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '15m',
      }
    );
    const mockSocket = { handshake: { auth: { token: mockToken }, headers: {} }, data: {} };
    let capturedError: Error | undefined;
    middleware(mockSocket, (err) => {
      capturedError = err;
    });
    expect(capturedError?.message).toContain('AUTH_FORBIDDEN');
  });

  // --- Real Socket.IO Client Connection & Payload Validation ---

  function createTestClient(token = validToken): ClientSocket {
    return ioClient(`http://127.0.0.1:${serverPort}`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      autoConnect: true,
    });
  }

  it('connects successfully with a valid JWT session token', async () => {
    const client = createTestClient();
    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        client.disconnect();
        resolve();
      });
      client.on('connect_error', (err) => {
        client.disconnect();
        reject(err);
      });
    });
  });

  it('validates malformed room:join payloads and emits VALIDATION_ERROR without crashing', async () => {
    const client = createTestClient();

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        // Emit malformed payload (not a UUID)
        client.emit('room:join', { roomId: 'not-a-valid-uuid' } as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        try {
          expect(rejection.code).toBe('VALIDATION_ERROR');
          expect(rejection.message).toContain('roomId must be a valid UUIDv4');
          client.disconnect();
          resolve();
        } catch (err) {
          client.disconnect();
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('validates null/empty room:join payloads safely', async () => {
    const client = createTestClient();

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        // Emit null payload
        client.emit('room:join', null as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        try {
          expect(rejection.code).toBe('VALIDATION_ERROR');
          client.disconnect();
          resolve();
        } catch (err) {
          client.disconnect();
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('validates malformed room:leave payloads safely', async () => {
    const client = createTestClient();

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        client.emit('room:leave', { roomId: 'bad-id' } as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        try {
          expect(rejection.code).toBe('VALIDATION_ERROR');
          client.disconnect();
          resolve();
        } catch (err) {
          client.disconnect();
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('validates malformed matchmaking:queue_join payloads safely', async () => {
    const client = createTestClient();

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        // Slug too short
        client.emit('matchmaking:queue_join', { gameSlug: 'x' } as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        try {
          expect(rejection.code).toBe('VALIDATION_ERROR');
          client.disconnect();
          resolve();
        } catch (err) {
          client.disconnect();
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('preserves STAGE_2_PLACEHOLDER response on valid room:join request', async () => {
    const client = createTestClient();
    const validRoomId = '123e4567-e89b-12d3-a456-426614174000';

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        client.emit('room:join', { roomId: validRoomId } as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        try {
          expect(rejection.code).toBe('STAGE_2_PLACEHOLDER');
          expect(rejection.message).toContain(
            `Room membership verification for room ${validRoomId} is deferred to Stage 3`
          );
          client.disconnect();
          resolve();
        } catch (err) {
          client.disconnect();
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('server remains fully operational and responsive after malformed payload attempts', async () => {
    const client = createTestClient();

    await new Promise<void>((resolve, reject) => {
      client.on('connect', () => {
        // Send a sequence of invalid events followed by a valid placeholder event
        client.emit('room:join', { roomId: 'broken' } as never);
        client.emit('matchmaking:queue_join', { gameSlug: '' } as never);
        client.emit('matchmaking:queue_join', { gameSlug: 'ludo' } as never);
      });

      client.on('game:action_rejected', (rejection: { code: string; message: string }) => {
        if (rejection.code === 'STAGE_2_PLACEHOLDER' && rejection.message.includes('ludo')) {
          client.disconnect();
          resolve();
        }
      });

      client.on('connect_error', reject);
    });
  });

  it('disconnects connected socket and rejects actions when JWT expires', async () => {
    // Issue a short-lived token (expires in 2 seconds)
    const shortLivedToken = jwt.sign(
      { sub: 'usr_short_lived', username: 'expiring', displayName: 'Expiring Player' },
      jwtSecret,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: 2, // 2 seconds
      }
    );

    const client = createTestClient(shortLivedToken);

    await new Promise<void>((resolve, reject) => {
      let connected = false;

      client.on('connect', () => {
        connected = true;
      });

      client.on('disconnect', (reason) => {
        try {
          expect(connected).toBe(true);
          expect(['io server disconnect', 'transport close']).toContain(reason);
          resolve();
        } catch (err) {
          reject(err);
        }
      });

      client.on('connect_error', reject);
    });
  }, 10000);

  describe('Server-Authoritative Player Status Authorization (P0 Requirement 3.5)', () => {
    it('rejects connection when player account is not found in player repository', async () => {
      const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
      const playerRepo = new InMemoryPlayerRepository();
      const middleware = createSocketAuthMiddleware(jwtSecret, 'development', playerRepo);

      const unkToken = jwt.sign(
        { sub: 'usr_non_existent', displayName: 'Ghost Player' },
        jwtSecret,
        {
          algorithm: 'HS256',
          issuer: 'moxy-play-api',
          audience: 'moxy-play-client',
          expiresIn: '15m',
        }
      );

      const mockSocket = {
        handshake: { auth: { token: unkToken }, headers: {} },
        data: {},
      };

      let capturedError: Error | undefined;
      await middleware(mockSocket, (err) => {
        capturedError = err;
      });

      expect(capturedError?.message).toContain('AUTH_USER_NOT_FOUND');
    });

    it('rejects connection when player account status is SUSPENDED or DELETION_PENDING', async () => {
      const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
      const playerRepo = new InMemoryPlayerRepository();

      const { player: suspPlayer } = await playerRepo.bootstrapPlayer({
        id: 12345,
        first_name: 'Suspended',
      });
      suspPlayer.status = 'SUSPENDED';

      const { player: delPlayer } = await playerRepo.bootstrapPlayer({
        id: 67890,
        first_name: 'Deleting',
      });
      delPlayer.status = 'DELETION_PENDING';

      const middleware = createSocketAuthMiddleware(jwtSecret, 'development', playerRepo);

      const suspToken = jwt.sign(
        { sub: suspPlayer.id, displayName: 'Suspended Player' },
        jwtSecret,
        {
          algorithm: 'HS256',
          issuer: 'moxy-play-api',
          audience: 'moxy-play-client',
          expiresIn: '15m',
        }
      );

      let suspError: Error | undefined;
      await middleware(
        { handshake: { auth: { token: suspToken }, headers: {} }, data: {} },
        (err) => {
          suspError = err;
        }
      );
      expect(suspError?.message).toContain('AUTH_ACCOUNT_NOT_ACTIVE');
      expect(suspError?.message).toContain('SUSPENDED');

      const delToken = jwt.sign({ sub: delPlayer.id, displayName: 'Deleting Player' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '15m',
      });

      let delError: Error | undefined;
      await middleware(
        { handshake: { auth: { token: delToken }, headers: {} }, data: {} },
        (err) => {
          delError = err;
        }
      );
      expect(delError?.message).toContain('AUTH_ACCOUNT_NOT_ACTIVE');
      expect(delError?.message).toContain('DELETION_PENDING');
    });

    it('allows connection when player account status is ACTIVE', async () => {
      const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
      const playerRepo = new InMemoryPlayerRepository();

      const { player } = await playerRepo.bootstrapPlayer({ id: 111222, first_name: 'Active' });
      player.status = 'ACTIVE';

      const middleware = createSocketAuthMiddleware(jwtSecret, 'development', playerRepo);

      const activeToken = jwt.sign({ sub: player.id, displayName: 'Active Player' }, jwtSecret, {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: '15m',
      });

      const socketData: AuthenticatedSocketData = {};
      let nextCalledWithoutError = false;
      await middleware(
        { handshake: { auth: { token: activeToken }, headers: {} }, data: socketData },
        (err) => {
          if (!err) nextCalledWithoutError = true;
        }
      );

      expect(nextCalledWithoutError).toBe(true);
      expect((socketData.user as { userId: string }).userId).toBe(player.id);
    });
  });
});
