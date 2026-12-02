import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CdpService } from '../cdp/service';
import { conversationIdSchema } from '../cdp/contracts';
import { TenantAccess } from '../security/tenant-context';
import { bearer } from './connection-routes';

export function cdpRoutes(app: FastifyInstance, cdp: CdpService, access: TenantAccess) {
  const storeParams = z.object({ merchantId: z.coerce.number().int().positive() }).strict();
  const profileParams = storeParams.extend({ conversationId: conversationIdSchema });
  const base = '/v1/operator/stores/:merchantId/cdp';

  app.post(base + '/events', async (request, reply) => {
    const { merchantId } = storeParams.parse(request.params);
    const context = await access.context(bearer(request), merchantId, true);
    reply.header('Cache-Control', 'no-store');
    return cdp.ingest(context.tenantId, request.body);
  });

  app.post(base + '/proofs', async (request, reply) => {
    const { merchantId } = storeParams.parse(request.params);
    const context = await access.context(bearer(request), merchantId, true);
    reply.header('Cache-Control', 'no-store');
    return cdp.issueProof(context.tenantId, context.operatorId, request.body);
  });

  app.post(base + '/retention', async (request, reply) => {
    const { merchantId } = storeParams.parse(request.params);
    const context = await access.context(bearer(request), merchantId, true);
    z.object({}).strict().parse(request.body ?? {});
    reply.header('Cache-Control', 'no-store');
    return cdp.purge(context.tenantId);
  });

  app.get(base + '/profiles/:conversationId', async (request, reply) => {
    const { merchantId, conversationId } = profileParams.parse(request.params);
    const context = await access.context(bearer(request), merchantId);
    reply.header('Cache-Control', 'no-store');
    return cdp.profile(context.tenantId, conversationId);
  });

  app.get(base + '/profiles/:conversationId/audit', async (request, reply) => {
    const { merchantId, conversationId } = profileParams.parse(request.params);
    const context = await access.context(bearer(request), merchantId);
    z.object({}).strict().parse(request.query);
    reply.header('Cache-Control', 'no-store');
    return { entries: await cdp.auditTrail(context.tenantId, conversationId) };
  });

  for (const action of ['consent', 'link', 'unlink', 'erase'] as const) {
    app.post(base + '/profiles/:conversationId/' + action, async (request, reply) => {
      const { merchantId, conversationId } = profileParams.parse(request.params);
      const context = await access.context(bearer(request), merchantId, true);
      reply.header('Cache-Control', 'no-store');
      if (action === 'consent') {
        return cdp.consent(context.tenantId, conversationId, context.operatorId, request.body);
      }
      if (action === 'link') {
        const { proofToken } = z.object({ proofToken: z.string().min(32).max(100) }).strict().parse(request.body);
        return cdp.link(context.tenantId, conversationId, context.operatorId, proofToken);
      }
      z.object({}).strict().parse(request.body ?? {});
      if (action === 'erase') {
        return cdp.erase(context.tenantId, conversationId, context.operatorId);
      }
      return cdp.unlink(context.tenantId, conversationId, context.operatorId);
    });
  }
}
