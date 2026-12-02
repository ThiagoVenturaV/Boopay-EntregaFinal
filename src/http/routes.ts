import { createHash } from 'node:crypto';
import { FastifyInstance } from 'fastify';
import { syncCatalogSchema, storeEventSchema } from './catalog-contract';
import { Prisma, PrismaClient } from '@prisma/client';
import { AccessError, equalSecret } from '../security/credentials';
import { bearer } from './connection-routes';
import { operationalRoutes } from './operational-routes';
import { timelineRoutes } from './timeline-routes';
import { embeddingsRoutes } from './embeddings-routes';
import { funnelRoutes } from './funnel-routes';
import { upsertCatalogEmbedding } from '../ai/catalog-retrieval';
import { z } from 'zod';
import { applyWooOrderStatus, wooOrderStatusEvent } from '../commerce/storefront-order-status';
import { phpRuntimeStatus, phpVersionPattern } from '../security/php-runtime-status';

export async function boopayRoutes(app: FastifyInstance, options: { db: PrismaClient; adminToken: string }) {
  const db = options.db;
  
  app.get('/health', async () => ({ status: 'ok', api: 'Boopay API' }));
  
  app.post('/v1/admin/catalog/sync', async request => {
    const input = syncCatalogSchema.parse(request.body), integration = request.boopayIntegration!;
    request.log.info({ correlationId: input.event_id }, 'catalog_sync_received');
    if (integration.merchantId !== input.merchant_id) throw new AccessError(403, 'merchant_mismatch');
    const hash = createHash('sha256').update(request.boopayRawBody!).digest('hex');
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(async tx => {
          const key = { integrationId: integration.id, eventId: input.event_id };
          const receipt = await tx.catalogReceipt.findUnique({ where: { integrationId_eventId: key } });
          if (receipt) {
            if (receipt.payloadHash !== hash) throw new AccessError(409, 'event_id_conflict');
            return { status: 'success', duplicate: true, applied: 0, ignored: input.items.length };
          }
          let applied = 0, ignored = 0;
          for (const item of input.items) {
            const identity = { integrationId: integration.id, sourceId: item.source_id };
            const existing = await tx.catalogItem.findUnique({ where: { integrationId_sourceId: identity } });
            if (existing && existing.revision >= BigInt(item.revision)) { ignored++; continue; }
            const data = { revision: BigInt(item.revision), deleted: item.action === 'delete', snapshot: JSON.stringify(item) };
            await tx.catalogItem.upsert({ where: { integrationId_sourceId: identity },
              create: { ...identity, ...data },
              update: { ...data, ...(data.deleted ? { storefrontCurrency: null } : {}) } });
            await upsertCatalogEmbedding(tx, {
              tenantId: integration.tenantId,
              integrationId: integration.id,
              sourceId: item.source_id,
              revision: item.revision,
              snapshot: data.snapshot,
              deleted: data.deleted
            });
            applied++;
          }
          await tx.catalogReceipt.create({ data: { ...key, payloadHash: hash } });
          return { status: 'success', duplicate: false, applied, ignored };
        });
      } catch (error) {
        if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError
          && ['P2002', 'P2034', 'P1008'].includes(error.code)) continue;
        throw error;
      }
    }
  });

  app.post('/v1/storefront/order-status', async request => {
    return applyWooOrderStatus(db, request.boopayIntegration!.id, wooOrderStatusEvent.parse(request.body));
  });

  app.post('/v1/events', async request => {
    const input = storeEventSchema.parse(request.body), integrationId = request.boopayIntegration!.id;
    request.log.info({ correlationId: request.id }, 'store_event_received');
    const body = {
      version: input.version,
      kind: input.kind,
      session_hash: input.session_hash,
      product_id: input.product_id ?? null,
      occurred_at: new Date(input.occurred_at).toISOString(),
      consent: input.consent
    };
    const bodyHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const payloadHash = createHash('sha256')
      .update(JSON.stringify({ ...body, event_id: input.event_id }))
      .digest('hex');
    const key = { integrationId, eventId: input.event_id };
    try {
      await db.storeEvent.create({ data: { ...key, payloadHash, bodyHash, kind: input.kind,
        sessionHash: input.session_hash, productId: input.product_id, occurredAt: new Date(input.occurred_at) } });
      return { status: 'accepted', duplicate: false };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const byEventId = await db.storeEvent.findUnique({ where: { integrationId_eventId: key } });
      if (byEventId) {
        if (byEventId.payloadHash !== payloadHash) throw new AccessError(409, 'event_id_conflict');
        return { status: 'accepted', duplicate: true };
      }
      const byBody = await db.storeEvent.findUnique({ where: { integrationId_bodyHash: { integrationId, bodyHash } } });
      if (byBody) return { status: 'accepted', duplicate: true };
      throw error;
    }
  });

  app.post('/v1/integrations/health', async (request, reply) => {
    const id = request.boopayIntegration!.id;
    const { php_version } = z.object({ php_version: z.string().regex(phpVersionPattern).optional() })
      .strict().parse(request.body ?? {});
    const reportedAt = new Date();
    if (php_version !== undefined) {
      await db.integration.updateMany({
        where: { id, revokedAt: null, OR: [{ phpReportedAt: null }, { phpReportedAt: { lt: reportedAt } }] },
        data: { phpVersion: php_version, phpReportedAt: reportedAt }
      });
    }
    const [catalogCount, eventCount, lastEvent] = await Promise.all([
      db.catalogItem.count({ where: { integrationId: id, deleted: false } }),
      db.storeEvent.count({ where: { integrationId: id } }),
      db.storeEvent.findFirst({ where: { integrationId: id }, orderBy: { receivedAt: 'desc' },
        select: { eventId: true, kind: true, receivedAt: true } })
    ]);
    reply.header('Cache-Control', 'no-store');
    return { status: 'connected', integration_id: id, catalog_count: catalogCount, event_count: eventCount,
      last_event: lastEvent, ...(php_version === undefined ? {} : { php: phpRuntimeStatus(php_version, reportedAt) }) };
  });

  // [RB-028] API de Listagem de Catálogo
  app.get('/v1/catalog/products', async (request, reply) => {
    if (options.adminToken.length < 32 || !equalSecret(bearer(request), options.adminToken)) {
      throw new AccessError(401, 'invalid_admin_credentials');
    }
    try {
      const products = await db.product.findMany({
        where: { status: 'ativo' },
        take: 50,
      });

      return {
        status: 'success',
        count: products.length,
        data: products,
      };
    } catch (error) {
      reply.status(500);
      return { status: 'error', message: 'Falha ao recuperar o catálogo.' };
    }
  });

  // [RB-028] API de Métricas do Sistema
  app.get('/v1/admin/metrics', async (request, reply) => {
    if (options.adminToken.length < 32 || !equalSecret(bearer(request), options.adminToken)) {
      throw new AccessError(401, 'invalid_admin_credentials');
    }
    try {
      const totalProducts = await db.product.count();
      const activeProducts = await db.product.count({ where: { status: 'ativo' } });

      return {
        status: 'success',
        metrics: {
          totalProducts,
          activeProducts,
          timestamp: new Date().toISOString(),
        },
      };
    } catch (error) {
      reply.status(500);
      return { status: 'error', message: 'Falha ao calcular métricas operacionais.' };
    }
  });

  // [RB-025] Registo das rotas operacionais do Firestore
  await app.register(operationalRoutes, { adminToken: options.adminToken });

  // [RB-032] Registo das rotas de projeção de perfil e linha do tempo
  await app.register(timelineRoutes, { db });

  // [RB-044] Registo das rotas de embeddings e recuperação inteligente de catálogo
  await app.register(embeddingsRoutes, { db });

  // [RB-58]
  await app.register(funnelRoutes, { db });
}
