import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lockVtexAccount, syncVtexCatalogStep } from '../connectors/vtex/catalog-sync';
import { verifyVtexCatalogAccess, vtexConnectionInput, vtexOrigin } from '../connectors/vtex/managed-catalog-api';
import { checkBuyerOrigin } from '../security/buyer-session';
import { AccessError, hashToken, type CredentialService } from '../security/credentials';
import { newPortalToken, requirePortalSession } from '../security/portal-session';
import type { TenantAccess } from '../security/tenant-context';
import { requirePortalShopWriter } from './shop-context';

const merchant = z.object({ merchantId: z.coerce.number().int().positive().max(2_147_483_647) }).strict();
const integration = z.object({ integrationId: z.string().uuid() }).strict();
const base = '/api/portal/shops/stores/:merchantId/vtex';

export function vtexRoutes(app: FastifyInstance, credentials: CredentialService, access: TenantAccess, transport: typeof fetch) {
  const db = credentials.db;
  app.post(base + '/connect', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const { tenantId } = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const input = vtexConnectionInput.parse(request.body);
    const identity = { account: input.account, salesChannel: input.salesChannel, seller: input.seller };
    await verifyVtexCatalogAccess(input, transport);
    const id = await db.$transaction(async tx => {
      await lockVtexAccount(tx, input.account);
      await requirePortalShopWriter(tx, session, merchantId, tenantId);
      const otherTenant = await tx.vtexConnection.findFirst({
        where: { account: input.account, integration: { tenantId: { not: tenantId } } }, select: { integrationId: true }
      });
      const existing = await tx.vtexConnection.findUnique({
        where: { account_salesChannel_seller: identity }, include: { integration: true }
      });
      if (otherTenant || (existing && existing.integration.merchantId !== merchantId)) {
        throw new AccessError(409, 'vtex_account_unavailable');
      }
      const store = existing ? await tx.integration.update({ where: { id: existing.integrationId }, data: { revokedAt: null } })
        : await tx.integration.create({ data: {
          tenantId, merchantId, storeUrl: vtexOrigin(input.account), platform: 'vtex', encryptedSecret: '',
          tokenHash: hashToken(newPortalToken())
        } });
      const encryptedKeys = credentials.sealVtexKeys(store.id, JSON.stringify({ appKey: input.appKey, appToken: input.appToken }));
      await tx.vtexConnection.upsert({
        where: { integrationId: store.id }, create: { integrationId: store.id, ...identity, encryptedKeys },
        update: { encryptedKeys, nextPage: 1, previousPageIds: null, syncStartedAt: null }
      });
      await tx.managedCatalogStage.deleteMany({ where: { integrationId: store.id } });
      await tx.portalAudit.create({ data: {
        actorId: session.operatorId, operatorId: session.operatorId, merchantId, action: 'vtex:connected'
      } });
      return store.id;
    });
    return reply.header('Cache-Control', 'no-store').code(200).send({ integrationId: id });
  });

  app.post(base + '/sync', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const { tenantId } = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const { integrationId } = integration.parse(request.body);
    reply.header('Cache-Control', 'no-store');
    return syncVtexCatalogStep(credentials, { integrationId, merchantId, tenantId },
      tx => requirePortalShopWriter(tx, session, merchantId, tenantId), transport);
  });

  app.post(base + '/disconnect', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const session = await requirePortalSession(db, request, 'shops');
    const { merchantId } = merchant.parse(request.params);
    const { tenantId } = await access.contextForOperator(session.operatorId, merchantId, true, true);
    const { integrationId } = integration.parse(request.body);
    const where = { id: integrationId, merchantId, tenantId, platform: 'vtex', revokedAt: null };
    const connection = await db.vtexConnection.findFirst({ where: { integration: where }, select: { account: true } });
    if (!connection) throw new AccessError(404, 'integration_not_found');
    await db.$transaction(async tx => {
      await lockVtexAccount(tx, connection.account);
      await requirePortalShopWriter(tx, session, merchantId, tenantId);
      const revoked = await tx.integration.updateMany({ where, data: {
        revokedAt: credentials.now(), externalCheckoutEnabled: false
      } });
      if (!revoked.count) throw new AccessError(404, 'integration_not_found');
      await tx.vtexConnection.update({ where: { integrationId }, data: {
        encryptedKeys: '', nextPage: 1, previousPageIds: null, syncStartedAt: null, lastCatalogSyncAt: null
      } });
      await tx.managedCatalogStage.deleteMany({ where: { integrationId } });
      await tx.catalogItem.updateMany({ where: { integrationId, storefrontCurrency: { not: null } }, data: { storefrontCurrency: null } });
      await tx.portalAudit.create({ data: {
        actorId: session.operatorId, operatorId: session.operatorId, merchantId, action: 'vtex:disconnected'
      } });
    });
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });
}
