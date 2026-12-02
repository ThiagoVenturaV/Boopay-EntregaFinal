import { buyerVaultConfirmation, buyerVaultInput, createBuyerVault, listStorefrontOrders, readBuyerOrder, readBuyerVault,
  readStorefrontOrder, submitStorefrontOrder } from '../commerce/storefront-order';
import { createVtexBuyerVault, prepareVtexBuyerCheckout, submitVtexManualOrder, vtexBuyerVaultInput } from '../commerce/vtex-buyer-vault';
import { storefrontDeliveryInput } from '../commerce/delivery-input';
import { cancelStorefrontCheckout, createStorefrontQuote, prepareExternalCheckout, quoteInput, quoteStorefrontDelivery, quoteView,
  readStorefrontCheckoutPayment, readStorefrontDeliveryReview } from '../commerce/storefront-quote';
import { discoverOffers, discoveryQuery } from '../commerce/discovery';
import { randomUUID } from 'node:crypto';
import { FastifyInstance, FastifyRequest } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  CheckoutService,
  checkoutCompleteErrorCode,
  publicCheckoutSession,
  type CheckoutCompleteErrorCode
} from '../checkout/checkout-service';
import { ConversationalAgent, DEFAULT_GROQ_MODEL } from '../chat/agent';
import { createCommerceAdapter } from '../commerce/adapter';
import { CdpService } from '../cdp/service';
import { AccessError, equalSecret, type CredentialService } from '../security/credentials';
import { TenantAccess } from '../security/tenant-context';
import {
  buyerSessionForCreation, buyerSessionsRequired, checkBuyerOrigin, currentBuyerSession,
  requireBuyerCheckout, requireBuyerConversation
} from '../security/buyer-session';
import { bearer } from './connection-routes';
import { demoCheckoutEnabled, DEMO_TEST_USER_EMAIL_DEFAULT, normalizeDemoEmail } from '../security/demo-auth';
import { createDemoStripeCardSetup, demoStripeCustomer, listDemoStripeCards, stripeSecretFromEnv } from '../payments/stripe';
import { interpretStorefrontTurn, narrateStorefrontSearch, storefrontTurn } from '../chat/storefront-intent';
import { prepareStorefrontOrderQuestion } from '../commerce/order-reference';
import { checkoutIdempotencyKey, openProtocolCheckout, protocolCheckoutRequest, readProtocolCheckoutDelivery } from '../commerce/protocol-checkout';
import { checkoutProtocolVersions, type CheckoutProtocol } from '../commerce/protocol-version';

const observationToken = (header: string | string[] | undefined) =>
  typeof header === 'string' ? header : undefined;

const chatStreamSchema = z.object({
  conversationId: z.string().optional(),
  requestId: z.string().min(1).max(120).optional(),
  message: z.string().min(1).max(4000),
  storeSource: z.enum(['demo', 'woocommerce', 'shopify', 'vtex']).optional(),
  cep: z.string().max(20).optional()
});

const cartMutateSchema = z.object({
  conversationId: z.string().min(1),
  requestId: z.string().min(1).max(120).optional(),
  action: z.enum(['add', 'add_bundle', 'set_qty', 'remove', 'clear']),
  productRef: z.string().optional(),
  bundleId: z.string().optional(),
  qty: z.number().int().min(0).max(50).optional()
});

const deliverySchema = z.object({
  deliveryType: z.enum(['express', 'standard', 'pickup']),
  cep: z.string().optional(),
  address: z
    .object({
      cep: z.string(),
      logradouro: z.string(),
      numero: z.string().optional(),
      complemento: z.string().optional(),
      bairro: z.string(),
      cidade: z.string(),
      estado: z.string()
    })
    .optional()
});

const paymentSchema = z.object({
  paymentMethod: z.enum(['stripe', 'pix_sandbox', 'card_sandbox', 'google_pay_sandbox', 'apple_pay', 'google_pay', 'samsung_pay']),
  paymentToken: z.string().optional()
});

const buyerConsentSchema = z.object({
  profiling: z.boolean(),
  analytics: z.boolean(),
  marketing: z.boolean()
}).strict();

const completeSchema = z.object({
  explicitConfirmation: z.boolean(),
  quoteHash: z.string().optional(),
  termsVersion: z.string().optional(),
  surface: z.string().optional()
});

const STOREFRONT_ORIGINS = new Set(['http://localhost:3000', 'http://127.0.0.1:3000']);
const storefrontChatRequest = storefrontTurn.omit({ sellers: true }).extend({
  checkoutReference: z.object({
    quoteId: z.string().uuid(), reviewId: z.string().uuid().optional(),
    protocol: z.enum(['acp', 'ucp']).optional()
  }).strict().optional(),
  bags: z.array(z.object({
    seller: z.string().trim().min(1).max(120), lines: z.array(quoteInput.shape.lines.element).min(1).max(50)
  }).strict()).max(12)
});

function sellerName(name: string) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

const CHAT_STREAM_CHECKOUT_HINTS: Partial<Record<CheckoutCompleteErrorCode, string>> = {
  empty_cart: 'Sua sacola está vazia. Adicione produtos ou um combo antes de continuar.',
  checkout_requires_information: 'Complete entrega e pagamento na revisão do checkout e tente de novo.',
  explicit_human_confirmation_required: 'Confirme explicitamente na tela de revisão antes de concluir o pedido.',
  quote_hash_required: 'A cotação expirou. Abra o checkout novamente para obter valores atualizados.',
  quote_version_mismatch: 'Os valores mudaram desde a última revisão. Atualize o checkout e confirme de novo.',
  stripe_not_initialized: 'O pagamento ainda não foi iniciado. Revise o checkout e inicialize o Stripe na tela de revisão.',
  checkout_already_completing: 'Este checkout já está sendo finalizado. Aguarde alguns segundos.'
};

const CHAT_STREAM_DEFAULT_MESSAGE =
  'Não consegui processar sua mensagem agora. Tente novamente em instantes ou reformule o pedido.';

/** Maps agent/stream failures to client-safe SSE payloads (never raw Error.message). */
export function mapChatStreamError(err: unknown): { code: string; message: string } {
  const checkoutCode = checkoutCompleteErrorCode(err);
  if (checkoutCode) {
    return {
      code: checkoutCode,
      message: CHAT_STREAM_CHECKOUT_HINTS[checkoutCode] ?? CHAT_STREAM_DEFAULT_MESSAGE
    };
  }
  if (err instanceof ZodError) {
    return {
      code: 'invalid_payload',
      message: 'Mensagem inválida. Verifique o texto e os campos enviados e tente de novo.'
    };
  }
  return { code: 'stream_failed', message: CHAT_STREAM_DEFAULT_MESSAGE };
}

function storefrontCors(origin: string | undefined): Record<string, string> {
  if (!origin || !STOREFRONT_ORIGINS.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Boopay-Session, API-Version, Idempotency-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    Vary: 'Origin'
  };
}

const KNOWN_CEPS: Record<
  string,
  { cep: string; logradouro: string; bairro: string; cidade: string; estado: string }
> = {
  '50030230': {
    cep: '50030-230',
    logradouro: 'Rua do Apolo, 235 (Porto Digital)',
    bairro: 'Recife',
    cidade: 'Recife',
    estado: 'PE'
  },
  '01310100': {
    cep: '01310-100',
    logradouro: 'Avenida Paulista, 1000',
    bairro: 'Bela Vista',
    cidade: 'São Paulo',
    estado: 'SP'
  },
  '60115080': {
    cep: '60115-080',
    logradouro: 'Avenida Santos Dumont, 1510',
    bairro: 'Aldeota',
    cidade: 'Fortaleza',
    estado: 'CE'
  }
};

export async function chatRoutes(app: FastifyInstance, options: {
  db: PrismaClient;
  cdp?: CdpService;
  credentials: CredentialService;
  access?: TenantAccess;
  adminToken?: string;
  vtexTransport?: typeof fetch;
  shopifyTransport?: typeof fetch;
  groqTransport?: typeof fetch;
}) {
  const db = options.db;
  const checkout = new CheckoutService(db);
  const agent = new ConversationalAgent(db);
  const orderRead = { credentials: options.credentials, shopify: options.shopifyTransport, vtex: options.vtexTransport };
  const vaultInput = z.union([buyerVaultInput, vtexBuyerVaultInput.extend({ provider: z.literal('vtex') })]);
  function buyerCheckoutAccess(request: FastifyRequest, checkoutProtocol: CheckoutProtocol | null) {
    checkBuyerOrigin(request, true);
    if (checkoutProtocol && request.headers['api-version'] !== checkoutProtocolVersions[checkoutProtocol]) {
      throw new AccessError(400, 'unsupported_checkout_version');
    }
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    if (!owner) throw new AccessError(404, 'quote_not_found');
    return { id, owner };
  }
  async function buyerCheckoutRoute(request: FastifyRequest, checkoutProtocol: CheckoutProtocol | null, includeCanceled = false) {
    const { id, owner } = buyerCheckoutAccess(request, checkoutProtocol);
    const quote = await db.storefrontQuote.findFirst({
      where: { id, buyerSessionHash: owner, checkoutProtocol, OR: [
        { expiresAt: { gt: options.credentials.now() } },
        ...(includeCanceled ? [{ canceledAt: { not: null } }] : [])
      ] }
    });
    if (!quote) throw new AccessError(404, 'quote_not_found');
    return { id, owner, quote };
  }

  async function saveBuyerData(request: FastifyRequest, protocol: CheckoutProtocol | null) {
    const { id, owner } = await buyerCheckoutRoute(request, protocol);
    const input = vaultInput.parse(request.body);
    if ('provider' in input) {
      const { provider: _provider, ...data } = input;
      return createVtexBuyerVault(options.credentials, id, owner, data);
    }
    return createBuyerVault(db, options.credentials, id, owner, input);
  }
  const requireDemoWriter = async (request: FastifyRequest) => {
    if (!options.access) throw new AccessError(503, 'operator_auth_unavailable');
    const token = bearer(request);
    const adminToken = options.adminToken || '';
    if (adminToken.length >= 32 && equalSecret(token, adminToken)) return;
    const operator = await options.access.authenticate(token);
    const grant = await db.operatorGrant.findFirst({
      where: {
        operatorId: operator.id,
        role: 'writer',
        merchant: { tenantId: 'demo-tenant', status: 'ativo' }
      }
    });
    if (!grant) throw new AccessError(403, 'store_not_authorized');
  };
  const requireDemoCheckoutUser = async (request: FastifyRequest, id: string, allowLegacy = false) => {
    if (allowLegacy && !process.env.BOOPAY_CHECKOUT_MODE && process.env.NODE_ENV !== 'production') return;
    if (!demoCheckoutEnabled() || !options.access) throw new AccessError(403, 'demo_checkout_disabled');
    const operator = await options.access.authenticate(bearer(request));
    const email = normalizeDemoEmail(process.env.DEMO_TEST_USER_EMAIL || DEMO_TEST_USER_EMAIL_DEFAULT);
    if (!operator.email || normalizeDemoEmail(operator.email) !== email) throw new AccessError(403, 'demo_checkout_not_authorized');
    await requireDemoWriter(request);
    await requireBuyerCheckout(db, request, id);
    const demoSession = await db.checkoutSession.findFirst({
      where: { id, conversation: { tenantId: 'demo-tenant', storeSource: 'demo' } }, select: { id: true }
    });
    if (!demoSession) throw new AccessError(404, 'checkout_not_found');
  };
  const observe = async (
    request: FastifyRequest,
    conversationId: string,
    eventId: string,
    source: 'storefront' | 'chat' | 'checkout',
    kind: 'view' | 'conversation' | 'checkout',
    occurredAt: Date
  ) => {
    if (!options.cdp) return;
    try {
      await options.cdp.observe(
        conversationId,
        eventId,
        source,
        kind,
        occurredAt,
        observationToken(request.headers['x-boopay-session'])
      );
    } catch (error) {
      request.log.error({
        eventId,
        errorType: error instanceof Error ? error.name : 'unknown'
      }, 'cdp_observation_failed');
    }
  };

  app.addHook('preHandler', async (request, reply) => {
    checkBuyerOrigin(request);
    if (buyerSessionsRequired()) reply.header('Cache-Control', 'no-store');
  });

  // CORS support for local Next.js dev server
  app.addHook('onSend', async (request, reply, payload) => {
    const origin = Array.isArray(request.headers.origin) ? request.headers.origin[0] : request.headers.origin;
    for (const [key, value] of Object.entries(storefrontCors(origin))) reply.header(key, value);
    return payload;
  });

  app.options('/api/*', async (_req, reply) => reply.code(204).send());

  app.get('/api/session', async (request, reply) => {
    const query = request.query as { conversationId?: string; storeSource?: string };
    if (query.conversationId) await requireBuyerConversation(db, request, query.conversationId);
    const conv = await checkout.ensureConversation({
      conversationId: query.conversationId,
      buyerSessionHash: buyerSessionForCreation(request, reply),
      storeSource: buyerSessionsRequired() ? 'demo' : query.storeSource
    });
    const cart = await checkout.getCartSnapshot(conv.id);
    const syncedCount = await db.catalogItem.count({ where: { deleted: false } });
    // Não revelar se chaves Groq/Woo/Stripe estão configuradas no processo.
    return {
      conversationId: conv.id,
      tenantId: conv.tenantId,
      storeSource: conv.storeSource,
      cep: conv.customerCep || '50030-230',
      cart,
      aiEngine: 'groq',
      aiModel: DEFAULT_GROQ_MODEL,
      aiProvider: 'groq',
      connectors: [
        {
          id: 'demo',
          name: 'Boopay Demo + Plugin Woo Sync',
          status: 'active',
          syncedItems: syncedCount + 12
        },
        {
          id: 'woocommerce',
          name: 'WooCommerce REST v3',
          status: 'sandbox_fallback',
          syncedItems: syncedCount
        },
        {
          id: 'shopify',
          name: 'Shopify Storefront / Admin API',
          status: 'adapter_ready',
          syncedItems: 0
        },
        {
          id: 'vtex',
          name: 'VTEX Checkout & Catalog API',
          status: 'adapter_ready',
          syncedItems: 0
        }
      ]
    };
  });

  app.post('/api/conversations', async (request, reply) => {
    const body = (request.body || {}) as {
      conversationId?: string;
      storeSource?: string;
      cep?: string;
    };
    if (body.conversationId) await requireBuyerConversation(db, request, body.conversationId);
    const conv = await checkout.ensureConversation({
      conversationId: body.conversationId,
      buyerSessionHash: buyerSessionForCreation(request, reply),
      storeSource: buyerSessionsRequired() ? 'demo' : body.storeSource,
      customerCep: body.cep
    });
    const cart = await checkout.getCartSnapshot(conv.id);
    return {
      conversationId: conv.id,
      storeSource: conv.storeSource,
      cep: conv.customerCep,
      cart
    };
  });

  app.post('/api/conversations/:conversationId/consent', async (request, reply) => {
    if (!options.cdp) return reply.code(503).send({ error: 'cdp_not_configured' });
    const { conversationId } = z.object({
      conversationId: z.string().min(8).max(80)
    }).strict().parse(request.params);
    await requireBuyerConversation(db, request, conversationId);
    const input = buyerConsentSchema.parse(request.body);
    const conversation = await db.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) return reply.code(404).send({ error: 'conversation_not_found' });
    reply.header('Cache-Control', 'no-store');
    return options.cdp.consent(conversation.tenantId, conversationId, 'buyer-session', {
      ...input,
      policyVersion: 'boopay-cdp-v1',
      evidenceRef: `buyer-ui:${request.id}`
    });
  });

  app.post('/api/storefront/chat/turn', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const owner = buyerSessionForCreation(request, reply, true);
    reply.header('Cache-Control', 'no-store');
    const { bags, checkoutReference, ...context } = storefrontChatRequest.parse(request.body);
    const { message, orderReference } = prepareStorefrontOrderQuestion(context.message);
    const input = { ...context, message, sellers: bags.map(bag => bag.seller) };
    const turn = await interpretStorefrontTurn(input, options.groqTransport);
    const intent = turn.intent;
    if (intent.kind === 'search') {
      const { kind: _kind, query, ...filters } = intent;
      const found = await discoverOffers(db, discoveryQuery.parse({ q: query, ...filters }));
      const answer = await narrateStorefrontSearch(input.message, found.items, options.groqTransport);
      return { ...turn, found, answer };
    }
    if (intent.kind === 'orders') {
      return { ...turn, orders: await listStorefrontOrders(db, owner, orderRead) };
    }
    if (intent.kind === 'order_status') {
      const order = orderReference ? await readBuyerOrder(db, orderReference, owner, orderRead) : null;
      return { ...turn, orders: order ? [order] : [] };
    }
    if (intent.kind === 'checkout_summary') {
      const checkoutSummary = checkoutReference && await db.storefrontQuote.findFirst({
        where: { id: checkoutReference.quoteId, buyerSessionHash: owner, checkoutProtocol: checkoutReference.protocol ?? null,
          expiresAt: { gt: options.credentials.now() } },
        select: { seller: true, subtotalCents: true, deliveryReviews: {
          where: { id: checkoutReference.reviewId ?? '' }, select: { shippingCents: true, totalCents: true }
        } }
      });
      if (!checkoutSummary) return { ...turn, checkoutSummary: null };
      const [delivery] = checkoutSummary.deliveryReviews;
      return { ...turn, checkoutSummary: {
        seller: checkoutSummary.seller, subtotalCents: Number(checkoutSummary.subtotalCents),
        shippingCents: delivery ? Number(delivery.shippingCents) : null,
        totalCents: delivery ? Number(delivery.totalCents) : null
      } };
    }
    if (intent.kind === 'checkout_cancel') {
      if (!checkoutReference) return { ...turn, checkoutCancellation: 'missing' };
      try {
        await cancelStorefrontCheckout(db, checkoutReference.quoteId, owner, checkoutReference.protocol ?? null);
        return { ...turn, checkoutCancellation: 'canceled' };
      } catch (error) {
        if (error instanceof AccessError && error.code === 'quote_not_found') return { ...turn, checkoutCancellation: 'missing' };
        if (error instanceof AccessError && error.code === 'checkout_already_submitted') return { ...turn, checkoutCancellation: 'submitted' };
        throw error;
      }
    }
    if (intent.kind === 'checkout_payment_options') {
      const paymentOptions = checkoutReference
        ? await readStorefrontCheckoutPayment(options.credentials, owner, checkoutReference) : { status: 'missing' };
      return { ...turn, paymentOptions };
    }
    if (intent.kind === 'acp_create_checkout' || intent.kind === 'ucp_create_checkout') {
      const protocol = intent.kind === 'acp_create_checkout' ? 'acp' : 'ucp';
      const namedSeller = intent.seller && sellerName(intent.seller);
      const candidates = bags.map((bag, index) => ({ ...bag, index })).filter(bag =>
        (!namedSeller || sellerName(bag.seller) === namedSeller) &&
        (intent.groupNumber === undefined || bag.index + 1 === intent.groupNumber));
      if (candidates.length !== 1) return { ...turn, checkoutResult: { status: bags.length ? 'ambiguous' : 'empty' } };
      const selected = candidates[0];
      if (selected.lines.length > 20) return { ...turn, checkoutResult: { status: 'too_many_lines' } };
      try {
        const quote = await openProtocolCheckout(db, owner, protocol, protocolCheckoutRequest(protocol, selected.lines));
        return { ...turn, checkoutResult: { status: 'opened', index: selected.index, quote } };
      } catch (error) {
        if (error instanceof AccessError && error.statusCode === 409) return { ...turn, checkoutResult: { status: 'stale' } };
        throw error;
      }
    }
    return turn;
  });

  app.get('/api/storefront/offers', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return discoverOffers(db, discoveryQuery.parse(request.query));
  });

  app.get('/api/storefront/session', (request, reply) => {
    buyerSessionForCreation(request, reply, true);
    return reply.header('Cache-Control', 'no-store').code(204).send();
  });

  app.post('/api/storefront/quotes', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const input = quoteInput.parse(request.body);
    const owner = buyerSessionForCreation(request, reply, true);
    const quote = await createStorefrontQuote(db, owner, input);
    return reply.header('Cache-Control', 'no-store').code(201).send(await quoteView(db, quote));
  });

  app.post('/api/storefront/protocols/:protocol/checkout', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { protocol } = z.object({ protocol: z.enum(['acp', 'ucp']) }).parse(request.params);
    if (request.headers['api-version'] !== checkoutProtocolVersions[protocol]) throw new AccessError(400, 'unsupported_checkout_version');
    const key = checkoutIdempotencyKey.optional().parse(request.headers['idempotency-key']);
    const owner = key ? currentBuyerSession(request) : buyerSessionForCreation(request, reply, true);
    if (!owner) throw new AccessError(401, 'buyer_session_required');
    return reply.header('Cache-Control', 'no-store').code(201)
      .send(await openProtocolCheckout(db, owner, protocol, request.body, key ? { key } : undefined));
  });

  for (const protocol of ['acp', 'ucp'] as const) {
    const path = '/api/storefront/protocols/' + protocol + '/checkout/:id';
    app.get(path, async (request, reply) => {
      const { quote } = await buyerCheckoutRoute(request, protocol, true);
      return reply.header('Cache-Control', 'no-store').send(quote.canceledAt
        ? { quoteId: quote.id, status: 'canceled', canceledAt: quote.canceledAt } : await quoteView(db, quote));
    });
    app.post(path + '/cancel', async (request, reply) => {
      const { id, owner } = buyerCheckoutAccess(request, protocol);
      return reply.header('Cache-Control', 'no-store').send(await cancelStorefrontCheckout(db, id, owner, protocol));
    });
    app.route({
      method: protocol === 'acp' ? 'POST' : 'PUT',
      url: path,
      handler: async (request, reply) => {
        checkBuyerOrigin(request, true);
        if (request.headers['api-version'] !== checkoutProtocolVersions[protocol]) {
          throw new AccessError(400, 'unsupported_checkout_version');
        }
        const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
        const owner = currentBuyerSession(request);
        if (!owner) throw new AccessError(404, 'quote_not_found');
        const input = readProtocolCheckoutDelivery(protocol, request.body);
        reply.header('Cache-Control', 'no-store');
        return quoteStorefrontDelivery(db, options.credentials, id, owner, input, {
          vtex: options.vtexTransport, shopify: options.shopifyTransport
        }, protocol);
      }
    });
    app.post(path + '/vault', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return saveBuyerData(request, protocol);
    });
    app.post(path + '/complete', async (request, reply) => {
      const { id, owner } = await buyerCheckoutRoute(request, protocol);
      reply.header('Cache-Control', 'no-store');
      const { provider, ...confirmation } = buyerVaultConfirmation.extend({ provider: z.literal('vtex').optional() }).parse(request.body);
      if (provider === 'vtex') {
        await prepareVtexBuyerCheckout(options.credentials, id, owner, confirmation, options.vtexTransport, true);
        return submitVtexManualOrder(options.credentials, id, owner, confirmation, options.vtexTransport);
      }
      const input = readBuyerVault(options.credentials, id, owner, confirmation);
      return submitStorefrontOrder(db, options.credentials, id, owner, input, undefined, options.shopifyTransport);
    });
    app.get('/api/storefront/protocols/' + protocol + '/orders/:id', async (request, reply) => {
      if (request.headers['api-version'] !== checkoutProtocolVersions[protocol]) {
        throw new AccessError(400, 'unsupported_checkout_version');
      }
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const owner = currentBuyerSession(request);
      if (!owner) throw new AccessError(404, 'order_not_found');
      reply.header('Cache-Control', 'no-store');
      return readStorefrontOrder(db, id, owner, { ...orderRead, protocol });
    });
  }

  app.get('/api/storefront/quotes/:id', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    const quote = owner && await db.storefrontQuote.findFirst({
      where: { id, buyerSessionHash: owner, expiresAt: { gt: new Date() } }
    });
    if (!quote) throw new AccessError(404, 'quote_not_found');
    return reply.header('Cache-Control', 'no-store').send(await quoteView(db, quote));
  });

  app.post('/api/storefront/quotes/:id/delivery', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    if (!owner) throw new AccessError(404, 'quote_not_found');
    reply.header('Cache-Control', 'no-store');
    return quoteStorefrontDelivery(db, options.credentials, id, owner, storefrontDeliveryInput.parse(request.body), {
      vtex: options.vtexTransport, shopify: options.shopifyTransport
    });
  });

  app.get('/api/storefront/quotes/:id/delivery/:reviewId', async (request, reply) => {
    const { id, reviewId } = z.object({ id: z.string().uuid(), reviewId: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    if (!owner) throw new AccessError(404, 'delivery_review_not_found');
    reply.header('Cache-Control', 'no-store');
    return readStorefrontDeliveryReview(db, id, reviewId, owner);
  });

  app.post('/api/storefront/quotes/:id/vault', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return saveBuyerData(request, null);
  });

  app.post('/api/storefront/quotes/:id/order', async (request, reply) => {
    const { id, owner } = await buyerCheckoutRoute(request, null);
    reply.header('Cache-Control', 'no-store');
    const input = readBuyerVault(options.credentials, id, owner, buyerVaultConfirmation.parse(request.body));
    return submitStorefrontOrder(db, options.credentials, id, owner, input, undefined, options.shopifyTransport);
  });

  app.post('/api/storefront/quotes/:id/vtex/prepare', async (request, reply) => {
    const { id, owner } = await buyerCheckoutRoute(request, null);
    reply.header('Cache-Control', 'no-store');
    return prepareVtexBuyerCheckout(options.credentials, id, owner, buyerVaultConfirmation.parse(request.body), options.vtexTransport);
  });

  app.post('/api/storefront/quotes/:id/vtex/order', async (request, reply) => {
    const { id, owner } = await buyerCheckoutRoute(request, null);
    reply.header('Cache-Control', 'no-store');
    return submitVtexManualOrder(options.credentials, id, owner, buyerVaultConfirmation.parse(request.body), options.vtexTransport);
  });

  app.get('/api/storefront/orders', async (request, reply) => {
    const owner = currentBuyerSession(request);
    reply.header('Cache-Control', 'no-store');
    return { items: owner ? await listStorefrontOrders(db, owner, orderRead) : [] };
  });

  app.get('/api/storefront/orders/:id', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    if (!owner) throw new AccessError(404, 'order_not_found');
    reply.header('Cache-Control', 'no-store');
    return readStorefrontOrder(db, id, owner, orderRead);
  });

  app.post('/api/storefront/quotes/:id/external-checkout', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const owner = currentBuyerSession(request);
    if (!owner) throw new AccessError(404, 'quote_not_found');
    reply.header('Cache-Control', 'no-store');
    return prepareExternalCheckout(db, id, owner);
  });

  app.get('/api/catalog/products', async (request, reply) => {
    const query = request.query as { q?: string; category?: string; source?: string; limit?: string; conversationId?: string };
    let tenantId: string | undefined;
    if (query.conversationId) {
      await requireBuyerConversation(db, request, query.conversationId);
      const conversation = await db.conversation.findUnique({ where: { id: query.conversationId } });
      if (!conversation) return reply.code(404).send({ error: 'conversation_not_found' });
      tenantId = conversation.tenantId;
    }
    const adapter = createCommerceAdapter(db, buyerSessionsRequired() ? 'demo' : query.source, tenantId);
    const products = await adapter.searchProducts(query.q || '', {
      category: query.category,
      limit: query.limit ? Number(query.limit) : 12
    });
    if (query.conversationId) {
      await observe(request, query.conversationId, `server:view:${request.id}`, 'storefront', 'view', new Date());
    }
    return { source: adapter.source, displayName: adapter.displayName, items: products };
  });

  app.get('/api/catalog/kits', async (request, reply) => {
    const query = request.query as { source?: string; conversationId?: string };
    let tenantId: string | undefined;
    if (query.conversationId) {
      await requireBuyerConversation(db, request, query.conversationId);
      const conversation = await db.conversation.findUnique({ where: { id: query.conversationId } });
      if (!conversation) return reply.code(404).send({ error: 'conversation_not_found' });
      tenantId = conversation.tenantId;
    }
    const adapter = createCommerceAdapter(db, buyerSessionsRequired() ? 'demo' : query.source, tenantId);
    const kits = await adapter.listBundles();
    return { source: adapter.source, items: kits };
  });

  app.get('/api/cart', async (request) => {
    const query = request.query as { conversationId?: string };
    if (buyerSessionsRequired() && !query.conversationId) throw new AccessError(400, 'conversation_required');
    if (query.conversationId) await requireBuyerConversation(db, request, query.conversationId);
    const conv = await checkout.ensureConversation({ conversationId: query.conversationId });
    return checkout.getCartSnapshot(conv.id);
  });

  app.post('/api/cart', async (request) => {
    const input = cartMutateSchema.parse(request.body);
    await requireBuyerConversation(db, request, input.conversationId);
    return checkout.mutateCart(input);
  });

  app.post('/api/checkout/sessions', async (request) => {
    const body = (request.body || {}) as {
      conversationId: string;
      protocol?: 'chat' | 'acp' | 'ucp';
      surface?: string;
    };
    if (buyerSessionsRequired() && !body.conversationId) throw new AccessError(400, 'conversation_required');
    if (body.conversationId) await requireBuyerConversation(db, request, body.conversationId);
    if (!body.conversationId) {
      const conv = await checkout.ensureConversation();
      const session = await checkout.openOrUpdateSession({ conversationId: conv.id });
      await observe(request, session.conversationId, `server:checkout:${session.id}`, 'checkout', 'checkout', new Date());
      return publicCheckoutSession(session);
    }
    const session = await checkout.openOrUpdateSession(body);
    await observe(request, session.conversationId, `server:checkout:${session.id}`, 'checkout', 'checkout', new Date());
    return publicCheckoutSession(session);
  });

  app.get('/api/checkout/sessions/:id', async (request) => {
    const { id } = request.params as { id: string };
    await requireBuyerCheckout(db, request, id);
    return publicCheckoutSession(await checkout.getSession(id));
  });

  app.put('/api/checkout/sessions/:id/delivery', async (request) => {
    const { id } = request.params as { id: string };
    await requireBuyerCheckout(db, request, id);
    const input = deliverySchema.parse(request.body);
    return publicCheckoutSession(await checkout.setDelivery(id, input));
  });

  app.put('/api/checkout/sessions/:id/payment', async (request) => {
    const { id } = request.params as { id: string };
    await requireBuyerCheckout(db, request, id);
    const input = paymentSchema.parse(request.body);
    if (input.paymentMethod !== 'stripe') await requireDemoCheckoutUser(request, id, true);
    return publicCheckoutSession(await checkout.setPayment(id, input));
  });

  const demoPaymentParams = z.object({ id: z.string().min(8).max(80) });
  app.get('/api/demo/checkout/:id/payment-options', async (request, reply) => {
    const { id } = demoPaymentParams.parse(request.params);
    await requireDemoCheckoutUser(request, id);
    reply.header('Cache-Control', 'no-store');
    const customer = demoStripeCustomer();
    const cards = customer ? await listDemoStripeCards(customer).catch(() => []) : [];
    return { cards: cards.length ? cards : [{ brand: 'visa', last4: '4242' }], stripeSetupEnabled: Boolean(customer) };
  });

  app.post('/api/demo/checkout/:id/card-setup', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const { id } = demoPaymentParams.parse(request.params);
    await requireDemoCheckoutUser(request, id);
    const customer = demoStripeCustomer();
    if (!customer) throw new AccessError(503, 'stripe_test_customer_not_configured');
    const base = URL.parse(process.env.BOOPAY_PUBLIC_WEB_URL || 'http://localhost:3000');
    if (!base || base.username || base.password ||
      (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname)))) {
      throw new AccessError(503, 'demo_checkout_return_url_invalid');
    }
    try {
      const url = await createDemoStripeCardSetup(customer, new URL('/demo/app?cartao=voltar', base).href);
      return reply.header('Cache-Control', 'no-store').send({ url });
    } catch {
      throw new AccessError(502, 'stripe_test_card_setup_unavailable');
    }
  });

  app.post('/api/checkout/sessions/:id/complete', async (request, reply) => {
    const { id } = request.params as { id: string };
    await requireBuyerCheckout(db, request, id);
    const input = completeSchema.parse(request.body);
    const session = await checkout.getSession(id);
    if (session.paymentMethod && session.paymentMethod !== 'stripe') await requireDemoCheckoutUser(request, id, true);
    try {
      const result = await checkout.confirmAndComplete(id, input);
      return { ...result, session: publicCheckoutSession(result.session) };
    } catch (err) {
      const code = checkoutCompleteErrorCode(err);
      if (code) return reply.code(400).send({ error: code });
      throw err;
    }
  });

  app.post('/api/checkout/sessions/:id/cancel', async (request) => {
    const { id } = request.params as { id: string };
    await requireBuyerCheckout(db, request, id);
    return publicCheckoutSession(await checkout.cancelSession(id));
  });

  app.get('/api/orders/:id', async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(80) }).strict().parse(request.params);
    const { conversationId } = z.object({ conversationId: z.string().min(8).max(80) }).strict().parse(request.query);
    await requireBuyerConversation(db, request, conversationId);
    const order = await checkout.getOrder(id);
    if (order.conversationId !== conversationId) return reply.code(404).send({ error: 'order_not_found' });
    return order;
  });

  app.post('/api/orders/:id/advance', async (request, reply) => {
    await requireDemoWriter(request);
    const { id } = z.object({ id: z.string().min(1).max(80) }).strict().parse(request.params);
    const { conversationId } = z.object({ conversationId: z.string().min(8).max(80) }).strict().parse(request.body);
    await requireBuyerConversation(db, request, conversationId);
    const order = await checkout.getOrder(id);
    if (order.conversationId !== conversationId) return reply.code(404).send({ error: 'order_not_found' });
    reply.header('Cache-Control', 'no-store');
    return checkout.advanceOrderStatus(id);
  });

  app.get('/api/storefront/payments/methods', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      stripeEnabled: Boolean(stripeSecretFromEnv()),
      methods: ['pix', 'card', 'apple_pay', 'google_pay', 'bacs']
    };
  });

  app.get('/api/cep/:cep', async (request) => {
    const { cep } = request.params as { cep: string };
    const clean = (cep || '').replace(/\D/g, '');
    if (KNOWN_CEPS[clean]) {
      return KNOWN_CEPS[clean];
    }
    if (clean.length === 8) {
      try {
        const res = await fetch(`https://viacep.com.br/ws/${clean}/json/`, {
          signal: AbortSignal.timeout(3500)
        });
        if (res.ok) {
          const data = (await res.json()) as Record<string, string>;
          if (!data.erro) {
            return {
              cep: `${clean.slice(0, 5)}-${clean.slice(5)}`,
              logradouro: data.logradouro || 'Endereço localizado pelo CEP',
              bairro: data.bairro || 'Centro',
              cidade: data.localidade || 'Recife',
              estado: data.uf || 'PE'
            };
          }
        }
      } catch {
        // Fallback offline
      }
    }
    const fmt = clean.length === 8 ? `${clean.slice(0, 5)}-${clean.slice(5)}` : '50030-230';
    return {
      cep: fmt,
      logradouro: 'Rua do Apolo, 235 (Porto Digital)',
      bairro: 'Bairro do Recife',
      cidade: 'Recife',
      estado: 'PE'
    };
  });

  app.post('/api/chat/stream', async (request, reply) => {
    const input = chatStreamSchema.parse(request.body);
    if (buyerSessionsRequired() && !input.conversationId) throw new AccessError(400, 'conversation_required');
    if (input.conversationId) await requireBuyerConversation(db, request, input.conversationId);
    const requestId = input.requestId || randomUUID();

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...storefrontCors(Array.isArray(request.headers.origin) ? request.headers.origin[0] : request.headers.origin)
    });

    const writer = {
      send(event: string, data: unknown) {
        if (event === 'session') observedConversationId = (data as { conversationId: string }).conversationId;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };
    let observedConversationId: string | undefined;

    try {
      await agent.runTurn(
        {
          conversationId: input.conversationId,
          requestId,
          message: input.message,
          storeSource: buyerSessionsRequired() ? 'demo' : input.storeSource,
          cep: input.cep
        },
        writer
      );
      if (observedConversationId) {
        try {
          const turn = await db.conversationTurn.findUnique({
            where: {
              conversationId_requestId: {
                conversationId: observedConversationId,
                requestId
              }
            }
          });
          if (turn) {
            await observe(request, observedConversationId, `server:chat:${turn.id}`, 'chat', 'conversation', turn.createdAt);
          }
        } catch (error) {
          request.log.error({
            errorType: error instanceof Error ? error.name : 'unknown'
          }, 'cdp_observation_failed');
        }
      }
    } catch (err) {
      request.log.error({ requestId }, 'chat_stream_failed');
      const { code, message } = mapChatStreamError(err);
      writer.send('error', { code, message });
    } finally {
      reply.raw.end();
    }
    return reply;
  });

  app.get('/api/demo/protocols/:protocol', async (request, reply) => {
    await requireDemoWriter(request);
    const { protocol } = z.object({ protocol: z.enum(['acp', 'ucp']) }).parse(request.params);
    return reply.header('Cache-Control', 'no-store').send({
      protocol: protocol.toUpperCase(),
      sandbox: true,
      requires_explicit_buyer_confirmation: true,
      endpoints: { checkout_sessions: '/api/checkout/sessions' }
    });
  });
}
