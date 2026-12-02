import { createHash } from 'node:crypto';
import { z } from 'zod';
import { readProviderJson } from '../../http/read-provider-json';
import { AccessError } from '../../security/credentials';
import { shopifyDomain } from './authorization';

export const shopifyVariantId = z.string().regex(/^gid:\/\/shopify\/ProductVariant\/\d{1,20}$/);
const money = z.object({
  currencyCode: z.literal('BRL'),
  amount: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/)
}).transform(({ amount }) => {
  const [whole, fractional = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
});
const cartId = z.string().regex(/^gid:\/\/shopify\/Cart\/[^?\s]+\?key=[^&#\s]+$/).max(2048);
const groupId = z.string().min(1).max(1024);
const handle = z.string().min(1).max(1024);
const option = z.object({
  handle, title: z.string().trim().min(1).max(200),
  deliveryMethodType: z.string(), estimatedCost: money
});
const cartSchema = z.object({
  id: cartId,
  lines: z.object({
    pageInfo: z.object({ hasNextPage: z.literal(false) }),
    nodes: z.array(z.object({
      quantity: z.number().int().positive(),
      merchandise: z.object({ id: shopifyVariantId, requiresShipping: z.boolean() }),
      cost: z.object({ amountPerQuantity: money })
    })).min(1).max(20)
  }),
  deliveryGroups: z.object({
    pageInfo: z.object({ hasNextPage: z.literal(false) }),
    nodes: z.array(z.object({
      id: groupId, deliveryOptions: z.array(option).max(50), selectedDeliveryOption: option.nullable(),
      cartLines: z.object({
        pageInfo: z.object({ hasNextPage: z.literal(false) }),
        nodes: z.array(z.object({ merchandise: z.object({ id: shopifyVariantId }) })).min(1).max(20)
      }).optional()
    })).max(20)
  }),
  cost: z.object({ subtotalAmount: money, totalAmount: money })
});
const groupSchema = z.object({ id: groupId, handles: z.array(handle).min(1).max(50) });
const addressSchema = z.object({ city: z.string(), provinceCode: z.string(), zip: z.string(), countryCode: z.literal('BR') });
export const shopifyDeliveryDraftSchema = z.object({
  id: z.string().uuid(), cartId, address: addressSchema, groups: z.array(groupSchema).min(1).max(20)
});
type Draft = z.infer<typeof shopifyDeliveryDraftSchema>;
type Line = { id: string; quantity: number; unitPriceCents: number };
type Cart = z.infer<typeof cartSchema>;
type Selection = { packageId: number; rateId: string };
type ProviderSelection = { deliveryGroupId: string; deliveryOptionHandle: string };

const cartFields = `
  id
  lines(first: 20) {
    pageInfo { hasNextPage }
    nodes { quantity merchandise { ... on ProductVariant { id requiresShipping } }
      cost { amountPerQuantity { amount currencyCode } } }
  }
  deliveryGroups(first: 20) {
    pageInfo { hasNextPage }
    nodes {
      id
      cartLines(first: 20) { pageInfo { hasNextPage } nodes { merchandise { ... on ProductVariant { id } } } }
      deliveryOptions { handle title deliveryMethodType estimatedCost { amount currencyCode } }
      selectedDeliveryOption { handle title deliveryMethodType estimatedCost { amount currencyCode } }
    }
  }
  cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } }`;
const operations = {
  cartCreate: `mutation QuoteDelivery($input: CartInput!) {
    cartCreate(input: $input) { cart { ${cartFields} } userErrors { code } warnings { code } }
  }`,
  cartSelectedDeliveryOptionsUpdate: `mutation SelectDelivery($cartId: ID!, $options: [CartSelectedDeliveryOptionInput!]!) {
    cartSelectedDeliveryOptionsUpdate(cartId: $cartId, selectedDeliveryOptions: $options) {
      cart { ${cartFields} } userErrors { code } warnings { code }
    }
  }`
};
const envelope = z.object({ data: z.record(z.string(), z.unknown()), errors: z.array(z.unknown()).max(0).optional() });
const payload = z.object({ cart: cartSchema, userErrors: z.array(z.unknown()).max(0), warnings: z.array(z.unknown()).max(0) });

async function requestCart(shop: string, operation: keyof typeof operations, variables: object, transport: typeof fetch) {
  const endpoint = 'https://' + shopifyDomain.parse(shop) + '/api/2026-10/graphql.json';
  let body: unknown;
  try {
    const response = await transport(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9_000),
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: operations[operation], variables })
    });
    if (!response.ok) throw new Error('provider status');
    body = await readProviderJson(response);
  } catch {
    throw new AccessError(502, 'store_quote_unavailable');
  }
  const response = envelope.safeParse(body);
  const parsed = payload.safeParse(response.success ? response.data.data[operation] : null);
  if (!parsed.success) throw new AccessError(502, 'store_quote_unavailable');
  return parsed.data.cart;
}

function verifyCart(cart: Cart, lines: Line[], expectedSubtotal: number) {
  const actual = new Map(cart.lines.nodes.map(line => [line.merchandise.id, line]));
  if (actual.size !== lines.length || actual.size !== cart.lines.nodes.length ||
      lines.some(line => actual.get(line.id)?.quantity !== line.quantity)) {
    throw new AccessError(409, 'store_cart_changed');
  }
  if (cart.cost.subtotalAmount !== expectedSubtotal ||
      lines.some(line => actual.get(line.id)?.cost.amountPerQuantity !== line.unitPriceCents)) {
    throw new AccessError(409, 'offer_revision_changed');
  }
}

function publicRateId(providerHandle: string) {
  return createHash('sha256').update(providerHandle).digest('base64url');
}

function mapDelivery(cart: Cart, lines: Line[], selected?: ProviderSelection[]) {
  const groups = cart.deliveryGroups.nodes;
  const requiresShipping = cart.lines.nodes.some(line => line.merchandise.requiresShipping);
  const packages = groups.map((group, packageId) => ({
    packageId,
    ...(group.cartLines && {
      lineIndexes: group.cartLines.nodes.map(line => lines.findIndex(expected => expected.id === line.merchandise.id))
    }),
    options: group.deliveryOptions.filter(rate => rate.deliveryMethodType === 'SHIPPING').map(rate => ({
      rateId: publicRateId(rate.handle), name: rate.title, shippingCents: rate.estimatedCost,
      selected: selected !== undefined && group.selectedDeliveryOption?.handle === rate.handle
    }))
  }));
  if (new Set(groups.map(group => group.id)).size !== groups.length ||
      packages.some(group => new Set(group.options.map(rate => rate.rateId)).size !== group.options.length)) {
    throw new AccessError(502, 'store_quote_unavailable');
  }
  if (selected && (groups.length !== selected.length || selected.some((choice, index) => {
    const group = groups[index];
    const rate = group.selectedDeliveryOption;
    return group.id !== choice.deliveryGroupId || rate?.handle !== choice.deliveryOptionHandle ||
      rate.deliveryMethodType !== 'SHIPPING' || !group.deliveryOptions.some(option =>
        option.handle === rate.handle && option.estimatedCost === rate.estimatedCost && option.deliveryMethodType === 'SHIPPING');
  }))) throw new AccessError(409, 'store_shipping_options_changed');
  if (requiresShipping && (!groups.length || packages.some(group => !group.options.length))) {
    throw new AccessError(409, 'store_shipping_unavailable');
  }
  const confirmed = selected !== undefined || (!requiresShipping && groups.length === 0);
  return {
    packages, subtotalCents: cart.cost.subtotalAmount,
    shippingCents: confirmed ? groups.reduce((sum, group) => sum + (group.selectedDeliveryOption?.estimatedCost ?? 0), 0) : null,
    totalCents: confirmed ? cart.cost.totalAmount : null,
    shippingMethods: confirmed ? groups.flatMap(group => group.selectedDeliveryOption?.title ?? []) : []
  };
}

export async function createShopifyDeliveryCart(shop: string, lines: Line[], subtotal: number, address: Draft['address'], transport: typeof fetch) {
  const cart = await requestCart(shop, 'cartCreate', { input: {
    lines: lines.map(({ id, quantity }) => ({ merchandiseId: id, quantity })),
    buyerIdentity: { countryCode: 'BR' },
    delivery: { addresses: [{ address: { deliveryAddress: address }, selected: true,
      oneTimeUse: true, validationStrategy: 'COUNTRY_CODE_ONLY' }] }
  } }, transport);
  verifyCart(cart, lines, subtotal);
  const delivery = mapDelivery(cart, lines);
  return { delivery, cartId: cart.id, groups: cart.deliveryGroups.nodes.map(group => ({
    id: group.id,
    handles: group.deliveryOptions.filter(rate => rate.deliveryMethodType === 'SHIPPING').map(rate => rate.handle)
  })) };
}

export async function selectShopifyDeliveryOptions(shop: string, lines: Line[], subtotal: number, draft: Draft,
    selections: Selection[], transport: typeof fetch) {
  const requested = new Map(selections.map(selection => [selection.packageId, selection.rateId]));
  if (requested.size !== selections.length || requested.size !== draft.groups.length) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  const options = draft.groups.map((group, index) => {
    const deliveryOptionHandle = group.handles.find(candidate => publicRateId(candidate) === requested.get(index));
    if (!deliveryOptionHandle) throw new AccessError(409, 'store_shipping_options_changed');
    return { deliveryGroupId: group.id, deliveryOptionHandle };
  });
  const cart = await requestCart(shop, 'cartSelectedDeliveryOptionsUpdate', { cartId: draft.cartId, options }, transport);
  verifyCart(cart, lines, subtotal);
  if (cart.id !== draft.cartId) throw new AccessError(409, 'store_cart_changed');
  const delivery = mapDelivery(cart, lines, options);
  return { delivery, options };
}
