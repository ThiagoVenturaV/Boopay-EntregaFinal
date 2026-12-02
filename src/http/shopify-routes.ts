import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  exchangeShopifyCode, lockShopifyConnection, readShopifyCallback, sealShopifyTokenBundle,
  shopifyAuthorizationUrl, shopifyCallbackPath, shopifyDomain, shopifySettings
} from '../connectors/shopify/authorization';
import { syncShopifyCatalogStep } from '../connectors/shopify/catalog-sync';
import { checkBuyerOrigin } from '../security/buyer-session';
import { AccessError, hashToken, type CredentialService } from '../security/credentials';
import { newPortalToken, requirePortalSession } from '../security/portal-session';
import type { TenantAccess } from '../security/tenant-context';
import { requirePortalShopWriter } from './shop-context';

const merchant = z.object({ merchantId: z.coerce.number().int().positive().max(2_147_483_647) }).strict();
const integrationInput = z.object({ integrationId: z.string().uuid() }).strict();

export function shopifyRoutes(
  app: FastifyInstance, credentials: CredentialService, access: TenantAccess, transport: typeof fetch
) {
  const db = credentials.db;

  app.post('/api/portal/shops/stores/:merchantId/shopify/authorize', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const context = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const { shop } = z.object({ shop: shopifyDomain }).strict().parse(request.body);
    const settings = shopifySettings();
    if (!settings) throw new AccessError(503, 'shopify_not_configured');
    const existing = await db.shopifyConnection.findUnique({ where: { shop }, include: { integration: true } });
    if (existing && (existing.integration.merchantId !== merchantId || existing.integration.tenantId !== context.tenantId)) {
      throw new AccessError(409, 'shopify_shop_unavailable');
    }
    const state = newPortalToken();
    const now = credentials.now();
    await db.$transaction([
      db.shopifyAuthorization.deleteMany({ where: { expiresAt: { lte: now } } }),
      db.shopifyAuthorization.create({ data: {
        stateHash: hashToken(state), portalSession: session.tokenHash, shop, merchantId,
        tenantId: context.tenantId, expiresAt: new Date(now.getTime() + 10 * 60_000)
      } })
    ]);
    return reply.header('Cache-Control', 'no-store').send({ url: shopifyAuthorizationUrl(shop, state, settings) });
  });

  app.get(shopifyCallbackPath, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const session = await requirePortalSession(db, request, 'shops');
    const settings = shopifySettings();
    if (!settings) throw new AccessError(503, 'shopify_not_configured');
    const callback = readShopifyCallback(request.url, settings.clientSecret, credentials.now());
    const state = await db.shopifyAuthorization.findFirst({ where: {
      stateHash: hashToken(callback.state), shop: callback.shop, portalSession: session.tokenHash,
      expiresAt: { gt: credentials.now() }
    } });
    if (!state) throw new AccessError(401, 'shopify_authorization_expired');
    const context = await access.contextForOperator(session.operatorId, state.merchantId, true, true);
    if (context.tenantId !== state.tenantId) throw new AccessError(403, 'store_not_authorized');
    await db.$transaction(async tx => {
      // Shopify rotates the token pair for an app and shop. Serialize the exchange and database write.
      await lockShopifyConnection(tx, state.shop);
      const consumed = await tx.shopifyAuthorization.deleteMany({ where: {
        stateHash: state.stateHash, expiresAt: { gt: credentials.now() }
      } });
      if (!consumed.count) throw new AccessError(401, 'shopify_authorization_expired');
      const existing = await tx.shopifyConnection.findUnique({ where: { shop: state.shop }, include: { integration: true } });
      if (existing && (existing.integration.merchantId !== state.merchantId || existing.integration.tenantId !== state.tenantId)) {
        throw new AccessError(409, 'shopify_shop_unavailable');
      }
      const tokens = await exchangeShopifyCode(state.shop, callback.code, settings, transport);
      await requirePortalShopWriter(tx, session, state.merchantId, state.tenantId);
      const integration = existing ? await tx.integration.update({
        where: { id: existing.integrationId }, data: { revokedAt: null }
      }) : await tx.integration.create({ data: {
        tenantId: state.tenantId, merchantId: state.merchantId, platform: 'shopify',
        storeUrl: 'https://' + state.shop, encryptedSecret: '', tokenHash: hashToken(newPortalToken())
      } });
      const updates = sealShopifyTokenBundle(credentials, integration.id, tokens);
      await tx.shopifyConnection.upsert({
        where: { shop: state.shop }, create: { shop: state.shop, integrationId: integration.id, ...updates }, update: updates
      });
      await tx.portalAudit.create({ data: {
        actorId: session.operatorId, operatorId: session.operatorId, merchantId: state.merchantId, action: 'shopify:connected'
      } });
    }, { timeout: 12_000 });
    return reply.redirect('/shops?shopify=connected', 303);
  });

  app.post('/api/portal/shops/stores/:merchantId/shopify/sync', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const context = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const { integrationId } = integrationInput.parse(request.body);
    reply.header('Cache-Control', 'no-store');
    return syncShopifyCatalogStep(credentials, { integrationId, merchantId, tenantId: context.tenantId },
      tx => requirePortalShopWriter(tx, session, merchantId, context.tenantId), transport);
  });

  app.post('/api/portal/shops/stores/:merchantId/shopify/disconnect', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const context = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const { integrationId } = integrationInput.parse(request.body);
    const scope = { id: integrationId, merchantId, tenantId: context.tenantId, platform: 'shopify', revokedAt: null };
    const connection = await db.shopifyConnection.findFirst({ where: { integration: scope }, select: { shop: true } });
    if (!connection) throw new AccessError(404, 'integration_not_found');
    await db.$transaction(async tx => {
      await lockShopifyConnection(tx, connection.shop);
      const now = credentials.now();
      const result = await tx.integration.updateMany({ where: scope, data: { revokedAt: now, externalCheckoutEnabled: false } });
      if (!result.count) throw new AccessError(404, 'integration_not_found');
      await tx.shopifyConnection.update({ where: { integrationId }, data: {
        tokenBundle: '', accessExpiresAt: now, refreshExpiresAt: now, syncState: Prisma.DbNull, lastCatalogSyncAt: null
      } });
      await tx.managedCatalogStage.deleteMany({ where: { integrationId } });
      await tx.catalogItem.updateMany({ where: { integrationId, storefrontCurrency: { not: null } },
        data: { storefrontCurrency: null } });
      await tx.shopifyAuthorization.deleteMany({ where: { shop: connection.shop, merchantId, tenantId: context.tenantId } });
      await tx.portalAudit.create({ data: {
        actorId: session.operatorId, operatorId: session.operatorId, merchantId, action: 'shopify:disconnected'
      } });
    });
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });
}
