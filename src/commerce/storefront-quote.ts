import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, StorefrontPaymentMode, StorefrontQuote } from '@prisma/client';
import { z } from 'zod';
import { AccessError, type CredentialService } from '../security/credentials';
import { deliveryRequestSchema, nativeWooOrderEnabled, nativeWooQuoteEnabled, quoteWooDelivery } from './woo-delivery';
import { readStorefrontOffers, storefrontPriceCents } from './discovery';
import { storefrontDeliveryInput } from './delivery-input';
import { checkoutProtocolVersions, type CheckoutProtocol } from './protocol-version';
import type { CheckoutPaymentOptions } from './storefront-wire';
import { quoteVtexDelivery } from './vtex-delivery';
import { vtexAccount } from '../connectors/vtex/managed-catalog-api';
import {
  prepareVtexCheckoutCart, vtexCheckoutCartEnabled, vtexCheckoutProfileEnabled, vtexManualPaymentSystem
} from '../connectors/vtex/storefront-cart';
import {
  createShopifyDeliveryCart, selectShopifyDeliveryOptions, shopifyDeliveryDraftSchema, shopifyVariantId
} from '../connectors/shopify/storefront-delivery';
import { shopifyDomain, shopifyNativeOrderEnabled } from '../connectors/shopify/authorization';

export const externalCheckoutPlatforms = [
  { platform: 'woocommerce' },
  { platform: 'shopify', shopify: { isNot: null } },
  { platform: 'vtex', vtex: { isNot: null } }
] satisfies Prisma.IntegrationWhereInput[];

function externalCheckoutAvailable(quote: StorefrontQuote, integration: {
  platform: string; externalCheckoutEnabled: boolean; shopify: object | null; vtex: object | null;
} | null) {
  return Boolean(quote.externalCheckoutOffered && integration?.externalCheckoutEnabled &&
    (integration.platform === 'woocommerce' ||
      integration.platform === 'shopify' && integration.shopify ||
      integration.platform === 'vtex' && integration.vtex));
}

const lineInput = z.object({
  offerId: z.string().uuid(),
  variantId: z.number().int().positive().max(2_147_483_647).nullable(),
  revision: z.string().regex(/^\d{1,16}$/),
  quantity: z.number().int().min(1).max(10)
}).strict();

export const quoteInput = z.object({ lines: z.array(lineInput).min(1).max(20) }).strict();

export async function createStorefrontQuote(
  db: PrismaClient, buyerSessionHash: string, request: z.infer<typeof quoteInput>, checkoutProtocol: CheckoutProtocol | null = null
) {
  return db.$transaction(tx => saveStorefrontQuote(tx, buyerSessionHash, request, checkoutProtocol));
}

export async function saveStorefrontQuote(
  tx: Prisma.TransactionClient, buyerSessionHash: string, request: z.infer<typeof quoteInput>,
  checkoutProtocol: CheckoutProtocol | null, merchantId?: number
) {
  const ids = [...new Set(request.lines.map(line => line.offerId))];
  const rows = await readStorefrontOffers(tx, ids, merchantId);
  const byVariant = new Map(rows.map(row => [row.offerId + ':' + row.variantId, row]));
  const seen = new Set<string>();
  const selected = request.lines.map(line => {
    const key = line.offerId + ':' + line.variantId;
    if (seen.has(key)) throw new AccessError(400, 'duplicate_offer_line');
    seen.add(key);
    const row = byVariant.get(key);
    if (!row || !row.inStock || (row.stock !== null && row.stock < line.quantity)) {
      throw new AccessError(409, 'offer_unavailable');
    }
    if (row.revision !== line.revision) throw new AccessError(409, 'offer_revision_changed');
    return { row, quantity: line.quantity };
  });
  const shop = selected[0].row;
  if (selected.some(({ row }) => row.integrationId !== shop.integrationId)) {
    throw new AccessError(400, 'mixed_storefront_sellers');
  }
  const lines = selected.map(({ row, quantity }) => {
    const unitPriceCents = storefrontPriceCents(row.price);
    return {
      offerId: row.offerId, productId: row.productId, variantId: row.variantId,
      revision: row.revision, name: row.name, sku: row.sku, attributes: row.attributes,
      quantity, unitPriceCents, subtotalCents: unitPriceCents * quantity
    };
  });
  return tx.storefrontQuote.create({ data: {
    buyerSessionHash,
    checkoutProtocol,
    merchantId: shop.merchantId,
    integrationId: shop.integrationId,
    seller: shop.seller,
    externalCheckoutOffered: shop.externalCheckoutEnabled,
    lines,
    subtotalCents: BigInt(lines.reduce((total, line) => total + line.subtotalCents, 0)),
    expiresAt: new Date(Date.now() + 15 * 60_000)
  } });
}

export async function quoteView(db: Prisma.TransactionClient, quote: StorefrontQuote) {
  const integration = await db.integration.findFirst({
    where: {
      id: quote.integrationId, merchantId: quote.merchantId, revokedAt: null,
      merchant: { status: 'ativo' }
    },
    select: { storeUrl: true, platform: true, externalCheckoutEnabled: true,
      vtex: { select: { integrationId: true } }, shopify: { select: { shop: true } } }
  });
  const deliveryQuoteMode = integration?.platform === 'vtex' && integration.vtex ? 'postcode'
    : integration?.platform === 'shopify' && integration.shopify ? 'address'
    : integration?.platform === 'woocommerce' && nativeWooQuoteEnabled(integration.storeUrl) ? 'address' : null;
  return {
    quoteId: quote.id, merchantId: quote.merchantId, seller: quote.seller,
    ...(quote.checkoutProtocol && {
      protocol: quote.checkoutProtocol, protocolVersion: checkoutProtocolVersions[quote.checkoutProtocol]
    }),
    lines: quote.lines, subtotalCents: Number(quote.subtotalCents), currency: 'BRL',
    externalCheckoutAvailable: externalCheckoutAvailable(quote, integration),
    deliveryQuoteAvailable: deliveryQuoteMode !== null, deliveryQuoteMode,
    expiresAt: quote.expiresAt, shippingCents: null, totalCents: null
  };
}


export const storefrontReviewLines = z.array(lineInput.extend({ productId: z.number().int().positive(), unitPriceCents: z.number().int().nonnegative() }).strip()).min(1).max(20);

export async function lockStorefrontCheckout(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'storefront-checkout:' + id}, 0))`;
}

export async function cancelStorefrontCheckout(db: PrismaClient, id: string, owner: string, protocol: CheckoutProtocol | null) {
  return db.$transaction(async tx => {
    const scope = { id, buyerSessionHash: owner, checkoutProtocol: protocol };
    if (!await tx.storefrontQuote.findFirst({ where: scope, select: { id: true } })) {
      throw new AccessError(404, 'quote_not_found');
    }
    await lockStorefrontCheckout(tx, id);
    const quote = await tx.storefrontQuote.findFirst({ where: scope, select: {
      expiresAt: true, canceledAt: true, externalHandoffAt: true,
      nativeOrder: { select: { id: true } }
    } });
    if (!quote) throw new AccessError(404, 'quote_not_found');
    const now = new Date();
    const canceledAt = quote.canceledAt ?? now;
    if (!quote.canceledAt) {
      if (quote.expiresAt <= now) throw new AccessError(404, 'quote_not_found');
      if (quote.nativeOrder || quote.externalHandoffAt) throw new AccessError(409, 'checkout_already_submitted');
      await tx.storefrontQuote.update({ where: { id }, data: {
        canceledAt, expiresAt: now, shopifyDeliveryDraft: null, ucpDeliveryState: null, ucpDeliveryLockUntil: null
      } });
    }
    return { quoteId: id, status: 'canceled' as const, canceledAt };
  });
}

export async function prepareExternalCheckout(db: PrismaClient, id: string, owner: string) {
  return db.$transaction(async tx => {
    const now = new Date();
    const where = { id, buyerSessionHash: owner, expiresAt: { gt: now } };
    await lockStorefrontCheckout(tx, id);
    const quote = await tx.storefrontQuote.findFirst({ where, include: { nativeOrder: true } });
    if (!quote) throw new AccessError(404, 'quote_not_found');
    if (!quote.externalCheckoutOffered) throw new AccessError(409, 'external_checkout_unavailable');
    if (quote.nativeOrder) throw new AccessError(409, 'native_order_already_requested');
    const integration = await tx.integration.findFirst({
      where: { id: quote.integrationId, merchantId: quote.merchantId, revokedAt: null, merchant: { status: 'ativo' },
        externalCheckoutEnabled: true, OR: externalCheckoutPlatforms },
      select: { storeUrl: true, platform: true, shopify: { select: { shop: true } },
        vtex: { select: { account: true, salesChannel: true, seller: true } } }
    });
    if (!integration) throw new AccessError(409, 'external_checkout_unavailable');

    const lines = storefrontReviewLines.parse(quote.lines);
    const rows = await readStorefrontOffers(tx, [...new Set(lines.map(line => line.offerId))]);
    const current = new Map(rows.map(row => [row.offerId + ':' + row.variantId, row]));
    const verifiedLines = lines.map(line => {
      const row = current.get(line.offerId + ':' + line.variantId);
      if (!row || row.integrationId !== quote.integrationId || !row.externalCheckoutEnabled || !row.inStock ||
        (row.stock !== null && row.stock < line.quantity)) {
        throw new AccessError(409, 'offer_unavailable');
      }
      if (row.revision !== line.revision || storefrontPriceCents(row.price) !== line.unitPriceCents) {
        throw new AccessError(409, 'offer_revision_changed');
      }
      return line;
    });

    let destination: URL;
    if (integration.platform === 'woocommerce') {
      destination = wooCheckoutLink(integration.storeUrl, verifiedLines);
    } else if (integration.platform === 'shopify' && integration.shopify) {
      destination = await shopifyCheckoutPermalink(tx, integration.shopify.shop, verifiedLines);
    } else if (integration.platform === 'vtex' && integration.vtex) {
      destination = vtexCheckoutLink(integration.vtex, verifiedLines);
    } else {
      throw new AccessError(409, 'external_checkout_unavailable');
    }
    await tx.storefrontQuote.updateMany({ where: { ...where, externalHandoffAt: null }, data: { externalHandoffAt: now } });
    return { url: destination.href };
  });
}

function wooCheckoutLink(storeUrl: string, lines: z.infer<typeof storefrontReviewLines>) {
  const destination = new URL(storeUrl);
  if (destination.protocol !== 'https:' || destination.username || destination.password || destination.search || destination.hash) {
    throw new AccessError(409, 'external_checkout_unavailable');
  }
  const products = lines.map(line => (line.variantId ?? line.productId) + ':' + line.quantity);
  destination.pathname = destination.pathname.replace(/\/+$/, '') + '/checkout-link/';
  destination.searchParams.set('products', products.join(','));
  return destination;
}

async function shopifyCheckoutPermalink(tx: Prisma.TransactionClient, shop: string, lines: z.infer<typeof storefrontReviewLines>) {
  const providerLines = await resolveShopifyVariants(tx, shop, lines);
  const items = providerLines.map(line => line.id.split('/').at(-1) + ':' + line.quantity);
  return new URL('/cart/' + items.join(','), 'https://' + shopifyDomain.parse(shop));
}

function vtexCheckoutLink(
  connection: { account: string; salesChannel: number; seller: string }, lines: z.infer<typeof storefrontReviewLines>
) {
  const account = vtexAccount.safeParse(connection.account);
  if (!account.success) throw new AccessError(409, 'external_checkout_unavailable');
  const destination = new URL('/checkout/cart/add', 'https://' + account.data + '.myvtex.com');
  for (const line of lines) {
    if (line.variantId === null) throw new AccessError(409, 'offer_unavailable');
    destination.searchParams.append('sku', String(line.variantId));
    destination.searchParams.append('qty', String(line.quantity));
    destination.searchParams.append('seller', connection.seller);
    destination.searchParams.append('sc', String(connection.salesChannel));
  }
  destination.searchParams.set('redirect', 'true');
  return destination;
}

export async function resolveShopifyVariants(tx: Prisma.TransactionClient, shop: string, lines: z.infer<typeof storefrontReviewLines>) {
  const variants = await tx.shopifyCatalogIdentity.findMany({
    where: { shop, id: { in: lines.flatMap(line => line.variantId ?? []) } }
  });
  const lookup = new Map(variants.map(variant => [variant.id, variant.remoteId]));
  if (variants.length !== lines.length) throw new AccessError(409, 'offer_unavailable');
  return lines.map(line => {
    const id = shopifyVariantId.safeParse(lookup.get(line.variantId ?? 0));
    if (!id.success) throw new AccessError(409, 'offer_unavailable');
    return { id: id.data, quantity: line.quantity, unitPriceCents: line.unitPriceCents };
  });
}

export async function quoteStorefrontDelivery(
  db: PrismaClient, credentials: CredentialService, id: string, owner: string,
  destination: z.infer<typeof storefrontDeliveryInput>,
  transports: { woo?: typeof fetch; vtex?: typeof fetch; shopify?: typeof fetch } = {},
  checkoutProtocol: CheckoutProtocol | null = null
) {
  const quote = await db.storefrontQuote.findFirst({
    where: { id, buyerSessionHash: owner, checkoutProtocol, expiresAt: { gt: new Date() } }
  });
  if (!quote) throw new AccessError(404, 'quote_not_found');
  const integrationScope = { id: quote.integrationId, merchantId: quote.merchantId, revokedAt: null, merchant: { status: 'ativo' } };
  const integration = await db.integration.findFirst({
    where: integrationScope, select: { storeUrl: true, platform: true,
      vtex: { select: { account: true, salesChannel: true, seller: true } },
      shopify: { select: { shop: true, grantedScopes: true } } }
  });
  if (!integration ||
      !(integration.platform === 'woocommerce' && nativeWooQuoteEnabled(integration.storeUrl) ||
        integration.platform === 'vtex' && integration.vtex ||
        integration.platform === 'shopify' && integration.shopify)) {
    throw new AccessError(409, 'native_shipping_unavailable');
  }
  if (destination.deliveryDraftId && integration.platform !== 'shopify') {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  const lines = storefrontReviewLines.parse(quote.lines);
  const rows = await readStorefrontOffers(db, [...new Set(lines.map(line => line.offerId))]);
  const lookup = new Map(rows.map(row => [row.offerId + ':' + row.variantId, row]));
  const current = lines.map(line => {
    const row = lookup.get(line.offerId + ':' + line.variantId);
    if (!row || row.integrationId !== quote.integrationId || !row.inStock ||
        (row.stock !== null && row.stock < line.quantity)) throw new AccessError(409, 'offer_unavailable');
    if (row.revision !== line.revision || storefrontPriceCents(row.price) !== line.unitPriceCents) {
      throw new AccessError(409, 'offer_revision_changed');
    }
    return { row, line };
  });

  async function verifyStillAvailable(client: Prisma.TransactionClient = db) {
    if (!await client.storefrontQuote.findFirst({
      where: { id, buyerSessionHash: owner, checkoutProtocol, expiresAt: { gt: new Date() } }, select: { id: true }
    })) throw new AccessError(404, 'quote_not_found');
    if (!await client.integration.findFirst({ where: integrationScope, select: { id: true } })) {
      throw new AccessError(409, 'native_shipping_unavailable');
    }
  }

  if (integration.platform === 'shopify' && integration.shopify) {
    return quoteShopifyDelivery(db, credentials, quote, lines, integration.shopify,
      destination, verifyStillAvailable, transports.shopify ?? fetch);
  }

  if (integration.platform === 'vtex' && integration.vtex) {
    const config = integration.vtex;
    const lines = current.map(({ row, line }) => ({
      id: row.variantId ?? row.productId,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      label: row.sku ? row.name + ' · ' + row.sku : row.name
    }));
    const delivery = await quoteVtexDelivery(config, lines, destination, transports.vtex);
    if (delivery.subtotalCents !== Number(quote.subtotalCents)) throw new AccessError(409, 'offer_revision_changed');
    await verifyStillAvailable();
    const postcode = destination.postcode.replace('-', '');
    const cart = delivery.totalCents !== null && vtexCheckoutCartEnabled(config.account)
      ? await prepareVtexCheckoutCart(config, lines.map((line, index) => {
        const rate = delivery.packages[index].options.find(option => option.selected);
        if (!rate) throw new AccessError(409, 'store_shipping_options_changed');
        return { id: line.id, quantity: line.quantity, unitPriceCents: line.unitPriceCents,
          rateId: rate.rateId, shippingCents: rate.shippingCents };
      }), postcode, delivery.totalCents, transports.vtex)
      : null;
    if (cart) {
      await verifyStillAvailable();
      const current = await db.vtexConnection.findFirst({
        where: { integrationId: integrationScope.id, account: config.account, salesChannel: config.salesChannel, seller: config.seller },
        select: { integrationId: true }
      });
      if (!current) throw new AccessError(409, 'native_shipping_unavailable');
    }
    const paymentMode = cart && vtexCheckoutProfileEnabled(config.account) && vtexManualPaymentSystem(config.account)
      ? 'vtex_manual' : null;
    const deliveryReviewId = await saveDeliveryReview(db, credentials, quote.id, delivery, destination.selections, paymentMode, {
      provider: 'vtex', postcode, selections: destination.selections, ...(cart ? { cart } : {})
    });
    const nativeOrderAvailable = Boolean(deliveryReviewId && paymentMode);
    return { ...delivery, deliveryReviewId, nativeOrderAvailable,
      ...(nativeOrderAvailable ? { nativePaymentMode: 'vtex_manual' } : {}) };
  }

  const wooDestination = deliveryRequestSchema.parse(destination);
  const storeItems = current.map(({ row, line }) => {
    const variation = row.variantId === null ? undefined : Object.entries(row.attributes).map(([attribute, value]) => ({
      attribute: attribute.startsWith('attribute_pa_') ? attribute.slice('attribute_'.length) : attribute,
      value
    }));
    return { id: row.variantId ?? row.productId, quantity: line.quantity, variation };
  });
  const { cartToken, needsShipping, bankTransferAvailable, ...delivery } = await quoteWooDelivery(
    integration.storeUrl, storeItems, wooDestination, transports.woo
  );
  if (delivery.subtotalCents !== Number(quote.subtotalCents)) throw new AccessError(409, 'offer_revision_changed');
  await verifyStillAvailable();
  if ((needsShipping && !wooDestination.selections) || !cartToken) {
    return { ...delivery, deliveryReviewId: null };
  }

  const paymentMode = bankTransferAvailable && nativeWooOrderEnabled(integration.storeUrl) ? 'bank_transfer' : null;
  const deliveryReviewId = await saveDeliveryReview(db, credentials, quote.id, delivery, wooDestination.selections, paymentMode, {
    cartToken, destination: wooDestination
  });
  return { ...delivery, deliveryReviewId, nativeOrderAvailable: Boolean(deliveryReviewId && paymentMode) };
}

const shopifyDestinationSchema = storefrontDeliveryInput.required({ state: true, city: true });

async function quoteShopifyDelivery(
  db: PrismaClient, credentials: CredentialService, quote: StorefrontQuote,
  lines: z.infer<typeof storefrontReviewLines>, connection: { shop: string; grantedScopes: string[] },
  destination: z.infer<typeof storefrontDeliveryInput>,
  verifyStillAvailable: (client: Prisma.TransactionClient) => Promise<void>, transport: typeof fetch
) {
  const { shop, grantedScopes } = connection;
  const { postcode, state, city, selections, deliveryDraftId } = shopifyDestinationSchema.parse(destination);
  if (Boolean(selections) !== Boolean(deliveryDraftId)) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  const address = { countryCode: 'BR' as const, provinceCode: state, city, zip: postcode.replace('-', '') };
  const subtotal = Number(quote.subtotalCents);

  return db.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${'shopify-delivery:' + quote.id}, 0)) AS acquired
    `;
    if (!lock.acquired) throw new AccessError(409, 'store_shipping_options_changed');
    const active = await tx.storefrontQuote.findFirst({
      where: { id: quote.id, buyerSessionHash: quote.buyerSessionHash, expiresAt: { gt: new Date() } },
      select: { shopifyDeliveryDraft: true }
    });
    if (!active) throw new AccessError(404, 'quote_not_found');

    const providerLines = await resolveShopifyVariants(tx, shop, lines);

    if (selections && deliveryDraftId) {
      if (!active.shopifyDeliveryDraft) throw new AccessError(409, 'store_shipping_options_changed');
      const draft = shopifyDeliveryDraftSchema.parse(JSON.parse(
        credentials.openShopifyDeliveryDraft(quote.id, active.shopifyDeliveryDraft)
      ));
      if (draft.id !== deliveryDraftId || draft.address.city !== city ||
          draft.address.provinceCode !== state || draft.address.zip !== address.zip) {
        throw new AccessError(409, 'store_shipping_options_changed');
      }
      const { delivery, options } = await selectShopifyDeliveryOptions(shop, providerLines, subtotal, draft, selections, transport);
      await verifyStillAvailable(tx);
      const paymentMode = selections.length === 1 && shopifyNativeOrderEnabled(shop, grantedScopes) ? 'store_payment' : null;
      const deliveryReviewId = await saveDeliveryReview(tx, credentials, quote.id, delivery, selections, paymentMode, {
        provider: 'shopify', cartId: draft.cartId, address, options
      });
      const nativeOrderAvailable = Boolean(deliveryReviewId && paymentMode);
      return { ...delivery, deliveryReviewId, deliveryDraftId, nativeOrderAvailable,
        ...(nativeOrderAvailable ? { nativePaymentMode: 'store_payment' } : {}) };
    }

    const { delivery, cartId, groups } = await createShopifyDeliveryCart(shop, providerLines, subtotal, address, transport);
    await verifyStillAvailable(tx);
    const draftId = groups.length ? randomUUID() : null;
    const saved = await tx.storefrontQuote.updateMany({
      where: { id: quote.id, expiresAt: { gt: new Date() }, canceledAt: null },
      data: { shopifyDeliveryDraft: draftId ? credentials.sealShopifyDeliveryDraft(quote.id, JSON.stringify({
        id: draftId, cartId, address, groups
      })) : null }
    });
    if (!saved.count) throw new AccessError(404, 'quote_not_found');
    const paymentMode = shopifyNativeOrderEnabled(shop, grantedScopes) ? 'store_payment' : null;
    const deliveryReviewId = await saveDeliveryReview(tx, credentials, quote.id, delivery, undefined, paymentMode, {
      provider: 'shopify', cartId, address, options: []
    });
    const nativeOrderAvailable = Boolean(deliveryReviewId && paymentMode);
    return { ...delivery, deliveryReviewId, deliveryDraftId: draftId, nativeOrderAvailable,
      ...(nativeOrderAvailable ? { nativePaymentMode: 'store_payment' } : {}) };
  }, { timeout: 15_000 });
}

async function saveDeliveryReview(
  db: Prisma.TransactionClient, credentials: CredentialService, quoteId: string,
  delivery: { shippingCents: number | null; totalCents: number | null; shippingMethods: string[] },
  selections: z.infer<typeof storefrontDeliveryInput>['selections'], paymentMode: StorefrontPaymentMode | null, context: object
) {
  if (delivery.shippingCents === null || delivery.totalCents === null) return null;
  const deliveryReviewId = randomUUID();
  await db.storefrontDeliveryReview.create({
    data: {
      id: deliveryReviewId, quoteId,
      cartContext: credentials.sealDeliveryReview(deliveryReviewId, JSON.stringify(context)),
      shippingCents: BigInt(delivery.shippingCents),
      totalCents: BigInt(delivery.totalCents),
      shippingMethods: delivery.shippingMethods,
      paymentMode,
      selections: selections ?? []
    }
  });
  return deliveryReviewId;
}

export async function readStorefrontCheckoutPayment(credentials: CredentialService, owner: string, reference: {
  quoteId: string; reviewId?: string; protocol?: CheckoutProtocol;
}): Promise<CheckoutPaymentOptions> {
  const { db } = credentials;
  const quote = await db.storefrontQuote.findFirst({
    where: { id: reference.quoteId, buyerSessionHash: owner, checkoutProtocol: reference.protocol ?? null,
      expiresAt: { gt: credentials.now() } },
    include: {
      nativeOrder: { select: { id: true } },
      deliveryReviews: { where: { id: reference.reviewId ?? '' }, select: { paymentMode: true } }
    }
  });
  if (!quote) return { status: 'missing' as const };
  if (quote.nativeOrder || quote.externalHandoffAt) return { status: 'submitted' as const };
  const integration = await db.integration.findFirst({
    where: { id: quote.integrationId, merchantId: quote.merchantId, revokedAt: null, merchant: { status: 'ativo' } },
    select: { platform: true, storeUrl: true, externalCheckoutEnabled: true,
      vtex: { select: { account: true } }, shopify: { select: { shop: true, grantedScopes: true } } }
  });
  const external = externalCheckoutAvailable(quote, integration);
  if (!quote.deliveryReviews.length) return { status: 'needs_delivery' as const, external };
  const [{ paymentMode }] = quote.deliveryReviews;
  const native = paymentMode === 'bank_transfer' && integration?.platform === 'woocommerce' && nativeWooOrderEnabled(integration.storeUrl) ||
    paymentMode === 'store_payment' && integration?.platform === 'shopify' && integration.shopify &&
      shopifyNativeOrderEnabled(integration.shopify.shop, integration.shopify.grantedScopes) ||
    paymentMode === 'vtex_manual' && integration?.platform === 'vtex' && integration.vtex &&
      vtexCheckoutCartEnabled(integration.vtex.account) && vtexCheckoutProfileEnabled(integration.vtex.account) &&
      Boolean(vtexManualPaymentSystem(integration.vtex.account));
  return { status: 'reviewed' as const, external, paymentMode: native ? paymentMode : null };
}


export async function readStorefrontDeliveryReview(db: PrismaClient, id: string, reviewId: string, owner: string) {
  const review = await db.storefrontDeliveryReview.findFirst({
    where: { id: reviewId, quoteId: id, quote: { buyerSessionHash: owner, expiresAt: { gt: new Date() } } },
    select: { id: true, shippingCents: true, totalCents: true, shippingMethods: true, selections: true }
  });
  if (!review) throw new AccessError(404, 'delivery_review_not_found');
  return {
    deliveryReviewId: review.id, shippingCents: Number(review.shippingCents),
    totalCents: Number(review.totalCents), shippingMethods: review.shippingMethods, selections: review.selections
  };
}
