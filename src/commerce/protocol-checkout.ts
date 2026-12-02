import { z } from 'zod';
import { createStorefrontQuote, lockStorefrontCheckout, quoteInput, quoteView, saveStorefrontQuote } from './storefront-quote';
import type { CheckoutProtocol } from './protocol-version';
import { storefrontDeliveryInput } from './delivery-input';
import type { Prisma, PrismaClient, StorefrontQuote } from '@prisma/client';
import { AccessError, hashToken } from '../security/credentials';

const itemReference = z.string().regex(/^[0-9a-f-]{36}:(?:[1-9]\d{0,9})?:\d{1,16}$/i);
const acpCreate = z.object({ items: z.array(z.object({
  id: itemReference, quantity: z.number().int().min(1).max(10)
}).strict()).min(1).max(20) }).strict();
const ucpCreate = z.object({ line_items: z.array(z.object({
  item: z.object({ id: itemReference }).strict(),
  quantity: z.number().int().min(1).max(10)
}).strict()).min(1).max(20) }).strict();

export function readProtocolCheckoutCreate(protocol: CheckoutProtocol, input: unknown) {
  const items = protocol === 'acp' ? acpCreate.parse(input).items
    : ucpCreate.parse(input).line_items.map(({ item, quantity }) => ({ id: item.id, quantity }));
  return quoteInput.parse({ lines: items.map(({ id, quantity }) => {
    const [offerId, variant, revision] = id.split(':');
    return { offerId, variantId: variant ? Number(variant) : null, revision, quantity };
  }) });
}

export function protocolCheckoutRequest(protocol: CheckoutProtocol, lines: z.infer<typeof quoteInput>['lines']) {
  const items = lines.map(({ offerId, variantId, revision, quantity }) => ({
    id: [offerId, variantId ?? '', revision].join(':'), quantity
  }));
  return protocol === 'acp' ? { items }
    : { line_items: items.map(({ id, quantity }) => ({ item: { id }, quantity })) };
}

export const checkoutIdempotencyKey = z.string().min(1).max(255).regex(/^[!-~]+$/);
const checkoutReplayLifetime = 24 * 60 * 60_000;
type CheckoutResponse = Omit<Awaited<ReturnType<typeof quoteView>>, 'expiresAt'> & { expiresAt: string };

export async function openProtocolCheckout(
  db: PrismaClient, owner: string, protocol: CheckoutProtocol, body: unknown,
  operation?: { key: string; merchantId?: number }
): Promise<CheckoutResponse> {
  if (!operation) {
    const quote = await createStorefrontQuote(db, owner, readProtocolCheckoutCreate(protocol, body), protocol);
    return { ...await quoteView(db, quote), expiresAt: quote.expiresAt.toISOString() };
  }
  return openReplayableProtocolCheckout(db, owner, protocol, body, operation, async (tx, quote) => ({
    ...await quoteView(tx, quote), expiresAt: quote.expiresAt.toISOString()
  }));
}

export async function openReplayableProtocolCheckout<Response extends Prisma.InputJsonObject>(
  db: PrismaClient, owner: string, protocol: CheckoutProtocol, body: unknown,
  operation: { key: string; merchantId?: number },
  serialize: (tx: Prisma.TransactionClient, quote: StorefrontQuote) => Response | Promise<Response>
): Promise<Response> {
  const scopeHash = hashToken(JSON.stringify([protocol, operation.merchantId ?? null, owner, checkoutIdempotencyKey.parse(operation.key)]));
  return db.$transaction(async tx => {
    await lockStorefrontCheckout(tx, 'create:' + scopeHash);
    const previous = await tx.storefrontCheckoutReplay.findUnique({ where: { scopeHash } });
    const request = readProtocolCheckoutCreate(protocol, body);
    const requestHash = hashToken(JSON.stringify(request.lines.map(line => [line.offerId, line.variantId, line.revision, line.quantity])));
    if (previous && previous.expiresAt > new Date()) {
      if (previous.requestHash !== requestHash) throw new AccessError(409, 'checkout_idempotency_conflict');
      return previous.response as Response;
    }
    const quote = await saveStorefrontQuote(tx, owner, request, protocol, operation.merchantId);
    const response = await serialize(tx, quote);
    const replay = { requestHash, response, expiresAt: new Date(Date.now() + checkoutReplayLifetime) };
    await tx.storefrontCheckoutReplay.upsert({
      where: { scopeHash }, create: { scopeHash, ...replay }, update: replay
    });
    return response;
  });
}

const packageReference = z.string().regex(/^(0|[1-9]\d{0,9})$/).transform(Number);
const postalCode = storefrontDeliveryInput.shape.postcode;
const draft = storefrontDeliveryInput.shape.deliveryDraftId;
const acpDelivery = z.object({
  checkout: z.object({
    fulfillment_details: z.object({ address: z.object({
      country: z.literal('BR'), postal_code: postalCode, city: storefrontDeliveryInput.shape.city,
      state: storefrontDeliveryInput.shape.state
    }).strict() }).strict(),
    selected_fulfillment_options: z.array(z.object({
      type: z.literal('shipping'), shipping: z.object({
        option_id: z.string().max(211).regex(/^(0|[1-9]\d{0,9}):[\s\S]+$/)
      }).strict()
    }).strict()).min(1).max(20).optional()
  }).strict(), deliveryDraftId: draft
}).strict();
const ucpDelivery = z.object({
  checkout: z.object({
    fulfillment: z.object({ methods: z.tuple([z.object({
      type: z.literal('shipping'), selected_destination_id: z.literal('destination'),
      destinations: z.tuple([z.object({
        id: z.literal('destination'), address_country: z.literal('BR'), postal_code: postalCode,
        address_locality: storefrontDeliveryInput.shape.city, address_region: storefrontDeliveryInput.shape.state
      }).strict()]),
      groups: z.array(z.object({ id: packageReference, selected_option_id: z.string().min(1).max(200) }).strict())
        .min(1).max(20).optional()
    }).strict()]) }).strict()
  }).strict(), deliveryDraftId: draft
}).strict();

export function readProtocolCheckoutDelivery(protocol: CheckoutProtocol, input: unknown) {
  if (protocol === 'acp') {
    const { checkout, deliveryDraftId } = acpDelivery.parse(input);
    const { postal_code: postcode, city, state } = checkout.fulfillment_details.address;
    const selections = checkout.selected_fulfillment_options?.map(({ shipping: { option_id: option } }) => {
      const separator = option.indexOf(':');
      return { packageId: packageReference.parse(option.slice(0, separator)), rateId: option.slice(separator + 1) };
    });
    return storefrontDeliveryInput.parse({ postcode, city, state, selections, deliveryDraftId });
  }
  const { checkout, deliveryDraftId } = ucpDelivery.parse(input);
  const { destinations: [address], groups } = checkout.fulfillment.methods[0];
  return storefrontDeliveryInput.parse({ postcode: address.postal_code, city: address.address_locality,
    state: address.address_region, deliveryDraftId,
    selections: groups?.map(({ id, selected_option_id }) => ({ packageId: id, rateId: selected_option_id }))
  });
}
