import { z } from 'zod';
import { readProviderJson } from '../http/read-provider-json';
import { AccessError, normalizeStoreUrl } from '../security/credentials';
import { shippingSelection, storefrontDeliveryInput } from './delivery-input';

export const deliveryRequestSchema = storefrontDeliveryInput.omit({ deliveryDraftId: true }).required({ state: true, city: true });

const amount = z.string().regex(/^\d{1,14}$/).transform(Number);
const nullableAmount = amount.nullable().transform(value => value ?? 0);
export const wooCartSchema = z.object({
  needs_shipping: z.boolean(),
  payment_methods: z.array(z.string()).max(100).default([]),
  items: z.array(z.object({ id: z.number().int(), quantity: z.number().int(), key: z.string().max(200).optional() })).max(20),
  shipping_rates: z.array(z.object({
    package_id: shippingSelection.shape.packageId,
    items: z.array(z.object({ key: z.string().max(200) })).max(20).optional(),
    shipping_rates: z.array(z.object({
      rate_id: shippingSelection.shape.rateId, selected: z.boolean(), name: z.string().max(200),
      price: amount, taxes: amount
    })).max(50)
  })).max(20),
  totals: z.object({
    currency_code: z.literal('BRL'),
    currency_minor_unit: z.literal(2),
    total_items: amount,
    total_shipping: nullableAmount,
    total_shipping_tax: nullableAmount,
    total_price: amount
  })
});

export function nativeWooQuoteEnabled(storeUrl: string) {
  const allowed = (process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS ?? '').split(',').map(value => value.trim());
  return allowed.includes(storeUrl);
}

export function nativeWooOrderEnabled(storeUrl: string) {
  return (process.env.BOOPAY_WOO_NATIVE_ORDER_URLS ?? '').split(',').map(value => value.trim()).includes(storeUrl);
}

type CartLine = { id: number; quantity: number; variation?: { attribute: string; value: string }[] };

export async function quoteWooDelivery(
  storeUrl: string, lines: CartLine[], destination: z.infer<typeof deliveryRequestSchema>, transport: typeof fetch = fetch
) {
  if (!nativeWooQuoteEnabled(storeUrl)) throw new AccessError(409, 'native_shipping_unavailable');
  const base = normalizeStoreUrl(storeUrl);
  const signal = AbortSignal.timeout(15_000);
  let token: string | null = null;
  async function request(path: string, body?: object) {
    let response: Response;
    try {
      response = await transport(base + '/wp-json/wc/store/v1/cart' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Accept: 'application/json',
          ...(token ? { 'Cart-Token': token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error', signal
      });
    } catch {
      throw new AccessError(502, 'store_quote_unavailable');
    }
    if (!response.ok) throw new AccessError(502, 'store_quote_unavailable');
    token = response.headers.get('Cart-Token') ?? token;
    if (!token || token.length > 4096) throw new AccessError(502, 'store_quote_unavailable');

    const parsed = wooCartSchema.safeParse(await readProviderJson(response));
    if (!parsed.success) throw new AccessError(502, 'store_quote_unavailable');
    return parsed.data;
  }

  const empty = await request('');
  if (empty.items.length !== 0) throw new AccessError(502, 'store_quote_unavailable');
  for (const line of lines) await request('/add-item', line);
  const address = { country: 'BR', state: destination.state, city: destination.city, postcode: destination.postcode.replace('-', '') };
  let cart = await request('/update-customer', { shipping_address: address, billing_address: address });
  const selections = destination.selections;
  if (selections) {
    const packages = new Map(selections.map(selection => [selection.packageId, selection.rateId]));
    if (!cart.needs_shipping || packages.size !== selections.length || packages.size !== cart.shipping_rates.length) {
      throw new AccessError(409, 'store_shipping_options_changed');
    }
    for (const group of cart.shipping_rates) {
      if (!group.shipping_rates.some(rate => rate.rate_id === packages.get(group.package_id))) {
        throw new AccessError(409, 'store_shipping_options_changed');
      }
    }
    for (const { packageId, rateId } of selections) {
      cart = await request('/select-shipping-rate', { package_id: packageId, rate_id: rateId });
    }
    if (cart.shipping_rates.length !== packages.size || cart.shipping_rates.some(group =>
      !group.shipping_rates.some(rate => rate.selected && rate.rate_id === packages.get(group.package_id)))) {
      throw new AccessError(409, 'store_shipping_options_changed');
    }
  }
  const quantities = new Map(cart.items.map(item => [item.id, item.quantity]));
  if (cart.items.length !== lines.length || lines.some(line => quantities.get(line.id) !== line.quantity)) {
    throw new AccessError(409, 'store_cart_changed');
  }

  const groups = cart.needs_shipping ? cart.shipping_rates : [];
  if (cart.needs_shipping && (!groups.length || groups.some(group => !group.shipping_rates.length))) {
    throw new AccessError(409, 'store_shipping_unavailable');
  }
  const methods = groups.map(group => group.shipping_rates.find(rate => rate.selected));
  const totalEstimated = methods.every(Boolean);
  const lineIndexesByKey = new Map(cart.items.flatMap(item =>
    item.key ? [[item.key, lines.findIndex(line => line.id === item.id)] as const] : []));
  return {
    cartToken: token,
    bankTransferAvailable: cart.payment_methods.includes('bacs'),
    needsShipping: cart.needs_shipping,
    currency: 'BRL' as const,
    subtotalCents: cart.totals.total_items,
    shippingCents: totalEstimated ? cart.totals.total_shipping + cart.totals.total_shipping_tax : null,
    totalCents: totalEstimated ? cart.totals.total_price : null,
    packages: groups.map(group => ({
      packageId: group.package_id,
      ...(group.items && { lineIndexes: group.items.map(item => lineIndexesByKey.get(item.key) ?? -1) }),
      options: group.shipping_rates.map(rate => ({
        rateId: rate.rate_id, name: rate.name, selected: rate.selected, shippingCents: rate.price + rate.taxes
      }))
    })),
    shippingMethods: methods.flatMap(method => method ? [method.name] : [])
  };
}
