import { checkBuyerOrigin, requireBuyerCheckout } from '../security/buyer-session';
import { PrismaClient } from '@prisma/client';
import { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { DEMO_PRODUCTS } from '../commerce/catalog-data';
import { CheckoutService } from '../checkout/checkout-service';
import { CdpService } from '../cdp/service';
import { attributeTouches } from '../attribution/multitouch';
import {
  aiQuality,
  cartFunnel,
  executiveRevenue,
  filterProducts,
  geoSummary,
  productsToCsv,
  type ProductRow
} from '../dashboard/metrics';
import {
  createStripePaymentIntent,
  parseStripeEvent,
  stripeSecretFromEnv,
  stripeTestSecretFromEnv,
  stripeWebhookSecretFromEnv,
  StripeProviderError,
  StripeNotConfigured,
  verifyStripeSignature
} from '../payments/stripe';
import {
  cancelStripePayment,
  reconcileStripePayment,
  recordStripeWebhookState,
  refundStripePayment,
  StripeReconciliationError
} from '../payments/reconciliation';
import {
  buildProfile360,
  type ProfileCart,
  type ProfileObservedCategory
} from '../projections/profile360';
import { AccessError, equalSecret } from '../security/credentials';
import { TenantAccess } from '../security/tenant-context';
import { bearer } from './connection-routes';

const ABANDON_AFTER_MS = 60 * 60 * 1000;
const PROFILE_DAY_MS = 24 * 60 * 60 * 1000;
const profileOrderStatuses = [
  'PAID_SANDBOX',
  'PAID_STRIPE',
  'PARTIALLY_REFUNDED',
  'REFUND_PENDING',
  'REFUNDED'
];
const orderItemsSchema = z.array(z.record(z.string(), z.unknown()));

function categoriesFromOrder(itemsJson: string, updatedAt: string) {
  let decoded: unknown;
  try {
    decoded = JSON.parse(itemsJson);
  } catch (error) {
    if (error instanceof SyntaxError) return { available: false, categories: [] };
    throw error;
  }
  const parsed = orderItemsSchema.safeParse(decoded);
  if (!parsed.success) return { available: false, categories: [] };
  return {
    available: true,
    categories: parsed.data.flatMap(item =>
      typeof item.category === 'string' && item.category.trim()
        ? [{ value: item.category.trim(), source: 'chat_order_items', updatedAt }]
        : []
    )
  };
}

const demoCatalogRows = (): ProductRow[] =>
  DEMO_PRODUCTS.map(product => ({
    sku: product.sku,
    name: product.name,
    category: product.category,
    priceCents: product.priceCents,
    stock: product.stock,
    inStock: product.inStock,
    geoScore: product.geoScore,
    source: product.source
  }));

async function catalogRowsForTenant(db: PrismaClient, tenantId: string): Promise<ProductRow[]> {
  const items = await db.catalogItem.findMany({
    where: { deleted: false, integration: { tenantId } },
    orderBy: { updatedAt: 'desc' },
    take: 100
  });
  const synced: ProductRow[] = [];
  for (const item of items) {
    try {
      const snap = JSON.parse(item.snapshot) as {
        sku?: string;
        name?: string;
        price?: string | number;
        stock?: number;
        in_stock?: boolean;
        categories?: Array<{ name?: string }>;
        geoScore?: number;
      };
      const priceCents = Math.round(parseFloat(String(snap.price || '0')) * 100);
      if (!snap.name || !(priceCents > 0)) continue;
      synced.push({
        sku: snap.sku || `WOO-${item.sourceId}`,
        name: String(snap.name),
        category: snap.categories?.[0]?.name || 'Catálogo Sincronizado',
        priceCents,
        stock: typeof snap.stock === 'number' ? snap.stock : snap.in_stock ? 15 : 0,
        inStock: Boolean(snap.in_stock ?? true),
        geoScore: typeof snap.geoScore === 'number' ? snap.geoScore : 95,
        source: 'woocommerce'
      });
    } catch {
      // ignore malformed snapshot
    }
  }
  return synced.length > 0 ? [...synced, ...demoCatalogRows()] : demoCatalogRows();
}

export function s3Routes(app: FastifyInstance, db: PrismaClient, access: TenantAccess, adminToken: string, cdp: CdpService) {
  const authorizeSandbox = async (
    request: Parameters<typeof bearer>[0],
    roles: Array<'reader' | 'writer'> = ['reader', 'writer']
  ) => {
    const token = bearer(request);
    if (adminToken.length >= 32 && equalSecret(token, adminToken)) return;
    const operator = await access.authenticate(token);
    const grant = await db.operatorGrant.findFirst({
      where: {
        operatorId: operator.id,
        role: { in: roles },
        merchant: { tenantId: 'demo-tenant', status: 'ativo' }
      }
    });
    if (!grant) throw new AccessError(403, 'store_not_authorized');
  };
  const checkout = new CheckoutService(db);
  const writeSandbox = (request: Parameters<typeof bearer>[0]) => authorizeSandbox(request, ['writer']);
  const paymentError = (error: unknown, reply: FastifyReply) => {
    if (error instanceof StripeReconciliationError) return reply.code(error.statusCode).send({ error: error.code });
    if (error instanceof StripeProviderError) {
      const status = error.code === 'stripe_provider_rejected' ? error.statusCode : 502;
      return reply.code(status).send({ error: error.code });
    }
    if (error instanceof StripeNotConfigured) return reply.code(503).send({ error: error.code });
    throw error;
  };

  app.post('/api/payments/stripe/initialize', async (request, reply) => {
    await authorizeSandbox(request, ['reader', 'writer']);
    const input = z.object({
      sessionId: z.string().uuid(),
      email: z.string().email()
    }).strict().parse(request.body);
    checkBuyerOrigin(request);
    await requireBuyerCheckout(db, request, input.sessionId);
    const session = await checkout.getSession(input.sessionId);
    if (session.totalCents <= 0) return reply.code(409).send({ error: 'empty_cart' });
    const secret = stripeSecretFromEnv();
    if (secret && !secret.startsWith('sk_test_')) {
      return reply.code(503).send({ error: 'stripe_test_mode_required' });
    }
    if (!session.quoteHash) return reply.code(409).send({ error: 'quote_hash_required' });
    try {
      const created = await createStripePaymentIntent({
        secret,
        amountMinor: session.totalCents,
        currency: 'brl',
        sessionId: session.id,
        quoteHash: session.quoteHash
      });
      await db.stripeAttempt.upsert({
        where: { paymentIntentId: created.id },
        create: {
          paymentIntentId: created.id,
          sessionId: session.id,
          tenantId: session.tenantId,
          email: input.email,
          amountMinor: session.totalCents,
          currency: 'brl',
          quoteHash: session.quoteHash,
          status: created.status || 'requires_payment_method'
        },
        update: {
          email: input.email,
          amountMinor: session.totalCents,
          quoteHash: session.quoteHash,
          status: created.status || 'requires_payment_method'
        }
      });
      await checkout.setPayment(session.id, { paymentMethod: 'stripe', paymentToken: `stripe:${created.id}` });
      await db.profileIdentity.upsert({
        where: {
          tenantId_conversationId: {
            tenantId: session.tenantId,
            conversationId: session.conversationId
          }
        },
        create: {
          tenantId: session.tenantId,
          conversationId: session.conversationId,
          email: input.email,
          consentProfiling: false
        },
        update: {
          email: input.email
        }
      });
      reply.header('Cache-Control', 'no-store');
      // Não devolve clientSecret no JSON da demo; a Intent fica ligada à sessão no servidor.
      return {
        paymentIntentId: created.id,
        clientSecretConfigured: Boolean(created.clientSecret),
        currency: 'brl',
        amountMinor: session.totalCents
      };
    } catch (error) {
      if (error instanceof StripeNotConfigured) return reply.code(503).send({ error: error.code });
      return reply.code(502).send({ error: 'stripe_initialize_failed' });
    }
  });

  app.post('/api/payments/stripe/reconcile', async (request, reply) => {
    await writeSandbox(request);
    reply.header('Cache-Control', 'no-store');
    const input = z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }).strict().parse(request.body);
    const secret = stripeTestSecretFromEnv();
    if (!secret) return reply.code(503).send({ error: 'stripe_test_mode_required' });
    try {
      return await reconcileStripePayment({ db, secret, paymentIntentId: input.paymentIntentId });
    } catch (error) {
      return paymentError(error, reply);
    }
  });

  app.post('/api/payments/stripe/cancel', async (request, reply) => {
    await writeSandbox(request);
    reply.header('Cache-Control', 'no-store');
    const input = z.object({
      paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
      reference: z.string().uuid()
    }).strict().parse(request.body);
    const secret = stripeTestSecretFromEnv();
    if (!secret) return reply.code(503).send({ error: 'stripe_test_mode_required' });
    try {
      return await cancelStripePayment({ db, secret, ...input });
    } catch (error) {
      return paymentError(error, reply);
    }
  });

  app.post('/api/payments/stripe/refund', async (request, reply) => {
    await writeSandbox(request);
    reply.header('Cache-Control', 'no-store');
    const input = z.object({
      paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
      reference: z.string().uuid(),
      amountMinor: z.number().int().positive()
    }).strict().parse(request.body);
    const secret = stripeTestSecretFromEnv();
    if (!secret) return reply.code(503).send({ error: 'stripe_test_mode_required' });
    try {
      return await refundStripePayment({ db, secret, ...input });
    } catch (error) {
      return paymentError(error, reply);
    }
  });

  app.post('/api/payments/stripe/webhook', async (request, reply) => {
    const secret = stripeWebhookSecretFromEnv();
    const raw = request.boopayRawBody;
    const signature = request.headers['stripe-signature'];
    if (!secret || !raw || !verifyStripeSignature(raw, Array.isArray(signature) ? signature[0] : signature, secret)) {
      return reply.code(401).send({ error: 'invalid_signature' });
    }
    const event = parseStripeEvent(raw);
    const attempt = await db.stripeAttempt.findUnique({ where: { paymentIntentId: event.paymentIntentId } });
    const acceptedEvents = new Set([
      'payment_intent.succeeded',
      'payment_intent.payment_failed',
      'payment_intent.processing',
      'payment_intent.canceled',
      'charge.refunded',
      'refund.created',
      'refund.updated'
    ]);
    if (!acceptedEvents.has(event.type)) return { duplicate: false, status: 'ignored' };
    if (await db.stripeEvent.findUnique({ where: { id: event.id } })) {
      return { duplicate: true, paymentIntentId: event.paymentIntentId, status: 'duplicate' };
    }
    const refundEvent = ['charge.refunded', 'refund.created', 'refund.updated'].includes(event.type);
    if (!attempt || (!refundEvent && attempt.amountMinor !== event.amount)
      || attempt.currency !== event.currency.toLowerCase()) {
      return reply.code(409).send({ error: 'stripe_amount_mismatch' });
    }
    if (event.sessionId && event.sessionId !== attempt.sessionId) {
      return reply.code(409).send({ error: 'stripe_session_mismatch' });
    }
    const order = await db.chatOrder.findUnique({ where: { paymentIntentId: event.paymentIntentId } });
    if (!order || order.paymentMethod !== 'stripe' || order.checkoutSessionId !== attempt.sessionId) {
      return reply.code(409).send({ error: 'stripe_order_not_ready' });
    }
    if (order.totalCents !== attempt.amountMinor) {
      return reply.code(409).send({ error: 'stripe_amount_mismatch' });
    }
    if (attempt.quoteHash && order.quoteHash !== attempt.quoteHash) {
      return reply.code(409).send({ error: 'stripe_quote_mismatch' });
    }
    const paid = event.type === 'payment_intent.succeeded';
    const refundable = ['PAID_STRIPE', 'PARTIALLY_REFUNDED', 'REFUND_PENDING', 'REFUNDED'].includes(order.paymentStatus);
    if (paid && !['PENDING_STRIPE', 'PAID_STRIPE'].includes(order.paymentStatus)) {
      return reply.code(409).send({ error: 'stripe_order_not_ready' });
    }
    if (refundEvent && !refundable) {
      return reply.code(409).send({ error: 'stripe_order_not_ready' });
    }
    let state: { id: string; amount: number; currency: string; status: string };
    let refundedAmountMinor = attempt.refundedAmountMinor;
    let pendingRefundIncrementMinor: number | undefined;
    if (event.type === 'refund.updated') {
      const secret = stripeTestSecretFromEnv();
      if (!secret) return reply.code(503).send({ error: 'stripe_test_mode_required' });
      try {
        const reconciled = await reconcileStripePayment({ db, secret, paymentIntentId: event.paymentIntentId });
        state = {
          id: event.paymentIntentId,
          amount: attempt.amountMinor,
          currency: attempt.currency,
          status: reconciled.providerStatus
        };
        refundedAmountMinor = reconciled.refundedAmountMinor;
      } catch (error) {
        return paymentError(error, reply);
      }
    } else if (event.type === 'refund.created') {
      if (!Number.isSafeInteger(event.amount) || event.amount <= 0) {
        return reply.code(409).send({ error: 'stripe_refund_amount_missing' });
      }
      pendingRefundIncrementMinor = ['failed', 'canceled'].includes(event.status) ? undefined : event.amount;
      state = {
        id: event.paymentIntentId,
        amount: attempt.amountMinor,
        currency: attempt.currency,
        status: 'succeeded'
      };
    } else {
      let providerStatus: string;
      switch (event.type) {
        case 'payment_intent.succeeded': providerStatus = 'succeeded'; break;
        case 'payment_intent.payment_failed': providerStatus = 'requires_payment_method'; break;
        case 'payment_intent.processing': providerStatus = 'processing'; break;
        case 'payment_intent.canceled': providerStatus = 'canceled'; break;
        case 'charge.refunded': providerStatus = 'succeeded'; break;
        default: return { duplicate: false, status: 'ignored' };
      }
      state = {
        id: event.paymentIntentId,
        amount: attempt.amountMinor,
        currency: attempt.currency,
        status: providerStatus
      };
      if (event.type === 'charge.refunded') {
        if (event.amountRefunded === null) return reply.code(409).send({ error: 'stripe_refund_amount_missing' });
        refundedAmountMinor = event.amountRefunded;
      }
    }
    try {
      const result = await recordStripeWebhookState({
        db,
        eventId: event.id,
        eventName: event.type,
        paymentIntentId: event.paymentIntentId,
        state,
        refundedAmountMinor,
        pendingRefundIncrementMinor
      });
      return {
        duplicate: 'duplicate' in result && result.duplicate,
        paymentIntentId: result.paymentIntentId,
        status: ('duplicate' in result && result.duplicate)
          ? 'duplicate'
          : pendingRefundIncrementMinor !== undefined ? 'refund_pending' : result.status,
        orderStatus: result.orderStatus
      };
    } catch (error) {
      return paymentError(error, reply);
    }
  });

  app.get('/api/dashboard/sandbox', async (request, reply) => {
    z.object({}).strict().parse(request.query);
    await authorizeSandbox(request);
    reply.header('Cache-Control', 'no-store');
    return sandboxDashboard(db, 'demo-tenant');
  });

  app.get('/api/dashboard/sandbox/products.csv', async (request, reply) => {
    await authorizeSandbox(request);
    const filter = z.object({
      category: z.string().min(1).max(80).optional(),
      q: z.string().min(1).max(80).optional()
    }).strict().parse(request.query);
    const rows = filterProducts(await catalogRowsForTenant(db, 'demo-tenant'), filter);
    reply.header('Cache-Control', 'no-store').type('text/csv; charset=utf-8');
    return productsToCsv(rows);
  });

  app.get('/api/profile/:conversationId', async (request, reply) => {
    const conversationId = z.object({ conversationId: z.string().min(8).max(80) }).strict().parse(request.params).conversationId;
    const { tenantId } = await authorizeProfile(db, access, bearer(request), conversationId, false);
    reply.header('Cache-Control', 'no-store');
    return profileFor(db, tenantId, conversationId, cdp);
  });

  app.post('/api/profile/:conversationId/erase', async (request, reply) => {
    const conversationId = z.object({ conversationId: z.string().min(8).max(80) }).strict().parse(request.params).conversationId;
    const { tenantId, operatorId } = await authorizeProfile(db, access, bearer(request), conversationId, true);
    await cdp.erase(tenantId, conversationId, operatorId);
    reply.header('Cache-Control', 'no-store');
    return profileFor(db, tenantId, conversationId, cdp);
  });

  app.get('/v1/operator/stores/:merchantId/dashboard', async (request, reply) => {
    const merchantId = z.object({ merchantId: z.coerce.number().int().positive() }).strict().parse(request.params).merchantId;
    z.object({}).strict().parse(request.query);
    const context = await access.context(bearer(request), merchantId);
    reply.header('Cache-Control', 'no-store');
    return sandboxDashboard(db, context.tenantId);
  });
}

async function authorizeProfile(
  db: PrismaClient,
  access: TenantAccess,
  token: string,
  conversationId: string,
  write: boolean
) {
  const operator = await access.authenticate(token);
  const conversation = await db.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation) throw new AccessError(404, 'conversation_not_found');
  const grant = await db.operatorGrant.findFirst({
    where: {
      operatorId: operator.id,
      role: write ? 'writer' : { in: ['reader', 'writer'] },
      merchant: { tenantId: conversation.tenantId, status: 'ativo' }
    }
  });
  if (!grant) throw new AccessError(403, 'store_not_authorized');
  return { tenantId: conversation.tenantId, operatorId: operator.id };
}

async function profileFor(db: PrismaClient, tenantId: string, conversationId: string, cdp: CdpService) {
  const canonical = await cdp.profile(tenantId, conversationId);
  const calculatedAt = new Date(canonical.calculatedAt);
  const consentAt = Date.parse(canonical.consent.updatedAt);
  if (!Number.isFinite(consentAt)) throw new Error('profile_consent_timestamp_invalid');
  const retentionStart = new Date(Math.max(
    consentAt,
    calculatedAt.getTime() - canonical.policy.retentionDays * PROFILE_DAY_MS
  ));
  const linkedConversationIds = canonical.consent.profiling ? canonical.linkedConversationIds : [];
  const [erasure, identity, orders, sessions, cartLines, turns] = await Promise.all([
    db.profileErasure.findUnique({ where: { tenantId_conversationId: { tenantId, conversationId } } }),
    db.profileIdentity.findUnique({ where: { tenantId_conversationId: { tenantId, conversationId } } }),
    db.chatOrder.findMany({ where: { tenantId, id: { in: canonical.orderIds } } }),
    db.checkoutSession.findMany({
      where: {
        tenantId,
        conversationId: { in: linkedConversationIds },
        updatedAt: { gte: retentionStart, lte: calculatedAt }
      },
      select: { id: true, status: true, totalCents: true, updatedAt: true }
    }),
    db.cartLine.findMany({
      where: {
        conversationId: { in: linkedConversationIds },
        updatedAt: { gte: retentionStart, lte: calculatedAt }
      },
      select: { category: true, updatedAt: true }
    }),
    db.conversationTurn.findMany({
      where: {
        conversationId: { in: linkedConversationIds },
        createdAt: { gte: retentionStart, lte: calculatedAt }
      },
      select: { conversationId: true, requestId: true, provider: true, latencyMs: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { requestId: 'asc' }]
    })
  ]);
  const emailField = canonical.consent.profiling ? canonical.fields.email : undefined;
  const phoneField = canonical.consent.profiling ? canonical.fields.phone : undefined;
  const email = emailField?.value ?? (canonical.consent.profiling ? identity?.email : null) ?? null;
  const phone = phoneField?.value ?? (canonical.consent.profiling ? identity?.phone : null) ?? null;
  const observedCategories: ProfileObservedCategory[] = [];
  const dataGaps: string[] = [];
  const orderInputs = orders.map(order => {
    const updatedAt = order.updatedAt.toISOString();
    const itemData = categoriesFromOrder(order.itemsJson, updatedAt);
    if (!itemData.available) dataGaps.push('purchase_categories_unavailable');
    observedCategories.push(...itemData.categories);
    if (order.paymentStatus === 'PARTIALLY_REFUNDED' || order.paymentStatus === 'REFUND_PENDING') {
      dataGaps.push('refund_amount_unavailable');
    }
    return {
      id: order.id,
      tenantId: order.tenantId,
      paid: profileOrderStatuses.includes(order.paymentStatus),
      refunded: order.paymentStatus === 'REFUNDED',
      totalCents: order.totalCents,
      refundedCents: order.paymentStatus === 'REFUNDED' ? order.totalCents : 0,
      netAmountAvailable: !['PARTIALLY_REFUNDED', 'REFUND_PENDING'].includes(order.paymentStatus),
      paymentStatus: order.paymentStatus,
      source: order.source,
      createdAt: order.createdAt.toISOString(),
      confirmedAt: order.confirmedAt.toISOString(),
      updatedAt,
      categories: itemData.categories
    };
  });
  observedCategories.push(...cartLines.map(line => ({
    value: line.category,
    source: 'cart_line',
    updatedAt: line.updatedAt.toISOString()
  })));
  const cartInputs: ProfileCart[] = sessions.flatMap(session => {
    const status = session.status === 'completed'
      ? 'converted'
      : session.status === 'expired' || session.status === 'canceled'
        ? 'abandoned'
        : ['draft', 'requires_information', 'ready_for_confirmation'].includes(session.status)
          ? 'open'
          : null;
    return status ? [{
      id: session.id,
      tenantId,
      status,
      totalCents: session.totalCents,
      updatedAt: session.updatedAt.toISOString()
    }] : [];
  });
  const emailLineage = emailField
    ? { source: emailField.source, eventId: emailField.eventId, updatedAt: emailField.occurredAt }
    : email
      ? { source: 'profile_identity_legacy', eventId: null, updatedAt: identity?.updatedAt.toISOString() ?? null }
      : undefined;
  const phoneLineage = phoneField
    ? { source: phoneField.source, eventId: phoneField.eventId, updatedAt: phoneField.occurredAt }
    : phone
      ? { source: 'profile_identity_legacy', eventId: null, updatedAt: identity?.updatedAt.toISOString() ?? null }
      : undefined;
  const profile = buildProfile360({
    tenantId,
    conversationId,
    calculatedAt: canonical.calculatedAt,
    erased: Boolean(erasure) || canonical.status === 'erased',
    consentProfiling: canonical.consent.profiling,
    consentAnalytics: canonical.consent.analytics,
    consentMarketing: canonical.consent.marketing,
    consentVersion: canonical.consent.version,
    consentSource: 'cdp_profile',
    consentUpdatedAt: canonical.consent.updatedAt,
    email,
    phone,
    emailLineage,
    phoneLineage,
    orders: orderInputs,
    carts: cartInputs,
    timeline: canonical.timeline,
    observedCategories,
    dataGaps: [...new Set(dataGaps)],
    aiActions: [],
    aiSignals: turns.map(turn => ({
      eventId: `${turn.conversationId}:${turn.requestId}`,
      kind: 'assistant_response',
      at: turn.createdAt.toISOString(),
      source: 'conversation_turn',
      provider: turn.provider,
      latencyMs: turn.latencyMs
    }))
  });
  return { ...profile, cdp: canonical };
}

async function sandboxDashboard(db: PrismaClient, tenantId: string) {
  const [orders, sessions, identifiers] = await Promise.all([
    db.chatOrder.findMany({ where: { tenantId } }),
    db.checkoutSession.findMany({ where: { tenantId } }),
    db.cdpIdentifier.findMany({ where: { tenantId }, select: { profileId: true } })
  ]);
  const revenueOrders = orders.map(order => ({
    tenantId: order.tenantId,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    totalCents: order.totalCents,
    refundedCents: order.refundedCents,
    refundPendingCents: order.refundPendingCents,
    createdAt: order.createdAt.toISOString(),
    source: order.source
  }));
  const products = await catalogRowsForTenant(db, tenantId);
  const turns = await db.conversationTurn.findMany({
    where: { conversation: { tenantId } },
    select: { latencyMs: true }
  });
  const touches = orders.map(order => ({
    tenantId: order.tenantId,
    conversionId: order.id,
    channel: order.surface || order.protocol,
    at: order.createdAt.toISOString(),
    revenueCents: ['PAID_SANDBOX', 'PAID_STRIPE', 'PARTIALLY_REFUNDED', 'REFUND_PENDING'].includes(order.paymentStatus)
      ? Math.max(0, order.totalCents - order.refundedCents)
      : 0
  }));
  return {
    tenantId,
    calculatedAt: new Date().toISOString(),
    revenue: executiveRevenue(revenueOrders, tenantId),
    carts: cartFunnel(sessions.map(session => ({
      tenantId: session.tenantId,
      status: session.status,
      updatedAt: session.updatedAt.toISOString(),
      totalCents: session.totalCents
    })), tenantId, new Date().toISOString(), ABANDON_AFTER_MS),
    products: {
      categories: [...new Set(products.map(product => product.category))].sort(),
      count: products.length
    },
    geo: { ...geoSummary(products), protocols: ['UCP', 'ACP'] },
    ai: aiQuality(turns.map(turn => ({
      outcome: 'ok' as const,
      latencyMs: turn.latencyMs > 0 ? turn.latencyMs : null,
      costCents: null
    }))),
    attribution: {
      note: 'Cada pedido da loja demo entra como um único toque. Os três modelos só divergem quando a mesma conversão tem mais de um canal.',
      firstTouch: attributeTouches(touches, tenantId, 'first_touch'),
      lastTouch: attributeTouches(touches, tenantId, 'last_touch'),
      linear: attributeTouches(touches, tenantId, 'linear')
    },
    identityGroups: new Set(identifiers.map(identifier => identifier.profileId)).size
  };
}
