import { FastifyInstance } from 'fastify';
import { getFunnelAttribution } from '../services/funnel-attribution';

export async function funnelRoutes(app: FastifyInstance, options: { db: any }) {
  const db = options.db;

  app.get('/v1/analytics/funnel', async (request: any, reply: any) => {
    try {
      const integrationId = request.boopayIntegration?.id;

      if (!integrationId) {
        return reply.status(401).send({ status: 'error', message: 'Integração não autenticada.' });
      }

      const data = await getFunnelAttribution(db, integrationId);

      return {
        status: 'success',
        data,
      };
    } catch {
      reply.status(500);
      return { status: 'error', error: 'funnel_failed' };
    }
  });
}