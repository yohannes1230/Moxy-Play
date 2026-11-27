import type { FastifyPluginAsync } from 'fastify';
import { createRoomSchema, joinRoomSchema, roomInviteQuerySchema } from '@moxy-play/validation';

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
  // 1. Create a new room
  app.post(
    '/',
    {
      preHandler: [app.requireActivePlayer],
    },
    async (request, reply) => {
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
          room: result.room,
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
        const publicRooms = await app.roomRepo.listPublicRooms(gameSlug);
        return reply.status(200).send({
          rooms: publicRooms,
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

      const player = request.player!;
      const { roomId: reqRoomId, roomCode, inviteToken, password } = parsed.data;

      let targetRoomId = reqRoomId;
      const authorizedByInviteOrCode = Boolean(roomCode || inviteToken);

      if (!targetRoomId && roomCode) {
        const found = await app.roomRepo.getRoomByCode(roomCode);
        if (!found) {
          return reply.status(404).send({
            error: {
              code: 'ROOM_NOT_FOUND',
              message: 'No active room found with the provided room code',
            },
          });
        }
        targetRoomId = found.id;
      } else if (!targetRoomId && inviteToken) {
        const found = await app.roomRepo.getRoomByInviteToken(inviteToken);
        if (!found) {
          return reply.status(404).send({
            error: {
              code: 'ROOM_NOT_FOUND',
              message: 'No active room found with the provided invite token',
            },
          });
        }
        targetRoomId = found.id;
      }

      if (!targetRoomId) {
        return reply.status(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Must provide roomId, roomCode, or inviteToken',
          },
        });
      }

      const joinResult = await app.roomRepo.joinRoom({
        roomId: targetRoomId,
        userId: player.id,
        password,
        authorizedByInviteOrCode,
      });

      if (!joinResult.success) {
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
        room: joinResult.room,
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

      return reply.status(200).send({ room });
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
        room: result.room,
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
        room: result.room,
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

      return reply.status(200).send({ room });
    }
  );
};
type FastPluginAsync = FastifyPluginAsync;
