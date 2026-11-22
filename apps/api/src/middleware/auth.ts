import type { FastifyRequest, FastifyReply } from 'fastify';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';

interface DecodedSessionToken {
  sub: string;
  telegramUserId?: number;
  username?: string;
  displayName: string;
  status: string;
  isDevMock?: boolean;
  exp?: number;
}

export function createAuthHooks(options?: { jwtSecret?: string; nodeEnv?: string }) {
  const env = loadEnv();
  const jwtSecret = options?.jwtSecret || env.JWT_SECRET;
  const nodeEnv = options?.nodeEnv || env.NODE_ENV;

  const authenticate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_TOKEN_REQUIRED',
          message: 'A valid session token must be provided in Authorization header',
        },
      });
    }

    const token = authHeader.slice(7).trim();

    let decoded: DecodedSessionToken;
    try {
      decoded = jwt.verify(token, jwtSecret, {
        algorithms: ['HS256'],
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
      }) as DecodedSessionToken;
    } catch (err) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_INVALID_TOKEN',
          message: err instanceof Error ? err.message : 'Invalid or expired session token',
        },
      });
    }

    // Security Check: Reject mock auth tokens in production
    if (nodeEnv === 'production' && decoded.isDevMock) {
      return reply.status(403).send({
        error: {
          code: 'AUTH_FORBIDDEN',
          message: 'Dev mock tokens are strictly forbidden in production',
        },
      });
    }

    // Security Check: Mandatory numeric exp claim
    if (typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp) || decoded.exp <= 0) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_INVALID_TOKEN',
          message: 'Mandatory numeric exp claim is missing or invalid',
        },
      });
    }

    if (decoded.exp * 1000 <= Date.now()) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_TOKEN_EXPIRED',
          message: 'Session token has expired',
        },
      });
    }

    const player = await request.server.playerRepo.findById(decoded.sub);
    if (!player) {
      return reply.status(401).send({
        error: {
          code: 'AUTH_USER_NOT_FOUND',
          message: 'Player account associated with token was not found',
        },
      });
    }

    request.player = player;
  };

  const requireActivePlayer = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    await authenticate(request, reply);
    if (reply.sent) return;

    const player = request.player;
    if (!player) return;

    if (player.status === 'NEW' || player.status === 'TERMS_PENDING') {
      return reply.status(403).send({
        error: {
          code: 'ONBOARDING_REQUIRED',
          message: 'Terms of service must be accepted to access game lobbies',
        },
      });
    }

    if (player.status === 'SUSPENDED') {
      return reply.status(403).send({
        error: {
          code: 'ACCOUNT_SUSPENDED',
          message: 'Account is currently suspended',
        },
      });
    }

    if (player.status === 'DELETION_PENDING' || player.status === 'DELETED') {
      return reply.status(403).send({
        error: {
          code: 'ACCOUNT_DEACTIVATED',
          message: 'Account is deactivated or pending deletion',
        },
      });
    }
  };

  return { authenticate, requireActivePlayer };
}
