import type { FastifyPluginAsync } from 'fastify';
import {
  updateProfileSchema,
  acceptTermsSchema,
  requestDeletionSchema,
  cancelDeletionSchema,
} from '@moxy-play/validation';
import {
  toPlayerProfileDto,
  ACTIVE_TERMS_POLICY_VERSION,
  getAuthoritativeGameCatalogue,
} from '@moxy-play/shared';
import { isTriviaEnabledInEnvironment } from '@moxy-play/game-engine';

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

export const gamesRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', async (_request, reply) => {
    const nodeEnv = process.env.NODE_ENV ?? 'development';
    const games = getAuthoritativeGameCatalogue({
      nodeEnv,
      triviaEnabled: isTriviaEnabledInEnvironment(nodeEnv),
    });
    return reply.status(200).send({
      games,
      timestamp: new Date().toISOString(),
    });
  });
};

export const lobbyRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /api/v1/lobby (Protected: Requires Authenticated Session)
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const player = request.player!;
    const stats = await fastify.playerRepo.getPlayerStats(player.id);
    const nodeEnv = process.env.NODE_ENV ?? 'development';

    const catalogue = getAuthoritativeGameCatalogue({
      nodeEnv,
      triviaEnabled: isTriviaEnabledInEnvironment(nodeEnv),
    });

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
