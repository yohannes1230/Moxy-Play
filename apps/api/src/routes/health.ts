import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';

export interface ReadinessChecker {
  checkPostgres?: () => Promise<boolean>;
  checkRedis?: () => Promise<boolean>;
  getMetrics?: () => Record<string, unknown>;
}

function timingSafeTokenMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/live', async (_request, reply) => {
    return reply.status(200).send({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  fastify.get('/ready', async (_request, reply) => {
    const checker = (fastify as { readinessChecker?: ReadinessChecker }).readinessChecker;
    const checks: { postgres: 'ok' | 'failed' | 'skipped'; redis: 'ok' | 'failed' | 'skipped' } = {
      postgres: 'skipped',
      redis: 'skipped',
    };

    if (checker?.checkPostgres) {
      checks.postgres = (await checker.checkPostgres().catch(() => false)) ? 'ok' : 'failed';
    }
    if (checker?.checkRedis) {
      checks.redis = (await checker.checkRedis().catch(() => false)) ? 'ok' : 'failed';
    }

    const healthy = checks.postgres !== 'failed' && checks.redis !== 'failed';
    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ready' : 'not_ready',
      checks,
      timestamp: new Date().toISOString(),
    });
  });

  fastify.get('/metrics', async (request, reply) => {
    const expectedToken = process.env.METRICS_TOKEN;
    if (process.env.NODE_ENV === 'production' && !expectedToken) {
      return reply.status(503).send({
        error: { code: 'METRICS_DISABLED', message: 'Metrics token is not configured' },
      });
    }
    if (expectedToken) {
      const auth = request.headers.authorization;
      const headerToken =
        (typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined) ||
        (typeof request.headers['x-metrics-token'] === 'string'
          ? request.headers['x-metrics-token']
          : undefined);
      if (!headerToken || !timingSafeTokenMatch(headerToken, expectedToken)) {
        return reply.status(401).send({
          error: { code: 'UNAUTHORIZED', message: 'Invalid or missing metrics token' },
        });
      }
    }

    const checker = (fastify as { readinessChecker?: ReadinessChecker }).readinessChecker;
    const mem = process.memoryUsage();
    return reply.status(200).send({
      uptimeSeconds: Math.floor(process.uptime()),
      memoryBytes: {
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
      },
      ...(checker?.getMetrics ? checker.getMetrics() : {}),
      timestamp: new Date().toISOString(),
    });
  });
};
