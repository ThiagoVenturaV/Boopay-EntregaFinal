import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TenantAccess } from '../security/tenant-context';
import { AccessError, CredentialService, equalSecret } from '../security/credentials';
import { bearer } from './connection-routes';
import { shopContext } from './shop-context';
import { phpRuntimeStatus } from '../security/php-runtime-status';
import { shopifySettings } from '../connectors/shopify/authorization';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { externalCheckoutPlatforms } from '../commerce/storefront-quote';

const params = z.object({ merchantId: z.coerce.number().int().positive() }).strict();
const pagination = z.object({ page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20) }).strict();

export function operatorRoutes(app: FastifyInstance, credentials: CredentialService, access: TenantAccess, adminToken: string) {
  const db = credentials.db;
  const surfaces = [['/operator', 'index.html', 'text/html; charset=utf-8'],
    ['/operator/assets/client.js', 'client.js', 'text/javascript; charset=utf-8'],
    ['/operator/assets/style.css', 'style.css', 'text/css; charset=utf-8']] as const;
  for (const [path, file, type] of surfaces) app.get(path, async (_request, reply) => reply
    .header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    .type(type).send(readFileSync(resolve(__dirname, '../operator', file), 'utf8')));
  app.post('/v1/admin/operators', async (request, reply) => {
    if (adminToken.length < 32 || !equalSecret(bearer(request), adminToken))
      throw new AccessError(401, 'invalid_admin_credentials');
    reply.header('Cache-Control', 'no-store');
    return access.provision(request.body);
  });
  app.post('/v1/admin/operators/:operatorId/revoke', async (request, reply) => {
    if (adminToken.length < 32 || !equalSecret(bearer(request), adminToken))
      throw new AccessError(401, 'invalid_admin_credentials');
    const id = z.object({ operatorId: z.string().uuid() }).strict().parse(request.params).operatorId;
    await access.revoke(id); return reply.code(204).send();
  });
  app.get('/v1/operator/stores', async (request, reply) => {
    z.object({}).strict().parse(request.query);
    reply.header('Cache-Control', 'no-store');
    return { stores: await access.stores(bearer(request)) };
  });
  const bases = [
    { base: '/v1/operator/stores/:merchantId', portal: false },
    { base: '/api/portal/shops/stores/:merchantId', portal: true }
  ];
  for (const { base, portal } of bases) {
    app.get(base + '/catalog', async (request, reply) => {
      const id = params.parse(request.params).merchantId;
      const context = await shopContext(db, access, request, portal, id);
      const query = pagination.parse(request.query);
      const where = { deleted: false, integration: { merchantId: context.merchantId, tenantId: context.tenantId, revokedAt: null } };
      const [items, total] = await db.$transaction([
        db.catalogItem.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit, orderBy: { id: 'asc' },
          select: { id: true, sourceId: true, revision: true, snapshot: true, storefrontCurrency: true } }), db.catalogItem.count({ where })
      ]);
      reply.header('Cache-Control', 'no-store');
      return { merchant_id: context.merchantId, page: query.page, limit: query.limit, total,
        items: items.map(i => {
          const p = JSON.parse(i.snapshot);
          return { offer_id: i.id, source_id: i.sourceId, revision: i.revision.toString(), name: p.name, type: p.type,
            storefront_currency: i.storefrontCurrency, price: p.price, stock: p.stock, in_stock: p.in_stock, variations: p.variations };
        }) };
    });
    app.put(base + '/catalog/:offerId/publication', async (request, reply) => {
      const { merchantId, offerId } = params.extend({ offerId: z.string().uuid() }).parse(request.params);
      const context = await shopContext(db, access, request, portal, merchantId, true);
      const { currency, revision } = z.object({
        currency: z.literal('BRL').nullable(),
        revision: z.string().regex(/^[0-9]{1,16}$/)
      }).strict().parse(request.body);
      const scope = {
        id: offerId,
        deleted: false,
        integration: { merchantId: context.merchantId, tenantId: context.tenantId, revokedAt: null }
      };
      const offer = await db.catalogItem.findFirst({ where: scope, select: { id: true } });
      if (!offer || context.tenantId === 'demo-tenant') throw new AccessError(404, 'offer_not_found');
      const result = await db.catalogItem.updateMany({
        where: { ...scope, revision: BigInt(revision) },
        data: { storefrontCurrency: currency }
      });
      if (result.count !== 1) throw new AccessError(409, 'offer_revision_changed');
      return reply.header('Cache-Control', 'no-store').code(204).send();
    });
    app.get(base + '/health', async (request, reply) => {
      z.object({}).strict().parse(request.query);
      const context = await shopContext(db, access, request, portal, params.parse(request.params).merchantId);
      const scope = { merchantId: context.merchantId, tenantId: context.tenantId };
      const [catalogCount, eventCount, integrations, activeOfferCounts, acceptedOrders] = await db.$transaction([
        db.catalogItem.count({ where: { deleted: false, integration: scope } }),
        db.storeEvent.count({ where: { integration: scope } }),
        db.integration.findMany({ where: scope, select: {
          id: true, storeUrl: true, revokedAt: true, platform: true, externalCheckoutEnabled: true, phpVersion: true, phpReportedAt: true,
          shopify: { select: { lastCatalogSyncAt: true, refreshExpiresAt: true } },
          vtex: { select: { salesChannel: true, seller: true, lastCatalogSyncAt: true } }
        }, orderBy: { id: 'asc' } }),
        db.catalogItem.groupBy({
          by: ['storefrontCurrency'], _count: { _all: true },
          where: { deleted: false, integration: { ...scope, revokedAt: null } }
        }),
        db.storefrontOrder.groupBy({
          by: ['storePaid'],
          where: {
            quote: { merchantId: scope.merchantId },
            state: { notIn: ['reconciliation_required', 'review_changed', 'failed'] },
            OR: [
              { storeOrderId: { not: null } },
              { shopifyOrderName: { not: null } },
              { vtexOrderGroup: { not: null } }
            ]
          }
        })
      ]);
      reply.header('Cache-Control', 'no-store');
      return { merchant_id: context.merchantId, catalog_count: catalogCount, event_count: eventCount,
        shopify_configured: Boolean(shopifySettings()),
        onboarding: {
          importedOffers: activeOfferCounts.reduce((sum, entry) => sum + entry._count._all, 0),
          publishedOffers: activeOfferCounts.find(entry => entry.storefrontCurrency === 'BRL')?._count._all ?? 0,
          hasAcceptedOrder: acceptedOrders.length > 0,
          hasConfirmedPayment: acceptedOrders.some(order => order.storePaid)
        },
        integrations: integrations.map(i => ({
          integration_id: i.id, store_url: i.storeUrl, revoked: !!i.revokedAt, platform: i.platform,
          external_checkout_enabled: i.externalCheckoutEnabled,
          ...(!i.revokedAt && i.shopify ? {
            shopify_catalog: { lastSyncAt: i.shopify.lastCatalogSyncAt, reauthorizationRequired: i.shopify.refreshExpiresAt <= credentials.now() }
          } : {}),
          ...(!i.revokedAt && i.vtex ? {
            vtex_catalog: { lastSyncAt: i.vtex.lastCatalogSyncAt, salesChannel: i.vtex.salesChannel, seller: i.vtex.seller }
          } : {}),
          ...(!i.revokedAt && i.platform === 'woocommerce' ? { php: phpRuntimeStatus(i.phpVersion, i.phpReportedAt) } : {})
        })) };
    });
    app.put(base + '/external-checkout', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, params.parse(request.params).merchantId, true);
      if (context.tenantId === 'demo-tenant') throw new AccessError(403, 'store_not_authorized');
      const input = z.object({ integration_id: z.string().uuid(), enabled: z.boolean() }).strict().parse(request.body);
      await db.$transaction(async tx => {
        const scope = { id: input.integration_id, merchantId: context.merchantId, tenantId: context.tenantId,
          revokedAt: null, OR: externalCheckoutPlatforms };
        const result = await tx.integration.updateMany({
          where: { ...scope, externalCheckoutEnabled: !input.enabled }, data: { externalCheckoutEnabled: input.enabled }
        });
        if (!result.count) {
          if (!await tx.integration.findFirst({ where: scope, select: { id: true } })) {
            throw new AccessError(404, 'integration_not_found');
          }
          return;
        }
        await tx.portalAudit.create({ data: {
          actorId: context.operatorId, operatorId: context.operatorId, merchantId: context.merchantId,
          action: 'external-checkout:' + (input.enabled ? 'enabled:' : 'disabled:') + input.integration_id
        } });
      });
      return reply.header('Cache-Control', 'no-store').code(204).send();
    });

    app.get(base + '/external-checkout/metrics', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, params.parse(request.params).merchantId);
      const where = { merchantId: context.merchantId, externalCheckoutOffered: true,
        createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60_000) } };
      const [eligibleQuotes, handoffs] = await db.$transaction([
        db.storefrontQuote.count({ where }),
        db.storefrontQuote.count({ where: { ...where, externalHandoffAt: { not: null } } })
      ]);
      return reply.header('Cache-Control', 'no-store').send({ windowDays: 30, eligibleQuotes, handoffs });
    });

    app.post(base + '/connection-codes', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, params.parse(request.params).merchantId, true);
      const input = z.object({ store_url: z.string().url().max(2048) }).strict().parse(request.body);
      reply.header('Cache-Control', 'no-store');
      return credentials.issueCode(context.tenantId, context.merchantId, input.store_url);
    });
    app.post(base + '/disconnect', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, params.parse(request.params).merchantId, true);
      const input = z.object({ integration_id: z.string().uuid() }).strict().parse(request.body);
      const result = await db.integration.updateMany({ where: { id: input.integration_id, merchantId: context.merchantId,
        tenantId: context.tenantId, revokedAt: null, platform: 'woocommerce' }, data: { revokedAt: credentials.now() } });
      if (result.count !== 1) throw new AccessError(404, 'integration_not_found');
      return reply.code(204).send();
    });
  }
}
