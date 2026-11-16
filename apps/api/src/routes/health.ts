import type { FastifyPluginAsync } from 'fastify';

export const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/live', async (_request, reply) => {
    return reply.status(200).send({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  fastify.get('/ready', async (_request, reply) => {
    // In Stage 2, return 200 indicating baseline service readiness
    return reply.status(200).send({
      status: 'ready',
      timestamp: new Date().toISOString(),
    });
  });
};
