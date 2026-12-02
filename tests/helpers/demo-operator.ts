import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { TenantAccess } from '../../src/security/tenant-context';

export async function ensureDemoWriter(
  app: FastifyInstance,
  db: PrismaClient,
  adminToken: string
): Promise<{ token: string; merchantId: number }> {
  const merchant = await db.merchant.upsert({
    where: { email: 'demo@example.invalid' },
    update: { tenantId: 'demo-tenant', status: 'ativo' },
    create: {
      nome: 'Loja demonstração',
      razao_social: 'Dados sintéticos',
      email: 'demo@example.invalid',
      consumer_key: 'unused-demo',
      consumer_secretHash: 'unused-demo',
      tenantId: 'demo-tenant',
      status: 'ativo'
    }
  });
  const provision = await app.inject({
    method: 'POST',
    url: '/v1/admin/operators',
    headers: { authorization: `Bearer ${adminToken}` },
    payload: {
      display_name: 'Escritor demo teste',
      grants: [{ merchant_id: merchant.id, role: 'writer' }]
    }
  });
  if (provision.statusCode !== 200) {
    // Fallback via TenantAccess if admin path fails in a partial fixture.
    const access = new TenantAccess(db);
    const created = await access.upsertDemoOperator({
      email: `writer-${merchant.id}@boopay.local`,
      password: 'local-test-password-demo',
      merchantId: merchant.id,
      role: 'writer'
    });
    return { token: created.token, merchantId: merchant.id };
  }
  return { token: provision.json().token as string, merchantId: merchant.id };
}

export const writerAuth = (token: string) => ({ authorization: `Bearer ${token}` });
