import type { FastifyPluginAsync } from 'fastify';
import {
  updateProfileSchema,
  acceptTermsSchema,
  requestDeletionSchema,
  cancelDeletionSchema,
} from '@moxy-play/validation';
import { toPlayerProfileDto, ACTIVE_TERMS_POLICY_VERSION } from '@moxy-play/shared';

export const playerRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/players/me (Protected: Requires Authenticated Session)
  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const player = request.player!;
    const stats = await fastify.playerRepo.getPlayerStats(player.id);

    return reply.status(200).send(toPlayerProfileDto(player, stats));
  });

  // PATCH /api/v1/players/me (Protected: Update Profile Settings)
  fastify.patch('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const parseResult = updateProfileSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.issues.map((i) => i.message).join(', '),
        },
      });
    }

    const updated = await fastify.playerRepo.updateProfile(request.player!.id, parseResult.data);

    if (!updated) {
      return reply.status(404).send({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Player account not found',
        },
      });
    }

    const stats = await fastify.playerRepo.getPlayerStats(updated.id);

    return reply.status(200).send(toPlayerProfileDto(updated, stats));
  });

  // POST /api/v1/players/me/accept-terms (Protected: Onboarding Terms Acceptance)
  fastify.post(
    '/me/accept-terms',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const parseResult = acceptTermsSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: parseResult.error.issues.map((i: { message: string }) => i.message).join(', '),
          },
        });
      }

      const result = await fastify.playerRepo.acceptTerms(
        request.player!.id,
        parseResult.data.policyVersion
      );

      if (!result.success) {
        const statusCode = result.error?.code === 'ACCOUNT_STATUS_INVALID' ? 403 : 400;
        return reply.status(statusCode).send({
          error: {
            code: result.error?.code || 'TERMS_ACCEPTANCE_FAILED',
            message: result.error?.message || 'Failed to accept terms',
          },
        });
      }

      return reply.status(200).send({
        success: true,
        status: result.player!.status,
        message: 'Terms of service accepted; account activated',
      });
    }
  );

  // POST /api/v1/players/me/request-deletion (Protected: Graceful Account Deletion)
  fastify.post(
    '/me/request-deletion',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const parseResult = requestDeletionSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: parseResult.error.issues.map((i: { message: string }) => i.message).join(', '),
          },
        });
      }

      const updated = await fastify.playerRepo.requestDeletion(
        request.player!.id,
        parseResult.data.reason
      );

      if (!updated) {
        return reply.status(404).send({
          error: {
            code: 'USER_NOT_FOUND',
            message: 'Player account not found',
          },
        });
      }

      return reply.status(200).send({
        success: true,
        status: updated.status,
        message: 'Account deletion requested. 30-day grace period is in effect.',
        scheduledAt: updated.deletionScheduledAt,
      });
    }
  );

  // POST /api/v1/players/me/cancel-deletion (Protected: Cancel Pending Deletion)
  fastify.post(
    '/me/cancel-deletion',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const parseResult = cancelDeletionSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: parseResult.error.issues.map((i: { message: string }) => i.message).join(', '),
          },
        });
      }

      const restored = await fastify.playerRepo.cancelDeletion(request.player!.id);

      if (!restored) {
        return reply.status(400).send({
          error: {
            code: 'CANCELLATION_FAILED',
            message: 'Account is not in DELETION_PENDING status or cannot be restored',
          },
        });
      }

      const stats = await fastify.playerRepo.getPlayerStats(restored.id);

      return reply.status(200).send({
        success: true,
        status: restored.status,
        message: 'Account deletion cancelled; account restored to active',
        user: toPlayerProfileDto(restored, stats),
      });
    }
  );

  // GET /api/v1/players/:id/public (Public Profile View)
  fastify.get<{ Params: { id: string } }>('/:id/public', async (request, reply) => {
    const { id } = request.params;
    const publicProfile = await fastify.playerRepo.getPublicProfile(id);

    if (!publicProfile) {
      return reply.status(404).send({
        error: {
          code: 'PLAYER_NOT_FOUND',
          message: 'Player not found or profile is private',
        },
      });
    }

    return reply.status(200).send(publicProfile);
  });
};

export const lobbyRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/lobby (Protected: Requires Authenticated Session)
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const player = request.player!;
    const stats = await fastify.playerRepo.getPlayerStats(player.id);

    const catalogue = [
      {
        slug: 'xo',
        name: 'XO (Tic-Tac-Toe)',
        category: 'QUICK',
        description: 'Fast-paced tactical duels. Place 3 in a line to claim victory.',
        players: '2 Players',
        icon: '⭕',
        color: 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
      {
        slug: 'ludo',
        name: 'Ludo',
        category: 'BOARD',
        description: 'Roll the dice, race your tokens home, and capture opponents.',
        players: '2-4 Players',
        icon: '🎲',
        color: 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
      {
        slug: 'chess',
        name: 'Chess',
        category: 'STRATEGY',
        description: 'Master the board with classic strategic maneuvers and standard chess rules.',
        players: '2 Players',
        icon: '♟️',
        color: 'bg-amber-600/20 text-amber-400 border border-amber-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
      {
        slug: 'connect4',
        name: 'Connect Four',
        category: 'STRATEGY',
        description:
          'Drop discs and connect 4 of your color vertically, horizontally, or diagonally.',
        players: '2 Players',
        icon: '🔴',
        color: 'bg-rose-600/20 text-rose-400 border border-rose-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
      {
        slug: 'rps',
        name: 'Rock Paper Scissors',
        category: 'QUICK',
        description: 'Simultaneous move showdowns. Best of 3 or 5 rounds.',
        players: '2 Players',
        icon: '✂️',
        color: 'bg-cyan-600/20 text-cyan-400 border border-cyan-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
      {
        slug: 'trivia',
        name: 'Quick Trivia',
        category: 'PARTY',
        description: 'Fast-paced multiplayer trivia. Answer fast for maximum points.',
        players: '2-8 Players',
        icon: '🧠',
        color: 'bg-purple-600/20 text-purple-400 border border-purple-500/30',
        status: 'AVAILABLE',
        isPlayable: true,
      },
    ];

    return reply.status(200).send({
      player: toPlayerProfileDto(player, stats),
      catalogue,
      onboarding: {
        isComplete: player.status === 'ACTIVE',
        requiredAction:
          player.status === 'NEW' || player.status === 'TERMS_PENDING'
            ? 'ACCEPT_TERMS'
            : player.status === 'SUSPENDED'
              ? 'ACCOUNT_SUSPENDED'
              : 'NONE',
        termsVersion: ACTIVE_TERMS_POLICY_VERSION,
        termsUrl: process.env.TERMS_URL || null,
        privacyUrl: process.env.PRIVACY_URL || null,
        termsNotice:
          'By proceeding to play free games on Moxy Play, you agree to our fair play guidelines and community rules.',
      },
      platform: {
        monetizationEnabled: false,
        version: '1.4.0',
      },
    });
  });
};
