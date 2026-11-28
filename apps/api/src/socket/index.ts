import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import type { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  IPlayerRepository,
  IRoomRepository,
  IMatchRepository,
  IMatchTimerScheduler,
  MatchTimeoutPubSubEvent,
  PlayerRef,
  GameOutcome,
} from '@moxy-play/shared';
import { resolveCanonicalGame, MATCH_EVENTS_CHANNEL } from '@moxy-play/shared';
import {
  joinRoomSchema,
  leaveRoomSchema,
  matchmakingQueueSchema,
  clientActionEnvelopeSchema,
  readyConfirmSchema,
  readyDeclineSchema,
  matchResyncSchema,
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
  matchRepo?: IMatchRepository;
  matchmakingService?: IMatchmakingService;
  presenceService?: IPresenceService;
  multiGameCoordinator?: MultiGameMatchCoordinator;
  timerScheduler?: IMatchTimerScheduler;
  matchEventSubscriber?: Redis;
}

function broadcastMatchStateAndCompletion(
  io: SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    AuthenticatedSocketData
  >,
  multiGameCoordinator: MultiGameMatchCoordinator,
  matchId: string,
  players: readonly PlayerRef[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: any,
  outcome?: GameOutcome | null
): void {
  // Deliver spectator-masked state to shared room channel
  const spectatorState = multiGameCoordinator.getPublicState(matchId, '__spectator__');
  io.to(`room:${matchId}`).emit('game:state_updated', {
    matchId,
    stateVersion: state.stateVersion,
    publicState: spectatorState,
  });

  // Deliver individualized player projections to user private channels
  for (const p of players) {
    const playerMaskedState = multiGameCoordinator.getPublicState(matchId, p.id);
    io.to(`user:${p.id}`).emit('game:state_updated', {
      matchId,
      stateVersion: state.stateVersion,
      publicState: playerMaskedState,
    });
  }

  if (state.status === 'COMPLETED') {
    const spectatorFinal = multiGameCoordinator.getPublicState(matchId, '__spectator__');
    io.to(`room:${matchId}`).emit('game:completed', {
      matchId,
      result: outcome || state.outcome,
      finalState: spectatorFinal,
    });
    for (const p of players) {
      const playerMaskedState = multiGameCoordinator.getPublicState(matchId, p.id);
      io.to(`user:${p.id}`).emit('game:completed', {
        matchId,
        result: outcome || state.outcome,
        finalState: playerMaskedState,
      });
    }
  }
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
  const matchRepo = options.matchRepo;
  const matchmakingService = options.matchmakingService;
  const presenceService = options.presenceService || new InMemoryPresenceService();
  const multiGameCoordinator =
    options.multiGameCoordinator ||
    new MultiGameMatchCoordinator(matchRepo, options.timerScheduler);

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

  // Subscribe to worker-executed match timeout notifications over Redis pub/sub
  if (options.matchEventSubscriber) {
    options.matchEventSubscriber.subscribe(MATCH_EVENTS_CHANNEL).catch((err) => {
      console.error('Failed to subscribe to match events channel:', err);
    });
    options.matchEventSubscriber.on('message', async (channel, message) => {
      if (channel !== MATCH_EVENTS_CHANNEL) return;
      try {
        const parsed = JSON.parse(message) as MatchTimeoutPubSubEvent;
        if (parsed.type === 'TIMEOUT_APPLIED' && parsed.matchId) {
          const reloaded = await multiGameCoordinator.reloadMatchFromRepository(parsed.matchId);
          if (reloaded) {
            broadcastMatchStateAndCompletion(
              io,
              multiGameCoordinator,
              parsed.matchId,
              reloaded.players,
              reloaded.state,
              parsed.outcome ?? reloaded.state.outcome
            );
          }
        } else if (parsed.type === 'MATCH_DISPUTED' && parsed.matchId) {
          const reloaded = await multiGameCoordinator.reloadMatchFromRepository(parsed.matchId);
          const payload = {
            matchId: parsed.matchId,
            actionId: '',
            code: 'MATCH_DISPUTED',
            message: 'Match paused for review due to a timer processing issue.',
          };
          io.to(`room:${parsed.matchId}`).emit('game:action_rejected', payload);
          if (reloaded) {
            for (const p of reloaded.players) {
              io.to(`user:${p.id}`).emit('game:action_rejected', payload);
            }
          }
        }
      } catch (err) {
        console.error('Error handling match pub/sub event:', err);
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

    // Schedule disconnect at token expiration deadline + expiring warning
    let expiryTimer: NodeJS.Timeout | null = null;
    let expiringWarningTimer: NodeJS.Timeout | null = null;
    const scheduleSessionTimers = (expiresAtMs: number) => {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (expiringWarningTimer) clearTimeout(expiringWarningTimer);

      const remainingMs = Math.max(1, expiresAtMs - Date.now());
      expiryTimer = setTimeout(() => {
        handleExpiredSession();
      }, remainingMs);

      const warnDelayMs =
        remainingMs > 60_000 ? remainingMs - 60_000 : Math.max(50, Math.floor(remainingMs * 0.6));
      expiringWarningTimer = setTimeout(() => {
        if (socket.connected) {
          socket.emit('session:expiring', {
            expiresAtMs,
            remainingSeconds: Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000)),
          });
        }
      }, warnDelayMs);
    };

    if (socket.data.tokenExpiresAtMs) {
      scheduleSessionTimers(socket.data.tokenExpiresAtMs);
    }

    // In-band JWT refresh so long-running games never disconnect on token expiry
    socket.on('auth:refresh', async (rawPayload) => {
      try {
        const token =
          rawPayload && typeof rawPayload === 'object' && 'token' in rawPayload
            ? String((rawPayload as { token?: unknown }).token || '')
            : '';
        if (!token) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'AUTH_INVALID_TOKEN',
            message: 'A valid refreshed token is required',
          });
          return;
        }
        const decoded = jwt.verify(token, env.JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: 'moxy-play-api',
          audience: 'moxy-play-client',
        }) as { sub?: string; exp?: number };

        if (
          decoded.sub !== user.userId ||
          typeof decoded.exp !== 'number' ||
          decoded.exp * 1000 <= Date.now()
        ) {
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'AUTH_INVALID_TOKEN',
            message: 'Refreshed token subject or expiration is invalid',
          });
          return;
        }

        const nextExpiresAtMs = decoded.exp * 1000;
        socket.data.tokenExpiresAtMs = nextExpiresAtMs;
        scheduleSessionTimers(nextExpiresAtMs);
        socket.emit('auth:refreshed', { expiresAtMs: nextExpiresAtMs });
      } catch {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'AUTH_INVALID_TOKEN',
          message: 'Failed to verify refreshed session token',
        });
      }
    });

    // Ensure timer cleanup & presence disconnection on disconnect
    socket.on('disconnect', () => {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (expiringWarningTimer) {
        clearTimeout(expiringWarningTimer);
        expiringWarningTimer = null;
      }
      presenceService.registerDisconnection(user.userId, socket.id);
    });

    // 1. Protected Room Join: Validate payload, rate limit, and join room channel
    const roomJoinAttempts: number[] = [];
    socket.on('room:join', async (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      const nowMs = Date.now();
      while (roomJoinAttempts.length > 0 && nowMs - roomJoinAttempts[0]! > 60_000) {
        roomJoinAttempts.shift();
      }
      if (roomJoinAttempts.length >= 10) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'RATE_LIMITED',
          message: 'Too many room join attempts. Please wait a minute and try again.',
        });
        return;
      }
      roomJoinAttempts.push(nowMs);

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
          const activeMatch = multiGameCoordinator.getMatch(roomId);
          if (activeMatch) {
            if (!activeMatch.players.some((p) => p.id === user.userId)) {
              socket.emit('game:action_rejected', {
                matchId: roomId,
                actionId: '',
                code: 'UNAUTHORIZED_PARTICIPANT',
                message: 'You are not an authorized participant in this match room.',
              });
              return;
            }
            socket.join(`room:${roomId}`);
            return;
          }
          socket.emit('game:action_rejected', {
            matchId: '',
            actionId: '',
            code: 'ROOM_NOT_FOUND',
            message: 'Room not found',
          });
          return;
        }

        // If player is not already in room, enforce private-room/password authorization in repository
        if (!room.players.some((p) => p.userId === user.userId)) {
          const joinResult = await roomRepo.joinRoom({
            userId: user.userId,
            roomId,
            roomCode: parseResult.data.roomCode,
            inviteToken: parseResult.data.inviteToken,
            password: parseResult.data.password,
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
        console.error('[Socket:room:join] Error processing room:join:', err);
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: 'Error processing room:join',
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

      let session: {
        matchId: string;
        gameSlug: string;
        players: { userId: string; displayName?: string; confirmed: boolean }[];
      } | null = null;
      let createdRoomId: string | null = null;
      let hostUserId: string | null = null;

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

        session = confirmRes.session;
        const readyCount = session.players.filter((p) => p.confirmed).length;

        // Broadcast current ready check progress
        for (const p of session.players) {
          io.to(`user:${p.userId}`).emit('matchmaking:ready_check_state', {
            matchId,
            readyPlayers: readyCount,
            totalPlayers: session.players.length,
          });
        }

        // If all players confirmed, create room, start match, and emit matchmaking:match_ready
        if (confirmRes.allReady) {
          const gameDef = resolveCanonicalGame(session.gameSlug);
          if (!gameDef) {
            throw new Error(
              `UNSUPPORTED_GAME: Cannot initialize match for unknown game slug '${session.gameSlug}'`
            );
          }
          const gameId = gameDef.id;
          let rulesetVersion = 'v1';
          if (session.gameSlug === 'ludo') {
            rulesetVersion = session.players.length === 2 ? 'quick-2p-v1' : 'standard-et-v1';
          } else if (
            session.gameSlug === 'connect-four' ||
            session.gameSlug === 'connect4' ||
            session.gameSlug === 'c4'
          ) {
            rulesetVersion = 'standard-7x6-v1';
          } else if (session.gameSlug === 'rps' || session.gameSlug === 'rock-paper-scissors') {
            rulesetVersion = 'standard-commit-reveal-v1';
          } else if (session.gameSlug === 'trivia' || session.gameSlug === 'quick-trivia') {
            rulesetVersion = 'standard-5r-v1';
          } else if (session.gameSlug === 'chess') {
            rulesetVersion = 'standard-fide-v1';
          }

          if (!roomRepo) {
            throw new Error(
              'ROOM_REPOSITORY_REQUIRED: Room repository is required to activate match'
            );
          }

          const host = session.players[0]!;
          hostUserId = host.userId;
          const createRes = await roomRepo.createRoom({
            gameId,
            hostUserId: host.userId,
            visibility: 'PUBLIC',
            maxPlayers: session.players.length,
          });
          const roomId = createRes.room.id;
          createdRoomId = roomId;

          // Join the other players
          for (let i = 1; i < session.players.length; i++) {
            await roomRepo.joinRoom({
              roomId,
              userId: session.players[i]!.userId,
            });
          }

          const finalRoom = await roomRepo.getRoomById(roomId);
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

          const coordinatorPlayers = session.players.map((p, idx) => ({
            id: p.userId,
            seat: idx,
            displayName: p.displayName || `Player ${idx + 1}`,
          }));

          await multiGameCoordinator.startMatch({
            matchId: session.matchId,
            gameSlug: session.gameSlug,
            rulesetVersion,
            players: coordinatorPlayers,
            roomId,
            gameId,
            startingPlayerSeat: 0,
          });

          for (const p of session.players) {
            const initialPublicState = multiGameCoordinator.getPublicState(
              session.matchId,
              p.userId
            );
            io.to(`user:${p.userId}`).emit('matchmaking:match_ready', {
              matchId: session.matchId,
              roomId,
              gameSlug: session.gameSlug,
              rulesetVersion,
              players: coordinatorPlayers,
              initialState: initialPublicState,
            });
          }
        }
      } catch (err) {
        console.error('Failed to initialize and persist match during ready_confirm:', err);
        if (createdRoomId && hostUserId && roomRepo) {
          try {
            await roomRepo.cancelRoom({
              roomId: createdRoomId,
              hostUserId,
            });
          } catch (cleanupErr) {
            console.error(
              `Failed to compensate/cancel orphaned room ${createdRoomId} after ready_confirm failure:`,
              cleanupErr
            );
          }
        }
        if (session && session.players) {
          for (const p of session.players) {
            io.to(`user:${p.userId}`).emit('matchmaking:ready_check_cancelled', {
              matchId: session.matchId,
              reason: 'INITIALIZATION_FAILED',
            });
          }
        }
        socket.emit('game:action_rejected', {
          matchId: session?.matchId || '',
          actionId: '',
          code: 'INITIALIZATION_FAILED',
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

    // 7. Match Resync Gateway (rate-limited, guarded, authoritative DB check)
    const resyncAttempts: number[] = [];
    const unknownMatchCache = new Map<string, number>();
    socket.on('match:resync', async (rawPayload) => {
      if (isTokenExpired()) {
        handleExpiredSession();
        return;
      }

      const nowMs = Date.now();
      while (resyncAttempts.length > 0 && nowMs - resyncAttempts[0]! > 10_000) {
        resyncAttempts.shift();
      }
      if (resyncAttempts.length >= 5) {
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'RATE_LIMITED',
          message: 'Too many resync requests. Please wait a few seconds.',
        });
        return;
      }
      resyncAttempts.push(nowMs);

      try {
        const parseResult = matchResyncSchema.safeParse(rawPayload);
        if (!parseResult.success) {
          socket.emit('game:action_rejected', {
            matchId: (rawPayload as { matchId?: string })?.matchId || '',
            actionId: '',
            code: 'VALIDATION_ERROR',
            message: `Invalid match:resync payload: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
          });
          return;
        }

        const { matchId } = parseResult.data;

        let multiMatch = multiGameCoordinator.getMatch(matchId);
        const xoMatch = !multiMatch ? xoCoordinator.getMatch(matchId) : undefined;

        if (!multiMatch && !xoMatch) {
          const cachedMissAt = unknownMatchCache.get(matchId);
          if (cachedMissAt && nowMs - cachedMissAt < 30_000) {
            socket.emit('game:action_rejected', {
              matchId,
              actionId: '',
              code: 'MATCH_NOT_FOUND',
              message: `Match ${matchId} was not found.`,
            });
            return;
          }
        }

        if (matchRepo) {
          const dbMatch = await matchRepo.getMatch(matchId);
          if (
            dbMatch &&
            (!multiMatch ||
              dbMatch.stateVersion > multiMatch.state.stateVersion ||
              dbMatch.status !== multiMatch.state.status)
          ) {
            const reloaded = await multiGameCoordinator.reloadMatchFromRepository(matchId);
            if (reloaded) multiMatch = reloaded;
          } else if (!multiMatch && !dbMatch) {
            if (unknownMatchCache.size > 1000) unknownMatchCache.clear();
            unknownMatchCache.set(matchId, nowMs);
          } else if (!multiMatch) {
            const restored = await multiGameCoordinator.restoreMatch(matchId);
            if (restored) multiMatch = restored;
          }
        }

        if (multiMatch) {
          const isParticipant = multiMatch.players.some((p) => p.id === user.userId);
          if (!isParticipant) {
            socket.emit('game:action_rejected', {
              matchId,
              actionId: '',
              code: 'UNAUTHORIZED_PARTICIPANT',
              message: 'You are not an authorized participant in this match.',
            });
            return;
          }

          const publicState = multiGameCoordinator.getPublicState(matchId, user.userId);
          socket.emit('match:resync_state', {
            matchId,
            stateVersion: multiMatch.state.stateVersion,
            fullState: publicState,
          });
          return;
        }

        if (xoMatch) {
          const isParticipant = xoMatch.players.some((p) => p.playerId === user.userId);
          if (!isParticipant) {
            socket.emit('game:action_rejected', {
              matchId,
              actionId: '',
              code: 'UNAUTHORIZED_PARTICIPANT',
              message: 'You are not an authorized participant in this match.',
            });
            return;
          }

          const publicState = xoEngine.getPublicState(xoMatch, user.userId);
          socket.emit('match:resync_state', {
            matchId,
            stateVersion: xoMatch.stateVersion,
            fullState: publicState,
          });
          return;
        }

        socket.emit('game:action_rejected', {
          matchId,
          actionId: '',
          code: 'MATCH_NOT_FOUND',
          message: `Match ${matchId} was not found.`,
        });
      } catch (err) {
        console.error('[Socket:match:resync] Error processing match:resync:', err);
        socket.emit('game:action_rejected', {
          matchId: '',
          actionId: '',
          code: 'SERVER_ERROR',
          message: 'Error processing match:resync',
        });
      }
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

            broadcastMatchStateAndCompletion(
              io,
              multiGameCoordinator,
              parseResult.data.matchId,
              multiMatch.players,
              actionResult.state,
              actionResult.outcome
            );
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
