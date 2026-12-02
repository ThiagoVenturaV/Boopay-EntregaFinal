import type { PrismaClient, StorefrontDeliveryReview, StorefrontOrder, StorefrontQuote } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AccessError, hashToken, normalizeStoreUrl, type CredentialService } from '../security/credentials';
import { readStorefrontOffers, storefrontPriceCents } from './discovery';
import { lockStorefrontCheckout, resolveShopifyVariants, storefrontReviewLines } from './storefront-quote';
import { readProviderJson } from '../http/read-provider-json';
import { deliveryRequestSchema, nativeWooOrderEnabled, wooCartSchema } from './woo-delivery';
import { ShopifyStorefrontOrders } from '../connectors/shopify/storefront-order';
import { shopifyNativeOrderEnabled } from '../connectors/shopify/authorization';
import { orderDeliveryTracking } from './order-tracking';
import { readShopifyConnectionToken } from '../connectors/shopify/catalog-sync';
import type { CheckoutProtocol } from './protocol-version';
import { vtexKeys } from '../connectors/vtex/managed-catalog-api';
import { persistVtexOrderStatus, readVtexOrderStatus, vtexOmsEnabled } from '../connectors/vtex/storefront-orders';

const orderDetails = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().email().max(254),
  phone: z.string().regex(/^\+?[\d ()-]{8,25}$/),
  address: z.string().trim().min(3).max(180),
  complement: z.string().trim().max(120).default('')
}).strict();
const orderReview = z.object({
  reviewId: z.string().uuid(),
  expectedTotalCents: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
});
export const chatPaymentMethod = z.enum(['pix', 'card', 'apple_pay', 'google_pay', 'bacs']);
const chatPaymentLabels: Record<z.infer<typeof chatPaymentMethod>, string> = {
  pix: 'Pix',
  card: 'Cartão de crédito',
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
  bacs: 'Transferência bancária'
};
const paymentOptionFields = {
  paymentMethod: chatPaymentMethod.optional(),
  installments: z.number().int().min(1).max(12).optional()
};
export const buyerVaultInput = orderReview.extend(orderDetails.shape).strict();
export const nativeOrderInput = buyerVaultInput.extend({ confirmation: z.literal(true), ...paymentOptionFields }).strict();
export const buyerVaultConfirmation = orderReview.extend({
  confirmation: z.literal(true), vaultToken: z.string().min(1).max(4096), ...paymentOptionFields
}).strict();
const vaultPayload = z.object({ expiresAt: z.number().int(), data: buyerVaultInput });

export async function createBuyerVault(
  db: PrismaClient, credentials: CredentialService, quoteId: string, owner: string, data: z.infer<typeof buyerVaultInput>
) {
  const now = credentials.now();
  const review = await db.storefrontDeliveryReview.findFirst({
    where: { id: data.reviewId, quoteId, cartContext: { not: null }, quote: { buyerSessionHash: owner, expiresAt: { gt: now } } },
    select: { totalCents: true, quote: { select: { expiresAt: true, integrationId: true, merchantId: true } } }
  });
  if (!review) throw new AccessError(404, 'delivery_review_not_found');
  if (review.totalCents !== BigInt(data.expectedTotalCents)) throw new AccessError(409, 'offer_revision_changed');
  await orderIntegration(db, review.quote);
  const expiresAt = Math.min(review.quote.expiresAt.getTime(), now.getTime() + 5 * 60_000);
  return { vaultToken: credentials.sealBuyerVault(quoteId, owner, JSON.stringify({ expiresAt, data })) };
}

export function readBuyerVault(
  credentials: CredentialService, quoteId: string, owner: string, input: z.infer<typeof buyerVaultConfirmation>
) {
  let opened: z.infer<typeof vaultPayload>;
  try {
    opened = vaultPayload.parse(JSON.parse(credentials.openBuyerVault(quoteId, owner, input.vaultToken)));
  } catch {
    throw new AccessError(404, 'vault_unavailable');
  }
  if (opened.expiresAt <= credentials.now().getTime() || opened.data.reviewId !== input.reviewId ||
      opened.data.expectedTotalCents !== input.expectedTotalCents) {
    throw new AccessError(409, 'vault_expired_or_changed');
  }
  return {
    ...opened.data,
    confirmation: input.confirmation,
    ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
    ...(input.installments ? { installments: input.installments } : {})
  };
}

const cartContext = z.object({
  cartToken: z.string().min(1).max(4096),
  destination: deliveryRequestSchema
}).strict();

const orderResult = z.object({
  order_id: z.number().int().positive().max(2_147_483_647),
  status: z.enum(['on-hold', 'pending']),
  payment_method: z.literal('bacs'),
  payment_result: z.object({ payment_status: z.literal('success') })
});

async function orderIntegration(db: PrismaClient, quote: Pick<StorefrontQuote, 'integrationId' | 'merchantId'>) {
  const integration = await db.integration.findFirst({
    where: { id: quote.integrationId, merchantId: quote.merchantId, revokedAt: null, merchant: { status: 'ativo' } },
    select: { storeUrl: true, platform: true, tenantId: true, shopify: { select: { shop: true, grantedScopes: true } } }
  });
  if (integration?.platform === 'woocommerce' && nativeWooOrderEnabled(integration.storeUrl)) return integration;
  if (integration?.platform === 'shopify' && integration.shopify &&
      shopifyNativeOrderEnabled(integration.shopify.shop, integration.shopify.grantedScopes)) return integration;
  throw new AccessError(409, 'native_order_unavailable');
}

export async function claimOrder(db: PrismaClient, quoteId: string, reviewId: string, reconciliationProofHash?: string) {
  return db.$transaction(async tx => {
    await lockStorefrontCheckout(tx, quoteId);
    const quote = await tx.storefrontQuote.findUniqueOrThrow({ where: { id: quoteId }, include: { nativeOrder: true } });
    if (quote.nativeOrder) return { order: quote.nativeOrder, claimed: false };
    if (quote.expiresAt <= new Date()) throw new AccessError(404, 'quote_not_found');
    if (quote.externalHandoffAt) throw new AccessError(409, 'checkout_already_sent_to_store');
    const order = await tx.storefrontOrder.create({
      data: { quoteId, reviewId, state: 'reconciliation_required', reconciliationProofHash }
    });
    return { order, claimed: true };
  });
}

export async function submitStorefrontOrder(
  db: PrismaClient, credentials: CredentialService, id: string, owner: string,
  input: z.infer<typeof nativeOrderInput>, transport: typeof fetch = fetch, shopifyTransport: typeof fetch = fetch
) {
  const now = new Date();
  const quote = await db.storefrontQuote.findFirst({
    where: { id, buyerSessionHash: owner, expiresAt: { gt: now } },
    include: { nativeOrder: true }
  });
  if (!quote) throw new AccessError(404, 'quote_not_found');
  if (quote.nativeOrder) return orderView(quote.nativeOrder);
  const review = await db.storefrontDeliveryReview.findFirst({ where: { id: input.reviewId, quoteId: id } });
  if (!review?.cartContext) throw new AccessError(404, 'delivery_review_not_found');
  if (review.totalCents !== BigInt(input.expectedTotalCents)) throw new AccessError(409, 'offer_revision_changed');
  const integration = await orderIntegration(db, quote);
  const lines = storefrontReviewLines.parse(quote.lines);
  const rows = await readStorefrontOffers(db, [...new Set(lines.map(line => line.offerId))]);
  const offers = new Map(rows.map(row => [row.offerId + ':' + row.variantId, row]));
  for (const line of lines) {
    const row = offers.get(line.offerId + ':' + line.variantId);
    if (!row || row.integrationId !== quote.integrationId || row.revision !== line.revision || !row.inStock ||
      (row.stock !== null && row.stock < line.quantity) || storefrontPriceCents(row.price) !== line.unitPriceCents) {
      throw new AccessError(409, 'offer_revision_changed');
    }
  }

  if (integration.platform === 'shopify' && integration.shopify) {
    const variants = await resolveShopifyVariants(db, integration.shopify.shop, lines);
    return submitShopifyOrder(db, credentials, quote, review, integration.tenantId, variants, input, shopifyTransport);
  }

  const saved = cartContext.parse(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)));
  const endpoint = normalizeStoreUrl(integration.storeUrl) + '/wp-json/wc/store/v1';
  const headers = { 'Cart-Token': saved.cartToken, 'Content-Type': 'application/json', Accept: 'application/json' };
  const request = (path: string, method: string, body: object, extraHeaders?: Record<string, string>) => transport(endpoint + path, {
    method, headers: { ...headers, ...extraHeaders }, body: JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(10_000)
  });
  const address = {
    first_name: input.firstName, last_name: input.lastName, phone: input.phone,
    address_1: input.address, address_2: input.complement, country: 'BR',
    city: saved.destination.city, state: saved.destination.state, postcode: saved.destination.postcode.replace('-', '')
  };

  // The store may already have processed an ambiguous POST. Claim once per quote and never retry
  // such a request with a fresh cart.
  if (quote.expiresAt <= new Date()) throw new AccessError(404, 'quote_not_found');
  const reconciliationProof = randomBytes(32).toString('hex');
  const { order, claimed } = await claimOrder(db, id, review.id, hashToken(reconciliationProof));
  if (!claimed) return orderView(order);

  let cart: z.infer<typeof wooCartSchema>;
  const billing = { ...address, email: input.email };
  try {
    const updated = await request('/cart/update-customer', 'POST', { shipping_address: address, billing_address: billing });
    if (!updated.ok) throw new AccessError(502, 'store_checkout_unavailable');
    cart = wooCartSchema.parse(await readProviderJson(updated));
  } catch {
    await db.storefrontOrder.delete({ where: { id: order.id } });
    throw new AccessError(502, 'store_checkout_unavailable');
  }
  const itemQuantities = new Map(cart.items.map(line => [line.id, line.quantity]));
  const selectedRates = (saved.destination.selections ?? []).map(line => line.packageId + ':' + line.rateId).sort();
  const currentRates = cart.shipping_rates.flatMap(group =>
    group.shipping_rates.filter(rate => rate.selected).map(rate => group.package_id + ':' + rate.rate_id)).sort();
  if (cart.totals.total_price !== input.expectedTotalCents || BigInt(cart.totals.total_items) !== quote.subtotalCents ||
    cart.items.length !== lines.length || lines.some(line => itemQuantities.get(line.variantId ?? line.productId) !== line.quantity) ||
    (cart.needs_shipping && (!selectedRates.length || JSON.stringify(currentRates) !== JSON.stringify(selectedRates)))) {
    await db.storefrontOrder.delete({ where: { id: order.id } });
    throw new AccessError(409, 'offer_revision_changed');
  }
  if (!cart.payment_methods.includes('bacs')) {
    await db.storefrontOrder.delete({ where: { id: order.id } });
    throw new AccessError(409, 'native_payment_unavailable');
  }

  const paymentNote = input.paymentMethod
    ? chatPaymentLabels[input.paymentMethod] + (input.paymentMethod === 'card' && input.installments && input.installments > 1 ? ` (${input.installments}x)` : '')
    : '';
  let result: z.infer<typeof orderResult> | undefined;
  try {
    const submitted = await request('/checkout', 'POST', {
      billing_address: billing, shipping_address: address,
      payment_method: 'bacs', create_account: false, expected_total: String(input.expectedTotalCents),
      customer_note: 'Referência Boopay ' + order.id + (paymentNote ? ' · Pagamento: ' + paymentNote : '')
    }, { 'X-Boopay-Order-Proof': reconciliationProof });
    if (submitted.ok) result = orderResult.parse(await readProviderJson(submitted));
  } catch {
    // No retry: the store can still report an accepted order through the plugin.
  }
  if (result) {
    // A signed event can link the order before the Store API responds.
    await db.storefrontOrder.updateMany({
      where: { id: order.id, storeOrderId: null },
      data: { state: 'awaiting_bank_transfer', storeOrderId: result.order_id, storeStatus: result.status }
    });
  }
  return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
}

const shopifyReview = z.object({
  provider: z.literal('shopify'),
  address: z.object({ countryCode: z.literal('BR'), zip: z.string().regex(/^\d{8}$/),
    city: z.string().min(2), provinceCode: z.string().length(2) }),
  options: z.array(z.unknown()).max(1)
});

async function submitShopifyOrder(
  db: PrismaClient, credentials: CredentialService, quote: StorefrontQuote, review: StorefrontDeliveryReview, tenantId: string,
  lines: Awaited<ReturnType<typeof resolveShopifyVariants>>, input: z.infer<typeof nativeOrderInput>, transport: typeof fetch
) {
  if (!review.cartContext) throw new AccessError(404, 'delivery_review_not_found');
  const context = shopifyReview.safeParse(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)));
  const methods = z.array(z.string().min(1).max(200)).max(1).safeParse(review.shippingMethods);
  if (!context.success || !methods.success || methods.data.length !== context.data.options.length) {
    throw new AccessError(409, 'native_order_unavailable');
  }
  const scope = { integrationId: quote.integrationId, merchantId: quote.merchantId, tenantId };
  const connector = await shopifyOrderConnector(credentials, scope, transport);
  if (quote.expiresAt <= new Date()) throw new AccessError(404, 'quote_not_found');
  const { order, claimed } = await claimOrder(db, quote.id, review.id);
  if (!claimed) return orderView(order);

  const { zip, provinceCode, city } = context.data.address;
  const approved = { reference: order.id, lines, subtotalCents: Number(quote.subtotalCents),
    shippingCents: Number(review.shippingCents), totalCents: Number(review.totalCents), shippingTitle: methods.data[0] };
  try {
    const digits = input.phone.replace(/\D/g, '');
    const phone = input.phone.startsWith('+') ? '+' + digits : '+55' + digits;
    const id = await connector.createDraft(approved, { email: input.email,
      address: { firstName: input.firstName, lastName: input.lastName, phone,
        address1: input.address, address2: input.complement, zip, provinceCode, city } });
    const draftOrder = await db.storefrontOrder.update({ where: { id: order.id }, data: { shopifyDraftId: id } });
    await orderIntegration(db, quote);
    if (quote.expiresAt <= new Date()) throw new AccessError(409, 'shopify_draft_changed');
    const completed = await connector.completeDraft(id, approved);
    return await persistShopifyStatus(db, draftOrder, completed);
  } catch (error) {
    if (!(error instanceof AccessError)) throw error;
    if (error.code === 'shopify_draft_changed' || error.code === 'shopify_payment_terms_unavailable') {
      await db.storefrontOrder.updateMany({ where: { id: order.id, shopifyOrderName: null }, data: { state: 'review_changed' } });
      throw new AccessError(409, 'offer_revision_changed');
    }
    return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
  }
}

async function shopifyOrderConnector(credentials: CredentialService,
  scope: { integrationId: string; merchantId: number; tenantId: string }, transport: typeof fetch) {
  const token = await readShopifyConnectionToken(credentials, scope, async () => {}, transport);
  if (!shopifyNativeOrderEnabled(token.shop, token.grantedScopes)) throw new AccessError(409, 'native_order_unavailable');
  return new ShopifyStorefrontOrders(token.shop, token.accessToken, transport);
}

async function persistShopifyStatus(db: PrismaClient, order: StorefrontOrder,
  completed: NonNullable<Awaited<ReturnType<ShopifyStorefrontOrders['readDraftOrder']>>>) {
  const state = completed.displayFinancialStatus === 'REFUNDED' ? 'refunded' : completed.cancelledAt ? 'cancelled'
    : completed.displayFulfillmentStatus === 'FULFILLED' ? 'completed'
    : ['PAID', 'PARTIALLY_REFUNDED'].includes(completed.displayFinancialStatus) ? 'processing' : 'awaiting_store_payment';
  const deliveryTracking = completed.fulfillments?.filter(packageInfo =>
    packageInfo.requiresShipping && packageInfo.displayStatus !== 'CANCELED'
  ).map(({ displayStatus, trackingInfo }) => ({
    status: displayStatus,
    codes: trackingInfo.flatMap(({ number, company }) => number ? [{ number, company: company || null }] : [])
  }));
  await db.storefrontOrder.updateMany({
    where: { id: order.id, updatedAt: order.updatedAt },
    data: { state, shopifyOrderName: completed.name, storeStatus: completed.displayFinancialStatus,
      storePaid: ['PAID', 'PARTIALLY_REFUNDED'].includes(completed.displayFinancialStatus),
      ...(deliveryTracking && { deliveryTracking }) }
  });
  return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
}

export function orderView(order: Pick<StorefrontOrder, 'id' | 'state' | 'storeOrderId' | 'storeStatus' | 'storePaid' | 'shopifyOrderName' |
  'vtexOrderGroup' | 'deliveryTracking'>) {
  const storeOrderName = order.shopifyOrderName ??
    (order.state !== 'reconciliation_required' ? order.vtexOrderGroup : null);
  const tracking = orderDeliveryTracking.safeParse(order.deliveryTracking);
  return { id: order.id, state: order.state, storeOrderId: order.storeOrderId, storeStatus: order.storeStatus,
    paid: order.storePaid, ...(storeOrderName ? { storeOrderName } : {}),
    ...(tracking.data?.length && { deliveryTracking: tracking.data }) };
}

type OrderReadOptions = { credentials?: CredentialService; shopify?: typeof fetch; vtex?: typeof fetch; protocol?: CheckoutProtocol };

async function refreshVtexOrder(db: PrismaClient, order: StorefrontOrder & {
  quote: Pick<StorefrontQuote, 'integrationId' | 'merchantId'>;
}, options: OrderReadOptions) {
  if (!order.vtexOrderGroup || !options.credentials || order.state === 'cancelled') {
    return orderView(order);
  }
  const connection = await db.vtexConnection.findFirst({
    where: { integrationId: order.quote.integrationId, integration: {
      merchantId: order.quote.merchantId, platform: 'vtex', revokedAt: null, merchant: { status: 'ativo' }
    } },
    select: { account: true, salesChannel: true, encryptedKeys: true }
  });
  if (!connection || !vtexOmsEnabled(connection.account)) return orderView(order);
  let status: Awaited<ReturnType<typeof readVtexOrderStatus>>;
  try {
    const keys = vtexKeys.parse(JSON.parse(options.credentials.openVtexKeys(order.quote.integrationId, connection.encryptedKeys)));
    status = await readVtexOrderStatus(connection.account, connection.salesChannel, order.vtexOrderGroup, keys, options.vtex);
  } catch {
    return { ...orderView(order), statusStale: true };
  }
  await persistVtexOrderStatus(db, order, status);
  return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
}

async function refreshStorefrontOrder(db: PrismaClient, order: StorefrontOrder & {
  quote: Pick<StorefrontQuote, 'integrationId' | 'merchantId'>;
}, options: OrderReadOptions) {
  if (order.vtexOrderGroup) return refreshVtexOrder(db, order, options);
  if (options.credentials && order.shopifyDraftId && order.state !== 'review_changed') {
    let completed: Awaited<ReturnType<ShopifyStorefrontOrders['readDraftOrder']>>;
    try {
      const integration = await orderIntegration(db, order.quote);
      const scope = { ...order.quote, tenantId: integration.tenantId };
      const connector = await shopifyOrderConnector(options.credentials, scope, options.shopify ?? fetch);
      completed = await connector.readDraftOrder(order.shopifyDraftId);
    } catch (error) {
      if (!(error instanceof AccessError)) throw error;
      return { ...orderView(order), statusStale: true };
    }
    if (completed) return persistShopifyStatus(db, order, completed);
  }
  return orderView(order);
}

export async function readBuyerOrder(db: PrismaClient, id: string, owner: string, options: OrderReadOptions = {}) {
  const order = await db.storefrontOrder.findFirst({
    where: { id, ...buyerOrderWindow(owner, options.protocol) },
    include: { quote: { select: { integrationId: true, merchantId: true, seller: true } } }
  });
  if (!order) return null;
  return { ...(await refreshStorefrontOrder(db, order, options)), seller: order.quote.seller };
}

export async function readStorefrontOrder(db: PrismaClient, id: string, owner: string, options: OrderReadOptions = {}) {
  const result = await readBuyerOrder(db, id, owner, options);
  if (!result) throw new AccessError(404, 'order_not_found');
  const { seller: _seller, ...order } = result;
  return order;
}

export async function listStorefrontOrders(db: PrismaClient, owner: string, options: OrderReadOptions = {}) {
  const orders = await db.storefrontOrder.findMany({
    where: buyerOrderWindow(owner),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 20,
    include: { quote: { select: { seller: true, integrationId: true, merchantId: true } } }
  });
  const refresh = new Set(orders.filter(order =>
    (order.shopifyDraftId && order.state !== 'review_changed') ||
    (order.vtexOrderGroup && order.state !== 'cancelled'))
    .slice(0, 3).map(order => order.id));
  return Promise.all(orders.map(async order => ({
    ...(refresh.has(order.id) ? await refreshStorefrontOrder(db, order, options) : orderView(order)), seller: order.quote.seller
  })));
}

function buyerOrderWindow(owner: string, checkoutProtocol?: CheckoutProtocol) {
  return { quote: { buyerSessionHash: owner, ...(checkoutProtocol && { checkoutProtocol }) },
    createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60_000) } };
}
