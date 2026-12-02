import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AccessError, hashToken } from './credentials';
import {
  DEMO_TEST_USER_EMAIL_DEFAULT,
  hashPassword,
  normalizeDemoEmail,
  verifyPassword
} from './demo-auth';

export const operatorInput = z.object({ display_name: z.string().min(1).max(100),
  grants: z.array(z.object({ merchant_id: z.number().int().positive(), role: z.enum(['reader', 'writer']) }).strict())
    .min(1).max(50) }).strict().superRefine((input, ctx) => {
      if (new Set(input.grants.map(g => g.merchant_id)).size !== input.grants.length)
        ctx.addIssue({ code: 'custom', message: 'duplicate_store_grant' });
    });

/** Credentials and memberships are resolved per request; no caller-supplied tenant or shared context cache. */
export class TenantAccess {
  constructor(private readonly db: PrismaClient, private readonly now: () => Date = () => new Date()) {}
  async provision(input: unknown) {
    const parsed = operatorInput.parse(input);
    const token = randomBytes(32).toString('base64url');
    return this.db.$transaction(async tx => {
      const stores = await tx.merchant.findMany({ where: { id: { in: parsed.grants.map(g => g.merchant_id) },
        tenantId: { not: null }, status: 'ativo' } });
      if (stores.length !== parsed.grants.length) throw new AccessError(403, 'store_not_authorized');
      const operator = await tx.operator.create({ data: { displayName: parsed.display_name, tokenHash: hashToken(token),
        grants: { create: parsed.grants.map(g => ({ merchantId: g.merchant_id, role: g.role })) } } });
      return { operator_id: operator.id, token };
    });
  }
  /** Upsert the non-production demo operator (email/password → rotating bearer). */
  async upsertDemoOperator(input: {
    email?: string;
    password: string;
    displayName?: string;
    merchantId: number;
    role?: 'reader' | 'writer';
  }) {
    if (input.password.length < 12) throw new AccessError(400, 'demo_password_too_short');
    const email = normalizeDemoEmail(input.email || DEMO_TEST_USER_EMAIL_DEFAULT);
    const merchant = await this.db.merchant.findUnique({ where: { id: input.merchantId } });
    if (merchant?.tenantId !== 'demo-tenant' || merchant.status !== 'ativo') throw new AccessError(403, 'store_not_authorized');
    const role = input.role || 'writer';
    const passwordHash = hashPassword(input.password);
    const token = randomBytes(32).toString('base64url');
    const existing = await this.db.operator.findUnique({
      where: { email }, include: { grants: { include: { merchant: true } } }
    });
    if (existing) {
      if (!existing.passwordHash || existing.oidcSubject || existing.platformAdmin ||
        existing.grants.some(grant => grant.merchant.tenantId !== 'demo-tenant')) {
        throw new AccessError(409, 'demo_identity_conflict');
      }
      await this.db.$transaction(async tx => {
        await tx.operator.update({
          where: { id: existing.id },
          data: {
            displayName: input.displayName || existing.displayName,
            passwordHash,
            tokenHash: hashToken(token),
            revokedAt: null
          }
        });
        await tx.operatorGrant.upsert({
          where: { operatorId_merchantId: { operatorId: existing.id, merchantId: input.merchantId } },
          create: { operatorId: existing.id, merchantId: input.merchantId, role },
          update: { role }
        });
      });
      return { operator_id: existing.id, email, token, rotated: true as const };
    }
    const operator = await this.db.operator.create({
      data: {
        displayName: input.displayName || 'Operador demo (teste)',
        email,
        passwordHash,
        tokenHash: hashToken(token),
        grants: { create: [{ merchantId: input.merchantId, role }] }
      }
    });
    return { operator_id: operator.id, email, token, rotated: false as const };
  }
  /** Verify demo email/password and rotate the operator bearer (plaintext returned once). */
  async loginWithPassword(emailRaw: string, password: string) {
    const email = normalizeDemoEmail(emailRaw);
    const operator = await this.db.operator.findUnique({
      where: { email }, include: { grants: { include: { merchant: true } } }
    });
    if (!operator?.passwordHash || operator.revokedAt || operator.oidcSubject || operator.platformAdmin ||
      operator.grants.length === 0 ||
      operator.grants.some(grant => grant.merchant.tenantId !== 'demo-tenant' || grant.merchant.status !== 'ativo') ||
      !verifyPassword(password, operator.passwordHash)) {
      throw new AccessError(401, 'invalid_demo_credentials');
    }
    const token = randomBytes(32).toString('base64url');
    await this.db.operator.update({
      where: { id: operator.id },
      data: { tokenHash: hashToken(token) }
    });
    return {
      operator_id: operator.id,
      email,
      display_name: operator.displayName,
      token
    };
  }
  async authenticate(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AccessError(401, 'invalid_operator_credentials');
    const operator = await this.db.operator.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!operator || operator.revokedAt) throw new AccessError(401, 'invalid_operator_credentials');
    return operator;
  }
  async context(token: string, merchantId: number, write = false) {
    const operator = await this.authenticate(token);
    return this.contextForOperator(operator.id, merchantId, write);
  }

  async contextForOperator(operatorId: string, merchantId: number, write = false, realPortal = false) {
    const grant = await this.db.operatorGrant.findUnique({ where: { operatorId_merchantId: { operatorId, merchantId } },
      include: { merchant: true } });
    if (!grant || !grant.merchant.tenantId || grant.merchant.status !== 'ativo' ||
      (realPortal && grant.merchant.tenantId === 'demo-tenant') ||
      !['reader', 'writer'].includes(grant.role) || (write && grant.role !== 'writer'))
      throw new AccessError(403, 'store_not_authorized');
    return Object.freeze({ operatorId, merchantId, tenantId: grant.merchant.tenantId, role: grant.role });
  }
  async stores(token: string) {
    const operator = await this.authenticate(token);
    const grants = await this.db.operatorGrant.findMany({ where: { operatorId: operator.id,
      role: { in: ['reader', 'writer'] }, merchant: { tenantId: { not: null }, status: 'ativo' } },
      include: { merchant: true }, orderBy: { merchantId: 'asc' } });
    return grants.map(g => ({ merchant_id: g.merchantId, tenant_id: g.merchant.tenantId, name: g.merchant.nome, role: g.role }));
  }
  async revoke(operatorId: string) {
    await this.db.operator.update({ where: { id: operatorId }, data: { revokedAt: this.now() } });
  }
}
