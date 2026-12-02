import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { searchCatalogWithEmbeddings } from '../services/embeddings-search';

export async function embeddingsRoutes(app: FastifyInstance, options: { db: any }) {
  const db = options.db;

  app.post('/v1/catalog/search', async (request, reply) => {
    const integration = (request as { boopayIntegration?: { id: string; tenantId: string } }).boopayIntegration;
    if (!integration?.id) {
      return reply.code(401).send({ status: 'error', error: 'unauthenticated_integration' });
    }
    const body = z
      .object({
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(20).optional()
      })
      .strict()
      .safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ status: 'error', error: 'invalid_payload' });
    }
    try {
      const data = await searchCatalogWithEmbeddings(db, body.data.query, integration.id, integration.tenantId);
      reply.header('Cache-Control', 'no-store');
      return {
        status: 'success',
        data: {
          query: data.query,
          model: data.model,
          matches: data.matches.slice(0, body.data.limit ?? 8)
        }
      };
    } catch {
      return reply.code(500).send({ status: 'error', error: 'catalog_search_failed' });
    }
  });
}
