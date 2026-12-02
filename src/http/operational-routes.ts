import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AccessError, equalSecret } from '../security/credentials';
import { updateOperationalState } from '../services/operational-state';
import { bearer } from './connection-routes';

export async function operationalRoutes(app: FastifyInstance, options: { adminToken: string }) {
  app.post('/v1/admin/operational/state', async (request, reply) => {
    if (options.adminToken.length < 32 || !equalSecret(bearer(request), options.adminToken)) {
      throw new AccessError(401, 'invalid_admin_credentials');
    }
    const parsed = z.object({ storeId: z.string().min(1).max(80) }).passthrough().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'store_id_required' });
    const { storeId, ...stateData } = parsed.data;
    try {
      const result = await updateOperationalState(storeId, stateData);
      reply.header('Cache-Control', 'no-store');
      return { status: 'success', data: result };
    } catch {
      return reply.code(503).send({ error: 'operational_state_unavailable' });
    }
  });
}
