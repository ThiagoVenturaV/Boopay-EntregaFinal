import { z } from 'zod';
import { requestVtex, vtexOrigin } from '../connectors/vtex/managed-catalog-api';
import { AccessError } from '../security/credentials';
import type { storefrontDeliveryInput } from './delivery-input';

const cents = z.number().int().nonnegative().max(999_999_999_999);
const policySchema = z.object({
  Id: z.number().int(),
  IsActive: z.boolean(),
  CountryCode: z.string().nullable(),
  CurrencyCode: z.string().nullable()
});
const simulationSchema = z.object({
  items: z.array(z.object({
    id: z.string(), requestIndex: z.number().int().nonnegative(), seller: z.string(),
    quantity: z.number().int(), availability: z.string(),
    priceDefinition: z.object({ total: cents }).nullish(),
    sellingPrice: cents.nullish()
  })).max(20),
  logisticsInfo: z.array(z.object({
    itemIndex: z.number().int().nonnegative(),
    slas: z.array(z.object({
      id: z.string().min(1).max(200),
      name: z.string().min(1).max(200),
      deliveryChannel: z.string(),
      price: cents,
      tax: cents.nullish(),
      shippingEstimate: z.string().max(48).nullish(),
      availableDeliveryWindows: z.array(z.unknown()).nullish(),
      deliveryWindow: z.unknown().optional()
    })).max(100)
  })).max(20)
});

type QuoteLine = { id: number; quantity: number; unitPriceCents: number; label: string };

export async function quoteVtexDelivery(
  config: { account: string; salesChannel: number; seller: string },
  lines: QuoteLine[],
  destination: z.infer<typeof storefrontDeliveryInput>,
  transport: typeof fetch = fetch
) {
  const origin = vtexOrigin(config.account);
  const signal = AbortSignal.timeout(15_000);
  const policy = await requestVtex(origin, '/api/catalog_system/pub/saleschannel/' + config.salesChannel,
    policySchema, transport, { signal });
  if (policy.Id !== config.salesChannel || !policy.IsActive || policy.CountryCode !== 'BRA' || policy.CurrencyCode !== 'BRL') {
    throw new AccessError(409, 'native_shipping_unavailable');
  }
  const query = new URLSearchParams({ sc: String(config.salesChannel), RnbBehavior: '1' });
  const result = await requestVtex(origin, '/api/checkout/pub/orderForms/simulation?' + query, simulationSchema, transport, {
    signal,
    body: {
      items: lines.map(line => ({ id: String(line.id), seller: config.seller, quantity: line.quantity })),
      postalCode: destination.postcode.replace('-', ''),
      country: 'BRA'
    }
  });

  const items = new Map(result.items.map(item => [item.requestIndex, item]));
  if (result.items.length !== lines.length || items.size !== lines.length) {
    throw new AccessError(409, 'store_cart_changed');
  }
  let subtotalCents = 0;
  for (const [index, line] of lines.entries()) {
    const item = items.get(index);
    if (!item || item.id !== String(line.id) || item.seller !== config.seller || item.quantity !== line.quantity) {
      throw new AccessError(409, 'store_cart_changed');
    }
    if (item.availability !== 'available') throw new AccessError(409, 'store_shipping_unavailable');
    const total = item.priceDefinition?.total ?? (item.sellingPrice == null ? null : item.sellingPrice * item.quantity);
    if (total === null || total !== line.unitPriceCents * line.quantity) throw new AccessError(409, 'offer_revision_changed');
    subtotalCents += total;
  }

  const logistics = new Map(result.logisticsInfo.map(group => [group.itemIndex, group]));
  if (result.logisticsInfo.length !== lines.length || logistics.size !== lines.length) {
    throw new AccessError(409, 'store_shipping_unavailable');
  }
  const chosen = new Map(destination.selections?.map(selection => [selection.packageId, selection.rateId]));
  if (destination.selections && (chosen.size !== destination.selections.length || chosen.size !== lines.length)) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  const packages = lines.map((line, index) => {
    const eligible = logistics.get(index)?.slas.filter(rate =>
      rate.deliveryChannel === 'delivery' && !rate.availableDeliveryWindows?.length && !rate.deliveryWindow);
    if (!eligible?.length || new Set(eligible.map(rate => rate.id)).size !== eligible.length) {
      throw new AccessError(409, 'store_shipping_unavailable');
    }
    const rate = chosen.get(index);
    if (destination.selections && !eligible.some(option => option.id === rate)) {
      throw new AccessError(409, 'store_shipping_options_changed');
    }
    return {
      packageId: index,
      lineIndexes: [index],
      label: line.label,
      options: eligible.map(option => ({
        rateId: option.id,
        name: option.name,
        shippingCents: option.price + (option.tax ?? 0),
        shippingEstimate: option.shippingEstimate ?? null,
        selected: option.id === rate
      }))
    };
  });
  const rates = packages.flatMap(group => group.options.filter(rate => rate.selected));
  const shippingCents = destination.selections ? rates.reduce((sum, rate) => sum + rate.shippingCents, 0) : null;
  return {
    currency: 'BRL' as const,
    subtotalCents,
    shippingCents,
    totalCents: shippingCents === null ? null : subtotalCents + shippingCents,
    packages,
    shippingMethods: [...new Set(rates.map(rate => rate.name))]
  };
}
