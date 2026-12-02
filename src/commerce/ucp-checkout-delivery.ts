import type { Prisma, StorefrontQuote } from '@prisma/client';
import { z } from 'zod';
import { AccessError, CredentialService, hashToken } from '../security/credentials';
import { storefrontDeliveryInput, shippingSelection } from './delivery-input';
import { quoteStorefrontDelivery, storefrontReviewLines } from './storefront-quote';

export const fulfillmentCapability = 'dev.ucp.shopping.fulfillment';
const lineRequest = z.object({ id: z.string().max(64).optional(),
  item: z.strictObject({ id: z.string().max(100) }), quantity: z.number().int().min(1).max(10)
}).strict();
const destinationRequest = z.strictObject({
  id: z.literal('destination').optional(),
  address_country: z.literal('BR'), postal_code: storefrontDeliveryInput.shape.postcode,
  address_region: storefrontDeliveryInput.shape.state, address_locality: storefrontDeliveryInput.shape.city
});
export const ucpDeliveryUpdate = z.strictObject({
  id: z.string().uuid().optional(), line_items: z.array(lineRequest).min(1).max(20),
  fulfillment: z.strictObject({ methods: z.tuple([z.strictObject({
    id: z.literal('shipping').optional(), type: z.literal('shipping'),
    selected_destination_id: z.literal('destination').optional(),
    line_item_ids: z.array(z.string().max(64)).max(20).optional(),
    destinations: z.tuple([destinationRequest]).optional(),
    groups: z.array(z.strictObject({
      id: z.string().regex(/^(0|[1-9]\d{0,9})$/),
      selected_option_id: shippingSelection.shape.rateId
    })).min(1).max(20).optional()
  })]) })
});
const cents = z.number().int().nonnegative();
const deliveryState = z.object({
  destination: storefrontDeliveryInput.omit({ selections: true, deliveryDraftId: true }),
  deliveryDraftId: z.string().uuid().nullable(),
  deliveryReviewId: z.string().uuid().nullable(),
  shippingCents: cents.nullable(), totalCents: cents.nullable(),
  packages: z.array(z.object({
    packageId: shippingSelection.shape.packageId,
    lineIndexes: z.array(z.number().int().min(0).max(19)).min(1).max(20),
    options: z.array(z.object({
      rateId: shippingSelection.shape.rateId, name: z.string().min(1).max(200), shippingCents: cents, selected: z.boolean()
    })).min(1).max(50)
  })).max(20)
});
export type UcpDelivery = z.infer<typeof deliveryState>;

export function readUcpDelivery(credentials: CredentialService, quote: StorefrontQuote) {
  if (!quote.ucpDeliveryState || quote.canceledAt) return null;
  return deliveryState.parse(JSON.parse(credentials.openUcpDelivery(quote.id, quote.ucpDeliveryState)));
}

export async function updateUcpDelivery<Response extends Prisma.InputJsonObject>(
  credentials: CredentialService, quote: StorefrontQuote,
  input: z.infer<typeof ucpDeliveryUpdate>, transports: Parameters<typeof quoteStorefrontDelivery>[5],
  options: { requestKey?: string; multiGroup: boolean; serialize: (state: UcpDelivery) => Response }
) {
  const { db } = credentials;
  const { id, buyerSessionHash } = quote;
  const scopeHash = options.requestKey ? hashToken(JSON.stringify(['ucp-delivery', id, buyerSessionHash, options.requestKey])) : null;
  const requestHash = scopeHash ? credentials.fingerprintUcpDelivery(JSON.stringify(input)) : null;
  if (scopeHash) {
    const cached = await db.storefrontCheckoutReplay.findUnique({ where: { scopeHash } });
    if (cached && cached.expiresAt > new Date()) {
      if (cached.requestHash !== requestHash) throw new AccessError(409, 'checkout_idempotency_conflict');
      return cached.response as Response;
    }
  }
  if (quote.canceledAt) throw new AccessError(409, 'checkout_canceled');
  if (quote.expiresAt <= new Date()) throw new AccessError(404, 'quote_not_found');
  const lines = storefrontReviewLines.parse(quote.lines);
  if ((input.id && input.id !== id) || input.line_items.length !== lines.length || input.line_items.some((line, index) => {
    const source = lines[index];
    return (line.id !== undefined && line.id !== 'li_' + (index + 1)) || line.quantity !== source.quantity ||
      line.item.id !== [source.offerId, source.variantId ?? '', source.revision].join(':');
  })) throw new AccessError(409, 'checkout_items_changed');

  const [method] = input.fulfillment.methods;
  if (method.line_item_ids && (new Set(method.line_item_ids).size !== method.line_item_ids.length ||
    method.line_item_ids.some(lineId => !lines.some((_line, index) => lineId === 'li_' + (index + 1))))) {
    throw new AccessError(409, 'checkout_items_changed');
  }
  const previous = readUcpDelivery(credentials, quote);
  const address = method.destinations?.[0];
  const destination = address ? {
    postcode: address.postal_code.replace('-', ''), state: address.address_region, city: address.address_locality
  } : method.selected_destination_id ? previous?.destination : undefined;
  if (!destination) throw new AccessError(400, 'checkout_destination_required');

  const selections = method.groups?.map(group => shippingSelection.parse({ packageId: Number(group.id), rateId: group.selected_option_id }));
  if (selections) {
    const distinct = new Set(selections.map(choice => choice.packageId));
    if (previous?.destination.postcode !== destination.postcode || previous.destination.city !== destination.city ||
      previous.destination.state !== destination.state || distinct.size !== selections.length ||
      previous.packages.length !== selections.length || selections.some(choice => !previous.packages.some(group =>
        group.packageId === choice.packageId && group.options.some(option => option.rateId === choice.rateId)))) {
      throw new AccessError(409, 'store_shipping_options_changed');
    }
  }

  const lockUntil = new Date(Date.now() + 60_000);
  const held = { id, buyerSessionHash, ucpDeliveryLockUntil: lockUntil };
  const now = new Date();
  const live = { canceledAt: null, expiresAt: { gt: now } };
  const reserved = await db.storefrontQuote.updateMany({
    where: { id, buyerSessionHash, ...live, ucpDeliveryState: quote.ucpDeliveryState,
      OR: [{ ucpDeliveryLockUntil: null }, { ucpDeliveryLockUntil: { lte: now } }] },
    data: { ucpDeliveryLockUntil: lockUntil }
  });
  if (!reserved.count) throw new AccessError(409, 'checkout_delivery_changed');
  try {
    const delivery = await quoteStorefrontDelivery(db, credentials, id, buyerSessionHash, storefrontDeliveryInput.parse({
      ...destination, selections, deliveryDraftId: selections ? previous?.deliveryDraftId ?? undefined : undefined
    }), transports, 'ucp');
    const definitive = selections !== undefined || delivery.packages.length === 0;
    const candidate = deliveryState.safeParse({
      destination,
      deliveryDraftId: 'deliveryDraftId' in delivery ? delivery.deliveryDraftId ?? null : null,
      deliveryReviewId: definitive ? delivery.deliveryReviewId : null,
      shippingCents: definitive ? delivery.shippingCents : null,
      totalCents: definitive ? delivery.totalCents : null,
      packages: delivery.packages.map(group => ({
        ...group, options: group.options.map(option => ({ ...option, selected: definitive && option.selected }))
      }))
    });
    if (!candidate.success || candidate.data.packages.some(group =>
      group.lineIndexes.some(index => index >= lines.length) || new Set(group.lineIndexes).size !== group.lineIndexes.length)) {
      throw new AccessError(502, 'store_shipping_groups_unavailable');
    }
    if (candidate.data.packages.length > 1 && !options.multiGroup) throw new AccessError(409, 'store_requires_multiple_shipping_groups');
    const state = credentials.sealUcpDelivery(id, JSON.stringify(candidate.data));
    const response = options.serialize(candidate.data);
    await db.$transaction(async tx => {
      const updated = await tx.storefrontQuote.updateMany({
        where: { ...held, canceledAt: null, expiresAt: { gt: new Date() } },
        data: { ucpDeliveryState: state, ucpDeliveryLockUntil: null }
      });
      if (!updated.count) throw new AccessError(409, 'checkout_delivery_changed');
      if (scopeHash && requestHash) {
        const replay = { requestHash, response, expiresAt: new Date(Date.now() + 24 * 60 * 60_000) };
        await tx.storefrontCheckoutReplay.upsert({ where: { scopeHash }, create: { scopeHash, ...replay }, update: replay });
      }
    });
    return response;
  } catch (error) {
    await db.storefrontQuote.updateMany({ where: held, data: { ucpDeliveryLockUntil: null } });
    throw error;
  }
}
