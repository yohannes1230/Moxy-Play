import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  IPlayerRepository,
  IRoomRepository,
} from '@moxy-play/shared';
import {
  joinRoomSchema,
  leaveRoomSchema,
  matchmakingQueueSchema,
  clientActionEnvelopeSchema,
  readyConfirmSchema,
  readyDeclineSchema,
} from '@moxy-play/validation';
import { type IMatchmakingService } from '../services/matchmaking.js';
import { type IPresenceService, InMemoryPresenceService } from '../services/presence.js';
import { xoCoordinator } from './xoCoordinator.js';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import { type XOAction, xoEngine } from '@moxy-play/game-engine';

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

export interface SetupSocketOptions {
  playerRepo?: IPlayerRepository;
  roomRepo?: IRoomRepository;
  matchmakingService?: IMatchmakingService;
  presenceService?: IPresenceService;
  multiGameCoordinator?: MultiGameMatchCoordinator;
}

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
  optionsOrPlayerRepo?: IPlayerRepository | SetupSocketOptions
): SocketIOServer<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  AuthenticatedSocketData
> {
  const env = loadEnv();

  const options: SetupSocketOptions =
    optionsOrPlayerRepo && 'findById' in optionsOrPlayerRepo
      ? { playerRepo: optionsOrPlayerRepo }
      : (optionsOrPlayerRepo as SetupSocketOptions) || {};

  const playerRepo = options.playerRepo;
  const roomRepo = options.roomRepo;
  const matchmakingService = options.matchmakingService;
  const presenceService = options.presenceService || new InMemoryPresenceService();
  const multiGameCoordinator = options.multiGameCoordinator || new MultiGameMatchCoordinator();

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

  // Hook matchmaking timeout notifications to emit cancel events to sockets
  if (matchmakingService) {
    matchmakingService.setReadyCheckTimeoutHandler((session) => {
      for (const player of session.players) {
        io.to(`user:${player.userId}`).emit('matchmaking:ready_check_cancelled', {
          matchId: session.matchId,
          reason: 'TIMEOUT',
        });
      }
    });
  }

  io.on('connection', (socket) => {
    const user = socket.data.user!;

    // Join private player channel for directed server notifications
    socket.join(`user:${user.userId}`);

    // Register presence
    presenceService.registerConnection(user.userId, socket.id);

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

    // Ensure timer cleanup & presence disconnection on disconnect
    socket.on('disconnect', () => {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      presenceService.registerDisconnection(user.userId, socket.id);
    });

    // 1. Protected Room Join: Validate payload and join room channel
    socket.on('room:join', async (rawPayload) => {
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

        const roomId = parseResult.data.roomId;
        if (!roomId) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: 'roomId is required for socket room:join',
          });
          return;
        }

        if (!roomRepo) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'STAGE_2_PLACEHOLDER',
            message: `Room membership verification for room ${roomId} is deferred to Stage 3.`,
          });
          return;
        }

        const room = await roomRepo.getRoomById(roomId);
        if (!room) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'ROOM_NOT_FOUND',
            message: 'Room not found',
          });
          return;
        }

        // If player is not already in room, attempt joining
        if (!room.players.some((p) => p.userId === user.userId)) {
          const joinResult = await roomRepo.joinRoom({
            roomId,
            userId: user.userId,
          });
          if (!joinResult.success) {
            socket.emit('game:action_rejected', {
              matchId: '',
              actionId: '',
              code: joinResult.error?.code || 'JOIN_FAILED',
              message: joinResult.error?.message || 'Failed to join room',
            });
            return;
          }
        }

        socket.join(`room:${roomId}`);
        const updated = await roomRepo.getRoomById(roomId);
        if (updated) {
          io.to(`room:${roomId}`).emit('room:state_updated', {
            roomId: updated.id,
            roomVersion: updated.roomVersion,
            players: updated.players,
            status: updated.status,
          });
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing room:join',
        });
      }
    });

    // 2. Protected Room Leave: Validate payload, leave channel and broadcast
    socket.on('room:leave', async (rawPayload) => {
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

        const roomId = parseResult.data.roomId;
        socket.leave(`room:${roomId}`);

        if (roomRepo) {
          const leaveRes = await roomRepo.leaveRoom({
            roomId,
            userId: user.userId,
          });
          if (leaveRes.success && leaveRes.room) {
            io.to(`room:${roomId}`).emit('room:state_updated', {
              roomId: leaveRes.room.id,
              roomVersion: leaveRes.room.roomVersion,
              players: leaveRes.room.players,
              status: leaveRes.room.status,
            });
          }
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing room:leave',
        });
      }
    });

    // 3. Matchmaking Queue Join: Add to queue and trigger ready check if matched
    socket.on('matchmaking:queue_join', async (rawPayload) => {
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

        const { gameSlug } = parseResult.data;

        if (!matchmakingService) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'STAGE_2_PLACEHOLDER',
            message: `Matchmaking queue for game ${gameSlug} is deferred to Stage 3.`,
          });
          return;
        }

        const result = await matchmakingService.joinQueue({
          userId: user.userId,
          displayName: user.displayName,
          gameSlug,
        });

        if (!result.queued) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'QUEUE_REJECTED',
            message: result.error || 'Failed to join matchmaking queue',
          });
          return;
        }

        // If match found, initiate 5-second ready check for all matched players
        if (result.match) {
          const match = result.match;
          for (const p of match.players) {
            io.to(`user:${p.userId}`).emit('matchmaking:match_found', {
              matchId: match.matchId,
              deadlineMs: match.deadlineMs,
            });
            io.to(`user:${p.userId}`).emit('matchmaking:ready_check_state', {
              matchId: match.matchId,
              readyPlayers: 0,
              totalPlayers: match.players.length,
            });
          }
        } else {
          const status = await matchmakingService.getQueueStatus(gameSlug);
          socket.emit('matchmaking:queue_status', status);
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing matchmaking:queue_join',
        });
      }
    });

    // 4. Matchmaking Queue Leave
    socket.on('matchmaking:queue_leave', async () => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      if (!matchmakingService) return;

      try {
        const leaveRes = await matchmakingService.leaveQueue({ userId: user.userId });
        if (leaveRes.gameSlug) {
          const status = await matchmakingService.getQueueStatus(leaveRes.gameSlug);
          socket.emit('matchmaking:queue_status', status);
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing matchmaking:queue_leave',
        });
      }
    });

    // 5. Matchmaking Ready Confirm (5-second ready-check response)
    socket.on('matchmaking:ready_confirm', async (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      if (!matchmakingService) return;

      try {
        const parseResult = readyConfirmSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid ready_confirm payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        const { matchId } = parseResult.data;
        const confirmRes = await matchmakingService.confirmReady({
          matchId,
          userId: user.userId,
        });

        if (confirmRes.error || !confirmRes.session) {
          socket.emit('game:action_rejected', {
            matchId,
            actionId: '',
            code: 'CONFIRM_FAILED',
            message: confirmRes.error || 'Ready confirmation failed',
          });
          return;
        }

        const session = confirmRes.session;
        const readyCount = session.players.filter((p) => p.confirmed).length;

        // Broadcast current ready check progress
        for (const p of session.players) {
          io.to(`user:${p.userId}`).emit('matchmaking:ready_check_state', {
            matchId,
            readyPlayers: readyCount,
            totalPlayers: session.players.length,
          });
        }

        // If all players confirmed, create room and transition to ready state
        if (confirmRes.allReady) {
          if (roomRepo) {
            const host = session.players[0]!;
            const createRes = await roomRepo.createRoom({
              gameId: '10000000-0000-0000-0000-000000000001',
              hostUserId: host.userId,
              visibility: 'PUBLIC',
              maxPlayers: session.players.length,
            });

            // Join the other players
            for (let i = 1; i < session.players.length; i++) {
              await roomRepo.joinRoom({
                roomId: createRes.room.id,
                userId: session.players[i]!.userId,
              });
            }

            const finalRoom = await roomRepo.getRoomById(createRes.room.id);
            if (finalRoom) {
              for (const p of session.players) {
                io.to(`user:${p.userId}`).emit('room:state_updated', {
                  roomId: finalRoom.id,
                  roomVersion: finalRoom.roomVersion,
                  players: finalRoom.players,
                  status: finalRoom.status,
                });
              }
            }
          }
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing ready_confirm',
        });
      }
    });

    // 6. Matchmaking Ready Decline
    socket.on('matchmaking:ready_decline', async (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      if (!matchmakingService) return;

      try {
        const parseResult = readyDeclineSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid ready_decline payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        const { matchId } = parseResult.data;
        const declineRes = await matchmakingService.declineReady({
          matchId,
          userId: user.userId,
        });

        if (declineRes.session) {
          for (const p of declineRes.session.players) {
            io.to(`user:${p.userId}`).emit('matchmaking:ready_check_cancelled', {
              matchId,
              reason: 'DECLINED',
            });
          }
        }
      } catch (err) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Error processing ready_decline',
        });
      }
    });

    // 7. Match Resync Gateway
    socket.on('match:resync', (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      const p = rawPayload as { matchId?: string; lastKnownVersion?: number };
      const matchId = p?.matchId || '';

      const multiMatch = multiGameCoordinator.getMatch(matchId);
      if (multiMatch) {
        const publicState = multiGameCoordinator.getPublicState(matchId, user.userId);
        socket.emit('match:resync_state', {
          matchId,
          stateVersion: multiMatch.state.stateVersion,
          fullState: publicState,
        });
        return;
      }

      const xoMatch = xoCoordinator.getMatch(matchId);
      if (xoMatch) {
        const publicState = xoEngine.getPublicState(xoMatch, user.userId);
        socket.emit('match:resync_state', {
          matchId,
          stateVersion: xoMatch.stateVersion,
          fullState: publicState,
        });
        return;
      }

      socket.emit('match:resync_state', {
        matchId,
        stateVersion: p?.lastKnownVersion || 0,
        fullState: {},
      });
    });

    // 8. Game Action Gateway (Multi-Game & XO Pure Engines)
    socket.on('game:action', async (rawEnvelope) => {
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

        // Multi-Game Match Coordination (Ludo, Chess, Connect 4, RPS, Trivia, XO)
        const multiMatch = multiGameCoordinator.getMatch(parseResult.data.matchId);
        if (multiMatch) {
          const actionResult = await multiGameCoordinator.handleAction({
            matchId: parseResult.data.matchId,
            actorUserId: user.userId,
            actionId: parseResult.data.actionId,
            expectedVersion: parseResult.data.expectedVersion,
            action: parseResult.data.action,
          });

          if (actionResult.success && actionResult.state) {
            socket.emit('game:action_accepted', {
              matchId: parseResult.data.matchId,
              actionId: parseResult.data.actionId,
              newVersion: actionResult.state.stateVersion,
            });

            io.to(`room:${parseResult.data.matchId}`).emit('game:state_updated', {
              matchId: parseResult.data.matchId,
              stateVersion: actionResult.state.stateVersion,
              publicState: actionResult.publicState,
            });

            // Also emit directly to participating players via user channel
            for (const p of multiMatch.players) {
              const playerMaskedState = multiGameCoordinator.getPublicState(
                parseResult.data.matchId,
                p.id
              );
              io.to(`user:${p.id}`).emit('game:state_updated', {
                matchId: parseResult.data.matchId,
                stateVersion: actionResult.state.stateVersion,
                publicState: playerMaskedState,
              });
            }

            if (actionResult.state.status === 'COMPLETED') {
              io.to(`room:${parseResult.data.matchId}`).emit('game:completed', {
                matchId: parseResult.data.matchId,
                result: actionResult.outcome || actionResult.state.outcome,
                finalState: actionResult.publicState,
              });
              for (const p of multiMatch.players) {
                const playerMaskedState = multiGameCoordinator.getPublicState(
                  parseResult.data.matchId,
                  p.id
                );
                io.to(`user:${p.id}`).emit('game:completed', {
                  matchId: parseResult.data.matchId,
                  result: actionResult.outcome || actionResult.state.outcome,
                  finalState: playerMaskedState,
                });
              }
            }
            return;
          }

          socket.emit('game:action_rejected', {
            matchId: parseResult.data.matchId,
            actionId: parseResult.data.actionId,
            code: actionResult.errorCode || 'INVALID_ACTION',
            message: actionResult.errorMessage || 'Invalid action',
          });
          return;
        }

        // Dedicated XO Coordinator Fallback
        const activeMatch = xoCoordinator.getMatch(parseResult.data.matchId);
        if (activeMatch) {
          const actionResult = await xoCoordinator.handleAction({
            matchId: parseResult.data.matchId,
            actorUserId: user.userId,
            actionId: parseResult.data.actionId,
            expectedVersion: parseResult.data.expectedVersion,
            action: parseResult.data.action as unknown as XOAction,
          });

          if (actionResult.success && actionResult.state) {
            socket.emit('game:action_accepted', {
              matchId: parseResult.data.matchId,
              actionId: parseResult.data.actionId,
              newVersion: actionResult.state.stateVersion,
            });

            io.to(`room:${parseResult.data.matchId}`).emit('game:state_updated', {
              matchId: parseResult.data.matchId,
              stateVersion: actionResult.state.stateVersion,
              publicState: actionResult.publicState,
            });

            if (actionResult.state.status === 'COMPLETED') {
              io.to(`room:${parseResult.data.matchId}`).emit('game:completed', {
                matchId: parseResult.data.matchId,
                result: actionResult.state.outcome,
                finalState: actionResult.publicState,
              });
            }
            return;
          }

          socket.emit('game:action_rejected', {
            matchId: parseResult.data.matchId,
            actionId: parseResult.data.actionId,
            code: actionResult.errorCode || 'INVALID_ACTION',
            message: actionResult.errorMessage || 'Invalid action',
          });
          return;
        }

        socket.emit('game:action_rejected', {
          matchId: parseResult.data.matchId,
          actionId: parseResult.data.actionId,
          code: 'MATCH_NOT_FOUND',
          message: `Active game match ${parseResult.data.matchId} was not found.`,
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
