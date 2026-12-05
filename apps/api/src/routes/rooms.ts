import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { createRoomSchema, joinRoomSchema, roomInviteQuerySchema } from '@moxy-play/validation';
import { toSafeRoomDto } from '@moxy-play/shared';
import { isTriviaEnabledInEnvironment } from '@moxy-play/game-engine';
import { createRateLimiter } from '../utils/rateLimiter.js';

export const KNOWN_GAMES: Record<string, { id: string; slug: string; name: string }> = {
  xo: { id: '10000000-0000-0000-0000-000000000001', slug: 'xo', name: 'XO (Tic-Tac-Toe)' },
  ludo: { id: '10000000-0000-0000-0000-000000000002', slug: 'ludo', name: 'Ludo' },
  chess: { id: '10000000-0000-0000-0000-000000000003', slug: 'chess', name: 'Chess' },
  'connect-four': {
    id: '10000000-0000-0000-0000-000000000004',
    slug: 'connect-four',
    name: 'Connect Four',
  },
  rps: { id: '10000000-0000-0000-0000-000000000005', slug: 'rps', name: 'Rock Paper Scissors' },
  trivia: { id: '10000000-0000-0000-0000-000000000006', slug: 'trivia', name: 'Trivia Duel' },
};

export const roomRoutes: FastPluginAsync = async (app) => {
  const rateLimitRedis =
    (app as { rateLimitRedis?: import('ioredis').Redis | null }).rateLimitRedis ?? null;
  const joinRateLimiter = createRateLimiter({
    redis: rateLimitRedis,
    windowMs: 60_000,
    maxAttempts: 10,
    prefix: 'rooms_join',
  });
  const createRoomRateLimiter = createRateLimiter({
    redis: rateLimitRedis,
    windowMs: 60_000,
    maxAttempts: 20,
    prefix: 'rooms_create',
  });
  const inviteRateLimiter = createRateLimiter({
    redis: rateLimitRedis,
    windowMs: 60_000,
    maxAttempts: 30,
    prefix: 'rooms_invite',
  });

  // 1. Create a new room
  app.post(
    '/',
    {
      preHandler: [app.requireActivePlayer],
    },
    async (request, reply) => {
      const creator = request.player!;
      const userRate = await createRoomRateLimiter.consume(`user:${creator.id}`);
      const ipRate = await createRoomRateLimiter.consume(`ip:${request.ip || 'unknown'}`);
      if (!userRate.allowed || !ipRate.allowed) {
        const retryAfter = Math.max(userRate.retryAfterSeconds, ipRate.retryAfterSeconds);
        return reply
          .header('Retry-After', String(retryAfter))
          .status(429)
          .send({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many room creation attempts. Please wait a minute and try again.',
            },
          });
      }

      const parsed = createRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid room creation parameters',
            details: parsed.error.issues,
          },
        });
      }

      const player = request.player!;
      const { gameSlug, visibility, maxPlayers, durationMinutes, password } = parsed.data;

      if (
        process.env.NODE_ENV === 'production' &&
        (gameSlug === 'trivia' || gameSlug === 'quick-trivia') &&
        !isTriviaEnabledInEnvironment('production')
      ) {
        return reply.status(503).send({
          error: {
            code: 'GAME_TEMPORARILY_DISABLED',
            message: 'Quick Trivia is temporarily disabled in production pending editorial review.',
          },
        });
      }

      const game = KNOWN_GAMES[gameSlug] || {
        id: '10000000-0000-0000-0000-000000000001',
        slug: gameSlug,
        name: gameSlug.toUpperCase(),
      };

      try {
        const result = await app.roomRepo.createRoom({
          gameId: game.id,
          hostUserId: player.id,
          visibility,
          maxPlayers,
          durationMinutes,
          password,
        });

        return reply.status(201).send({
          room: toSafeRoomDto(result.room),
          roomCode: result.roomCode,
          inviteToken: result.inviteToken,
        });
      } catch (err) {
        request.log.error(err, 'Failed to create room');
        return reply.status(500).send({
          error: {
            code: 'CREATE_ROOM_FAILED',
            message: 'An unexpected error occurred while creating the room',
          },
        });
      }
    }
  );

  // 2. List public waiting/ready rooms
  app.get(
    '/public',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const query = request.query as { gameSlug?: string } | undefined;
      const gameSlug = query?.gameSlug;

      try {
        const triviaDisabled =
          process.env.NODE_ENV === 'production' && !isTriviaEnabledInEnvironment('production');
        if (triviaDisabled && (gameSlug === 'trivia' || gameSlug === 'quick-trivia')) {
          return reply.status(200).send({ rooms: [] });
        }
        const publicRooms = await app.roomRepo.listPublicRooms(gameSlug);
        const visibleRooms = triviaDisabled
          ? publicRooms.filter((r) => r.gameId !== KNOWN_GAMES.trivia!.id)
          : publicRooms;
        return reply.status(200).send({
          rooms: visibleRooms.map(toSafeRoomDto),
        });
      } catch (err) {
        request.log.error(err, 'Failed to list public rooms');
        return reply.status(500).send({
          error: {
            code: 'LIST_ROOMS_FAILED',
            message: 'Failed to retrieve public rooms',
          },
        });
      }
    }
  );

  // 3. Join a room (via roomId, roomCode, or inviteToken)
  app.post(
    '/join',
    {
      preHandler: [app.requireActivePlayer],
    },
    async (request, reply) => {
      const player = request.player!;
      const userRate = await joinRateLimiter.consume(`user:${player.id}`);
      const ipRate = await joinRateLimiter.consume(`ip:${request.ip || 'unknown'}`);
      if (!userRate.allowed || !ipRate.allowed) {
        const retryAfter = Math.max(userRate.retryAfterSeconds, ipRate.retryAfterSeconds);
        return reply
          .header('Retry-After', String(retryAfter))
          .status(429)
          .send({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many room join attempts. Please wait a minute and try again.',
            },
          });
      }

      const parsed = joinRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid join parameters: provide roomId, roomCode, or inviteToken',
            details: parsed.error.issues,
          },
        });
      }

      const { roomId: reqRoomId, roomCode, inviteToken, password } = parsed.data;
      const triviaDisabled =
        process.env.NODE_ENV === 'production' && !isTriviaEnabledInEnvironment('production');

      if (triviaDisabled && reqRoomId) {
        const targetRoom = await app.roomRepo.getRoomById(reqRoomId);
        if (targetRoom?.gameId === KNOWN_GAMES.trivia!.id) {
          return reply.status(503).send({
            error: {
              code: 'GAME_TEMPORARILY_DISABLED',
              message:
                'Quick Trivia is temporarily disabled in production pending editorial review.',
            },
          });
        }
      }

      const joinResult = await app.roomRepo.joinRoom({
        userId: player.id,
        roomId: reqRoomId,
        roomCode,
        inviteToken,
        password,
      });

      if (
        triviaDisabled &&
        joinResult.success &&
        joinResult.room?.gameId === KNOWN_GAMES.trivia!.id
      ) {
        await app.roomRepo
          .leaveRoom({ roomId: joinResult.room.id, userId: player.id })
          .catch(() => {});
        return reply.status(503).send({
          error: {
            code: 'GAME_TEMPORARILY_DISABLED',
            message: 'Quick Trivia is temporarily disabled in production pending editorial review.',
          },
        });
      }

      if (!joinResult.success) {
        const userHash = crypto.createHash('sha256').update(player.id).digest('hex').slice(0, 12);
        request.log.warn({ userHash, code: joinResult.error?.code }, 'Room join attempt rejected');
        const statusCode =
          joinResult.error?.code === 'ROOM_NOT_FOUND'
            ? 404
            : joinResult.error?.code === 'PRIVATE_ROOM_REQUIRES_INVITE' ||
                joinResult.error?.code === 'INVALID_ROOM_PASSWORD'
              ? 403
              : joinResult.error?.code === 'ALREADY_IN_ROOM' ||
                  joinResult.error?.code === 'ROOM_NOT_JOINABLE' ||
                  joinResult.error?.code === 'ROOM_FULL'
                ? 409
                : 400;

        return reply.status(statusCode).send({
          error: joinResult.error || {
            code: 'JOIN_FAILED',
            message: 'Failed to join room',
          },
        });
      }

      return reply.status(200).send({
        success: true,
        seat: joinResult.seat,
        room: toSafeRoomDto(joinResult.room!),
      });
    }
  );

  // 4. Get room details by roomId
  app.get(
    '/:id',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const room = await app.roomRepo.getRoomById(id);

      if (!room) {
        return reply.status(404).send({
          error: {
            code: 'ROOM_NOT_FOUND',
            message: 'Room not found',
          },
        });
      }

      if (
        process.env.NODE_ENV === 'production' &&
        !isTriviaEnabledInEnvironment('production') &&
        room.gameId === KNOWN_GAMES.trivia!.id
      ) {
        return reply.status(503).send({
          error: {
            code: 'GAME_TEMPORARILY_DISABLED',
            message: 'Quick Trivia is temporarily disabled in production pending editorial review.',
          },
        });
      }

      if (room.visibility === 'PRIVATE') {
        const requesterId = request.player?.id;
        const isMember =
          requesterId === room.hostUserId || room.players.some((p) => p.userId === requesterId);
        if (!isMember) {
          return reply.status(403).send({
            error: {
              code: 'FORBIDDEN_PRIVATE_ROOM',
              message: 'You are not authorized to view this private room',
            },
          });
        }
      }

      return reply.status(200).send({ room: toSafeRoomDto(room) });
    }
  );

  // 5. Leave room
  app.post(
    '/:id/leave',
    {
      preHandler: [app.requireActivePlayer],
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const player = request.player!;

      const result = await app.roomRepo.leaveRoom({
        roomId: id,
        userId: player.id,
      });

      if (!result.success) {
        return reply.status(400).send({
          error: result.error || {
            code: 'LEAVE_FAILED',
            message: 'Failed to leave room',
          },
        });
      }

      return reply.status(200).send({
        success: true,
        room: result.room ? toSafeRoomDto(result.room) : undefined,
      });
    }
  );

  // 6. Host cancels room
  app.post(
    '/:id/cancel',
    {
      preHandler: [app.requireActivePlayer],
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const player = request.player!;

      const result = await app.roomRepo.cancelRoom({
        roomId: id,
        hostUserId: player.id,
      });

      if (!result.success) {
        const status = result.error?.code === 'UNAUTHORIZED_HOST' ? 403 : 400;
        return reply.status(status).send({
          error: result.error || {
            code: 'CANCEL_FAILED',
            message: 'Failed to cancel room',
          },
        });
      }

      return reply.status(200).send({
        success: true,
        room: result.room ? toSafeRoomDto(result.room) : undefined,
      });
    }
  );

  // 7. Resolve invite token
  app.get(
    '/invite/:token',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const requesterId = request.player?.id ?? 'anon';
      const userRate = await inviteRateLimiter.consume(`user:${requesterId}`);
      const ipRate = await inviteRateLimiter.consume(`ip:${request.ip || 'unknown'}`);
      if (!userRate.allowed || !ipRate.allowed) {
        const retryAfter = Math.max(userRate.retryAfterSeconds, ipRate.retryAfterSeconds);
        return reply
          .header('Retry-After', String(retryAfter))
          .status(429)
          .send({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many invite lookups. Please wait a minute and try again.',
            },
          });
      }

      const { token } = request.params as { token: string };
      const parsed = roomInviteQuerySchema.safeParse({ token });
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_TOKEN',
            message: 'Invalid invite token format',
          },
        });
      }

      const room = await app.roomRepo.getRoomByInviteToken(token);
      if (!room) {
        return reply.status(404).send({
          error: {
            code: 'ROOM_NOT_FOUND',
            message: 'Invite token is invalid or room has expired',
          },
        });
      }

      if (
        process.env.NODE_ENV === 'production' &&
        !isTriviaEnabledInEnvironment('production') &&
        room.gameId === KNOWN_GAMES.trivia!.id
      ) {
        return reply.status(503).send({
          error: {
            code: 'GAME_TEMPORARILY_DISABLED',
            message: 'Quick Trivia is temporarily disabled in production pending editorial review.',
          },
        });
      }

      return reply.status(200).send({ room: toSafeRoomDto(room) });
    }
  );
};
type FastPluginAsync = FastifyPluginAsync;
