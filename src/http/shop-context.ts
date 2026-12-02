import type { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { checkBuyerOrigin } from '../security/buyer-session';
import { requirePortalSession } from '../security/portal-session';
import type { TenantAccess } from '../security/tenant-context';
import { bearer } from './connection-routes';
import { AccessError } from '../security/credentials';

export async function shopContext(
  db: PrismaClient, access: TenantAccess, request: FastifyRequest, portal: boolean, merchantId: number, write = false
) {
  if (!portal) return access.context(bearer(request), merchantId, write);
  checkBuyerOrigin(request, true);
  const session = await requirePortalSession(db, request, 'shops');
  return access.contextForOperator(session.operatorId, merchantId, write, true);
}

export async function requirePortalShopWriter(
  tx: Prisma.TransactionClient, session: { operatorId: string; tokenHash: string }, merchantId: number, tenantId: string
) {
  const grant = await tx.operatorGrant.findFirst({ where: {
    operatorId: session.operatorId, merchantId, role: 'writer',
    operator: { revokedAt: null, portalSessions: { some: { tokenHash: session.tokenHash, expiresAt: { gt: new Date() } } } },
    merchant: { tenantId, status: 'ativo' }
  }, select: { operatorId: true } });
  if (!grant) throw new AccessError(403, 'store_not_authorized');
}
