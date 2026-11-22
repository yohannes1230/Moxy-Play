import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  IPlayerRepository,
} from '@moxy-play/shared';
import {
  joinRoomSchema,
  leaveRoomSchema,
  matchmakingQueueSchema,
  clientActionEnvelopeSchema,
} from '@moxy-play/validation';

export interface AuthenticatedSocketData {
  user?: {
    userId: string;
    username?: string;
    displayName: string;
    status?: string;
    isDevMock?: boolean;
  };
  tokenExpiresAtMs?: number;
}

export type MoxySocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  AuthenticatedSocketData
>;

export function createSocketAuthMiddleware(
  jwtSecret: string,
  nodeEnv: string,
  playerRepo?: IPlayerRepository
) {
  return async (
    socket: {
      handshake: { auth?: { token?: string }; headers?: { authorization?: string } };
      data: AuthenticatedSocketData;
    },
    next: (err?: Error) => void
  ) => {
    const rawToken =
      socket.handshake.auth?.token ||
      (socket.handshake.headers?.authorization?.startsWith('Bearer ')
        ? socket.handshake.headers.authorization.slice(7)
        : null);

    if (!rawToken) {
      return next(
        new Error(
          'AUTH_TOKEN_REQUIRED: A valid session JWT must be provided in handshake.auth.token'
        )
      );
    }

    try {
      const decoded = jwt.verify(rawToken, jwtSecret, {
        algorithms: ['HS256'],
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
      }) as {
        sub: string;
        username?: string;
        displayName: string;
        status?: string;
        isDevMock?: boolean;
        exp?: number;
      };

      // Security Check: Reject mock auth tokens in production
      if (nodeEnv === 'production' && decoded.isDevMock) {
        return next(
          new Error('AUTH_FORBIDDEN: Dev mock tokens are strictly forbidden in production')
        );
      }

      // Security Check: Mandatory numeric exp claim is required
      if (typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp) || decoded.exp <= 0) {
        return next(
          new Error('AUTH_INVALID_TOKEN: Mandatory numeric exp claim is missing or invalid')
        );
      }

      const expiresAtMs = decoded.exp * 1000;
      if (expiresAtMs <= Date.now()) {
        return next(new Error('AUTH_INVALID_TOKEN: Session JWT has already expired'));
      }

      // Server-Authoritative Account Status Verification (P0 Requirement 3.5)
      let playerStatus = decoded.status || 'ACTIVE';
      if (playerRepo) {
        const player = await playerRepo.findById(decoded.sub);
        if (!player) {
          return next(
            new Error('AUTH_USER_NOT_FOUND: Player account associated with token was not found')
          );
        }
        if (player.status !== 'ACTIVE') {
          return next(
            new Error(
              `AUTH_ACCOUNT_NOT_ACTIVE: Only active players may connect to real-time multiplayer services (current status: ${player.status})`
            )
          );
        }
        playerStatus = player.status;
      }

      socket.data.user = {
        userId: decoded.sub,
        username: decoded.username,
        displayName: decoded.displayName,
        status: playerStatus,
        isDevMock: decoded.isDevMock,
      };

      socket.data.tokenExpiresAtMs = expiresAtMs;

      next();
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Session JWT verification failed';
      return next(new Error(`AUTH_INVALID_TOKEN: ${detail}`));
    }
  };
}

export function setupSocketIO(
  httpServer: HttpServer,
  corsOrigin: string,
  playerRepo?: IPlayerRepository
): SocketIOServer<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  AuthenticatedSocketData
> {
  const env = loadEnv();

  // Harden CORS: forbid wildcard in production
  const origins = corsOrigin === '*' ? false : corsOrigin.split(',').map((o) => o.trim());

  const io = new SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    AuthenticatedSocketData
  >(httpServer, {
    cors: {
      origin: origins,
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 2000,
    pingTimeout: 5000,
  });

  // Authentication Middleware: Verify JWT session and player status before granting socket access
  io.use(createSocketAuthMiddleware(env.JWT_SECRET, env.NODE_ENV, playerRepo));

  io.on('connection', (socket) => {
    // Session Expiration Guard: Sockets must not remain authorized indefinitely
    const isTokenExpired = () => {
      return Boolean(socket.data.tokenExpiresAtMs && Date.now() >= socket.data.tokenExpiresAtMs);
    };

    const handleExpiredSession = () => {
      socket.emit('game:action_rejected', {
        matchId: '',
        actionId: '',
        code: 'UNAUTHORIZED',
        message: 'Session token has expired. Reauthentication required.',
      });
      socket.disconnect(true);
    };

    // If token already expired upon connection, terminate immediately
    if (isTokenExpired()) {
      handleExpiredSession();
      return;
    }

    // Schedule disconnect at token expiration deadline
    let expiryTimer: NodeJS.Timeout | null = null;
    if (socket.data.tokenExpiresAtMs) {
      const remainingMs = Math.max(1, socket.data.tokenExpiresAtMs - Date.now());
      expiryTimer = setTimeout(() => {
        handleExpiredSession();
      }, remainingMs);
    }

    // Ensure timer cleanup on disconnect to avoid resource leaks
    socket.on('disconnect', () => {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
    });

    // 1. Protected Room Join: Validate payload and guard unverified membership
    socket.on('room:join', (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      try {
        const parseResult = joinRoomSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid room:join payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        if (!socket.data.user) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'UNAUTHORIZED',
            message: 'Authentication required to join game rooms',
          });
          return;
        }

        // Stage 2 Security Enforcement:
        // Verified membership check and room concurrency resolution activate in Stage 3.
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'STAGE_2_PLACEHOLDER',
          message: `Room membership verification for room ${parseResult.data.roomId} is deferred to Stage 3.`,
        });
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing room:join',
        });
      }
    });

    // 2. Protected Room Leave: Validate payload
    socket.on('room:leave', (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      try {
        const parseResult = leaveRoomSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid room:leave payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        socket.leave(`room:${parseResult.data.roomId}`);
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing room:leave',
        });
      }
    });

    // 3. Matchmaking Queue Join: Validate payload and guard unverified pairing
    socket.on('matchmaking:queue_join', (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      try {
        const parseResult = matchmakingQueueSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid matchmaking:queue_join payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        if (!socket.data.user) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'UNAUTHORIZED',
            message: 'Authentication required for matchmaking',
          });
          return;
        }

        // Stage 2 Security Enforcement:
        // Redis atomic queue reservations and 5s ready check activate in Stage 3.
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'STAGE_2_PLACEHOLDER',
          message: `Matchmaking queue for game ${parseResult.data.gameSlug} is deferred to Stage 3.`,
        });
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing matchmaking:queue_join',
        });
      }
    });

    // 4. Game Action Gateway: Validate action envelope and guard unverified reducers
    socket.on('game:action', (rawEnvelope) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      try {
        const parseResult = clientActionEnvelopeSchema.safeParse(rawEnvelope);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: (rawEnvelope as { matchId?: string })?.matchId ?? '',
            actionId: (rawEnvelope as { actionId?: string })?.actionId ?? '',
            code: 'VALIDATION_ERROR',
            message: `Invalid game:action payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        if (!socket.data.user) {
          socket.emit('game:action_rejected', {
            matchId: parseResult.data.matchId,
            actionId: parseResult.data.actionId,
            code: 'UNAUTHORIZED',
            message: 'Authentication required to dispatch game actions',
          });
          return;
        }

        // Stage 2 Security Enforcement:
        // Pure game engines (XO, Ludo, Chess, etc.) activate in Stages 5 & 6.
        socket.emit('game:action_rejected', {
          matchId: parseResult.data.matchId,
          actionId: parseResult.data.actionId,
          code: 'STAGE_2_PLACEHOLDER',
          message: 'Game action processing is deferred to Stage 5 engine implementation.',
        });
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: (rawEnvelope as { matchId?: string })?.matchId ?? '',
          actionId: (rawEnvelope as { actionId?: string })?.actionId ?? '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing game:action',
        });
      }
    });
  });

  return io;
}
