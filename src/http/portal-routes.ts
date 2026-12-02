import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { checkBuyerOrigin } from '../security/buyer-session';
import { AccessError, hashToken } from '../security/credentials';
import { newPortalToken, requirePortalSession } from '../security/portal-session';
import type { TenantAccess } from '../security/tenant-context';
import { shopContext } from './shop-context';

const storeParams = z.object({ merchantId: z.coerce.number().int().positive().max(2_147_483_647) }).strict();

export function portalRoutes(app: FastifyInstance, db: PrismaClient, access: TenantAccess) {
  app.get('/api/portal/shops/stores', async (request, reply) => {
    const session = await requirePortalSession(db, request, 'shops');
    const grants = await db.operatorGrant.findMany({
      where: {
        operatorId: session.operatorId, role: { in: ['reader', 'writer'] },
        merchant: { tenantId: { not: null }, NOT: { tenantId: 'demo-tenant' }, status: 'ativo' }
      },
      orderBy: { merchantId: 'asc' },
      select: { role: true, merchant: { select: { id: true, nome: true } } }
    });
    return reply.header('Cache-Control', 'no-store').send({
      stores: grants.map(grant => ({ id: grant.merchant.id, name: grant.merchant.nome, role: grant.role }))
    });
  });

  app.get('/api/portal/shops/stores/:merchantId/orders', async (request, reply) => {
    const { merchantId } = storeParams.parse(request.params);
    const context = await shopContext(db, access, request, true, merchantId);
    const { reference } = z.object({ reference: z.string().uuid().optional() }).strict().parse(request.query);
    const orders = await db.storefrontOrder.findMany({
      where: { id: reference, quote: { merchantId: context.merchantId } },
      take: 20,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, state: true, storePaid: true, createdAt: true,
        storeOrderId: true, shopifyOrderName: true, vtexOrderGroup: true,
        review: { select: { totalCents: true } }
      }
    });
    return reply.header('Cache-Control', 'no-store').send({
      items: orders.map(order => ({
        reference: order.id,
        storeReference: order.shopifyOrderName ?? (order.state === 'reconciliation_required' ? null : order.vtexOrderGroup)
          ?? (order.storeOrderId === null ? null : String(order.storeOrderId)),
        state: order.state,
        paid: order.storePaid,
        totalCents: Number(order.review.totalCents),
        createdAt: order.createdAt.toISOString()
      }))
    });
  });

  app.get('/api/portal/admin/stores', async (request, reply) => {
    await requirePortalSession(db, request, 'admin');
    const { after } = z.object({
      after: z.coerce.number().int().min(0).max(2_147_483_647).default(0)
    }).strict().parse(request.query);
    const stores = await db.merchant.findMany({
      where: { id: { gt: after }, tenantId: { not: null }, NOT: { tenantId: 'demo-tenant' } },
      take: 51,
      orderBy: { id: 'asc' },
      select: {
        id: true, nome: true, status: true,
        integrations: { select: { id: true, revokedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
        operatorGrants: { select: {
          role: true,
          operator: { select: { id: true, displayName: true, revokedAt: true, oidcSubject: true } }
        } }
      }
    });
    return reply.header('Cache-Control', 'no-store').send({
      stores: stores.slice(0, 50).map(store => ({
        id: store.id, name: store.nome, status: store.status,
        integrations: store.integrations,
        access: store.operatorGrants.filter(grant => grant.operator.oidcSubject !== null).map(grant => ({
          operatorId: grant.operator.id, name: grant.operator.displayName,
          revoked: grant.operator.revokedAt !== null, role: grant.role
        }))
      })),
      next: stores.length > 50 ? stores[49].id : null
    });
  });

  app.put('/api/portal/admin/stores/:merchantId/access', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { operatorId: actorId } = await requirePortalSession(db, request, 'admin');
    const { merchantId } = storeParams.parse(request.params);
    const input = z.object({
      subject: z.string().trim().min(1).max(255),
      displayName: z.string().trim().min(1).max(100),
      role: z.enum(['reader', 'writer'])
    }).strict().parse(request.body);
    const issuer = process.env.BOOPAY_OIDC_ISSUER;
    if (!issuer) throw new AccessError(503, 'portal_oidc_unconfigured');
    await db.$transaction(async tx => {
      const store = await tx.merchant.findFirst({
        where: { id: merchantId, status: 'ativo', tenantId: { not: null }, NOT: { tenantId: 'demo-tenant' } }
      });
      if (!store) throw new AccessError(404, 'store_not_found');
      const identity = { oidcIssuer: issuer, oidcSubject: input.subject };
      const operator = await tx.operator.upsert({
        where: { oidcIssuer_oidcSubject: identity }, update: {},
        create: { ...identity, displayName: input.displayName, tokenHash: hashToken(newPortalToken()) }
      });
      if (operator.revokedAt || operator.passwordHash) throw new AccessError(409, 'operator_inactive');
      await tx.operatorGrant.upsert({
        where: { operatorId_merchantId: { operatorId: operator.id, merchantId } },
        create: { operatorId: operator.id, merchantId, role: input.role },
        update: { role: input.role }
      });
      await tx.portalAudit.create({ data: { actorId, merchantId, operatorId: operator.id, action: 'grant:' + input.role } });
    });
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });

  app.delete('/api/portal/admin/stores/:merchantId/access/:operatorId', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { operatorId: actorId } = await requirePortalSession(db, request, 'admin');
    const { merchantId, operatorId } = storeParams.extend({ operatorId: z.string().uuid() }).parse(request.params);
    await db.$transaction(async tx => {
      const removed = await tx.operatorGrant.deleteMany({ where: {
        operatorId, merchantId, operator: { oidcSubject: { not: null } },
        merchant: { tenantId: { not: null }, NOT: { tenantId: 'demo-tenant' } }
      } });
      if (!removed.count) throw new AccessError(404, 'store_access_not_found');
      await tx.portalAudit.create({ data: { actorId, merchantId, operatorId, action: 'revoke' } });
    });
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });
}
