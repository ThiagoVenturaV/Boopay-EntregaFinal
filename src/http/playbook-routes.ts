import { buyerSessionsRequired } from '../security/buyer-session';
import { Prisma, PrismaClient } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AccessError } from '../security/credentials';
import { TenantAccess } from '../security/tenant-context';
import { shopContext } from './shop-context';
import { answerFromPlaybook } from '../commerce/sales-topics';
import { salesTopics } from '../commerce/storefront-wire';

const storeParams = z.object({ merchantId: z.coerce.number().int().positive() });
const rule = z.object({
  keywords: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  answer: z.string().trim().min(1).max(600)
}).strict();
const publishedSchema = z.object({ version: z.number().int(), rules: z.array(rule) });
const emptyDraft = { training: '', rules: [] };
const productQuestion = z.object({
  productId: z.string().uuid(),
  question: z.string().trim().min(1).max(500)
}).strict();

export function playbookRoutes(app: FastifyInstance, db: PrismaClient, access: TenantAccess) {

  async function readOffer(productId: string, merchantId?: number, tenantId?: string, storefront = false) {
    const item = await db.catalogItem.findFirst({
      where: {
        id: productId,
        deleted: false,
        ...(storefront ? { storefrontCurrency: 'BRL' } : {}),
        integration: { merchantId, tenantId, revokedAt: null, merchant: { status: 'ativo' } }
      },
      select: {
        integration: { select: {
          tenantId: true,
          merchant: { select: { id: true, nome: true, tenantId: true, salesPlaybook: { select: { published: true } } } }
        } }
      }
    });
    if (!item || item.integration.tenantId !== item.integration.merchant.tenantId ||
      (storefront && item.integration.tenantId === 'demo-tenant')) {
      throw new AccessError(404, 'offer_not_found');
    }
    return item.integration.merchant;
  }

  const bases = [
    { base: '/v1/operator/stores/:merchantId/playbook', portal: false },
    { base: '/api/portal/shops/stores/:merchantId/playbook', portal: true }
  ];
  for (const { base, portal } of bases) {
    app.get(base, async (request, reply) => {
      const context = await shopContext(db, access, request, portal, storeParams.parse(request.params).merchantId, true);
      const state = await db.salesPlaybook.findUnique({ where: { merchantId: context.merchantId } });
      reply.header('Cache-Control', 'no-store');
      return {
        revision: state?.revision ?? 0,
        draft: state?.draft ?? emptyDraft,
        publishedVersion: state?.published ? publishedSchema.parse(state.published).version : null,
        canRestore: Boolean(state?.previous)
      };
    });

    app.put(base, async (request, reply) => {
      const context = await shopContext(db, access, request, portal, storeParams.parse(request.params).merchantId, true);
      const input = z.object({
        revision: z.number().int().nonnegative(),
        training: z.string().trim().max(40000),
        rules: z.array(rule).max(20)
      }).strict().parse(request.body);
      const draft = { training: input.training, rules: input.rules };
      if (input.revision === 0) {
        const created = await db.salesPlaybook.createMany({
          data: { merchantId: context.merchantId, draft, updatedBy: context.operatorId },
          skipDuplicates: true
        });
        if (!created.count) throw new AccessError(409, 'playbook_revision_conflict');
      } else {
        const updated = await db.salesPlaybook.updateMany({
          where: { merchantId: context.merchantId, revision: input.revision },
          data: { draft, revision: { increment: 1 }, updatedBy: context.operatorId }
        });
        if (!updated.count) throw new AccessError(409, 'playbook_revision_conflict');
      }
      reply.header('Cache-Control', 'no-store');
      return { revision: input.revision + 1 };
    });

    app.post(base + '/publication', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, storeParams.parse(request.params).merchantId, true);
      const input = z.object({
        revision: z.number().int().positive(),
        action: z.enum(['publish', 'restore', 'unpublish'])
      }).strict().parse(request.body);
      const state = await db.salesPlaybook.findUnique({ where: { merchantId: context.merchantId } });
      if (!state || state.revision !== input.revision) throw new AccessError(409, 'playbook_revision_conflict');

      let publication: Prisma.InputJsonValue | typeof Prisma.DbNull = Prisma.DbNull;
      if (input.action === 'publish') {
        const { rules } = z.object({ rules: z.array(rule).min(1) }).parse(state.draft);
        publication = { version: input.revision + 1, rules };
      } else if (input.action === 'restore') {
        if (!state.previous) throw new AccessError(409, 'playbook_no_previous_publication');
        publication = publishedSchema.parse(state.previous);
      } else if (!state.published) {
        throw new AccessError(409, 'playbook_not_published');
      }
      const updated = await db.salesPlaybook.updateMany({
        where: { merchantId: context.merchantId, revision: input.revision },
        data: {
          published: publication,
          previous: state.published ?? Prisma.DbNull,
          revision: { increment: 1 },
          updatedBy: context.operatorId
        }
      });
      if (!updated.count) throw new AccessError(409, 'playbook_revision_conflict');
      reply.header('Cache-Control', 'no-store');
      return { revision: input.revision + 1 };
    });

    app.post(base + '/preview', async (request, reply) => {
      const context = await shopContext(db, access, request, portal, storeParams.parse(request.params).merchantId, true);
      const input = productQuestion.extend({ rules: z.array(rule).max(20) }).parse(request.body);
      const merchant = await readOffer(input.productId, context.merchantId, context.tenantId);
      reply.header('Cache-Control', 'no-store');
      return { seller: merchant.nome, answer: answerFromPlaybook(input.rules, input.question) };
    });
  }

  // A public offer identifies exactly one seller. Raw training and drafts stay in the operator console.
  const answerRoutes = [
    { path: '/api/offers/:productId/sales-answer', storefront: false },
    { path: '/api/storefront/offers/:productId/sales-answer', storefront: true }
  ];
  for (const { path, storefront } of answerRoutes) {
    app.post(path, async (request, reply) => {
      const { productId } = productQuestion.pick({ productId: true }).parse(request.params);
      const input = productQuestion.pick({ question: true });
      const { question, topic } = storefront ? input.extend({ topic: z.enum(salesTopics).optional() }).parse(request.body)
        : { ...input.parse(request.body), topic: undefined };
      const tenantId = !storefront && buyerSessionsRequired() ? 'demo-tenant' : undefined;
      const merchant = await readOffer(productId, undefined, tenantId, storefront);
      const publication = publishedSchema.nullable().parse(merchant.salesPlaybook?.published ?? null);
      reply.header('Cache-Control', 'no-store');
      return { seller: merchant.nome, answer: answerFromPlaybook(publication?.rules ?? [], question, topic),
        playbookVersion: publication?.version ?? null };
    });
  }
}
