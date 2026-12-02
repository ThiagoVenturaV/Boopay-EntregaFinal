import type { PrismaClient, StorefrontQuote } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { checkoutIdempotencyKey, openReplayableProtocolCheckout } from '../commerce/protocol-checkout';
import { checkoutProtocolVersions } from '../commerce/protocol-version';
import { cancelStorefrontCheckout, storefrontReviewLines } from '../commerce/storefront-quote';
import { AccessError, type CredentialService } from '../security/credentials';
import { fulfillmentCapability, readUcpDelivery, ucpDeliveryUpdate, updateUcpDelivery, type UcpDelivery } from '../commerce/ucp-checkout-delivery';

export const checkoutCapability = 'dev.ucp.shopping.checkout';
const version = checkoutProtocolVersions.ucp;
const metadata = { version, capabilities: { [checkoutCapability]: [{ version }] } };
const quoteLines = z.array(storefrontReviewLines.element.extend({ name: z.string().min(1).max(500) })).min(1).max(20);
const quoteId = z.object({ id: z.string().uuid() });
type CheckoutPlatform = { owner: string; merchantId: number; termsUrl: string; privacyUrl: string;
  canQuoteDelivery: boolean; multiGroup: boolean };

function checkoutResource(quote: StorefrontQuote, platform: CheckoutPlatform, delivery: UcpDelivery | null = null) {
  const items = quoteLines.parse(quote.lines);
  return {
    ucp: delivery ? { version, capabilities: { ...metadata.capabilities, [fulfillmentCapability]: [{ version }] } } : metadata,
    id: quote.id,
    status: quote.canceledAt ? 'canceled' : 'incomplete',
    currency: 'BRL',
    expires_at: quote.expiresAt.toISOString(),
    line_items: items.map((line, index) => {
      const amount = line.unitPriceCents * line.quantity;
      return {
        id: 'li_' + (index + 1),
        item: { id: [line.offerId, line.variantId ?? '', line.revision].join(':'), title: line.name, price: line.unitPriceCents },
        quantity: line.quantity,
        totals: [{ type: 'subtotal', amount }, { type: 'total', amount }]
      };
    }),
    totals: [
      { type: 'subtotal', amount: Number(quote.subtotalCents) },
      ...(delivery?.shippingCents != null ? [{ type: 'fulfillment', amount: delivery.shippingCents }] : []),
      ...(delivery?.totalCents != null ? [{ type: 'total', amount: delivery.totalCents }] : [])
    ],
    ...(delivery && { fulfillment: { methods: [{
      id: 'shipping', type: 'shipping', selected_destination_id: 'destination',
      destinations: [{ id: 'destination', address_country: 'BR' }],
      line_item_ids: [...new Set(delivery.packages.flatMap(group => group.lineIndexes.map(index => 'li_' + (index + 1))))],
      groups: delivery.packages.map(group => {
        const selected = group.options.find(option => option.selected);
        return {
          id: String(group.packageId), line_item_ids: group.lineIndexes.map(index => 'li_' + (index + 1)),
          ...(selected && { selected_option_id: selected.rateId }),
          options: group.options.map(option => ({
            id: option.rateId, title: option.name, totals: [{ type: 'total', amount: option.shippingCents }]
          }))
        };
      })
    }] } }),
    links: [
      { type: 'terms_of_service', url: platform.termsUrl },
      { type: 'privacy_policy', url: platform.privacyUrl }
    ]
  };
}

function failure(reply: FastifyReply, status: number, code: string, content: string) {
  return reply.code(status).send({
    ucp: { ...metadata, status: 'error' },
    messages: [{ type: 'error', code, content, ...(status === 200 && { severity: 'recoverable' }) }]
  });
}

export function ucpCheckoutRoutes(
  app: FastifyInstance, db: PrismaClient, credentials: CredentialService,
  platformFor: (request: FastifyRequest, reply: FastifyReply) => Promise<CheckoutPlatform | null>,
  transports: Parameters<typeof updateUcpDelivery>[3]
) {
  const path = '/ucp/checkout-sessions';
  async function readCheckout(id: string, platform: CheckoutPlatform, includeExpired = false) {
    const quote = await db.storefrontQuote.findFirst({
      where: { id, merchantId: platform.merchantId, buyerSessionHash: platform.owner, checkoutProtocol: 'ucp',
        ...(!includeExpired && { OR: [{ expiresAt: { gt: new Date() } }, { canceledAt: { not: null } }] }) }
    });
    if (!quote) throw new AccessError(404, 'quote_not_found');
    return quote;
  }

  function checkoutHandler(operation: (request: FastifyRequest, reply: FastifyReply, platform: CheckoutPlatform) => Promise<unknown>) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const platform = await platformFor(request, reply);
      if (!platform) return reply;
      try {
        return await operation(request, reply, platform);
      } catch (error) {
        if (error instanceof ZodError) return failure(reply, 400, 'invalid_request', 'Requisição de checkout inválida.');
        if (error instanceof AccessError) {
          if (error.code === 'quote_not_found') return failure(reply, 404, 'not_found', 'Checkout indisponível.');
          if (error.code === 'offer_unavailable' || error.code === 'offer_revision_changed') {
            return failure(reply, 200, 'item_unavailable', 'Atualize a oferta no catálogo antes de continuar.');
          }
          return failure(reply, error.statusCode, error.code, 'Operação de checkout recusada.');
        }
        throw error;
      }
    };
  }

  app.post(path, { bodyLimit: 16 * 1024 }, checkoutHandler(async (request, reply, platform) => {
    const key = checkoutIdempotencyKey.parse(request.headers['idempotency-key']);
    const result = await openReplayableProtocolCheckout(db, platform.owner, 'ucp', request.body,
      { key, merchantId: platform.merchantId }, (_tx, quote) => checkoutResource(quote, platform));
    return reply.code(201).send(result);
  }));

  app.get(path + '/:id', checkoutHandler(async (request, _reply, platform) => {
    const quote = await readCheckout(quoteId.parse(request.params).id, platform);
    return checkoutResource(quote, platform, platform.canQuoteDelivery ? readUcpDelivery(credentials, quote) : null);
  }));

  app.put(path + '/:id', { bodyLimit: 16 * 1024 }, checkoutHandler(async (request, reply, platform) => {
    if (!platform.canQuoteDelivery) return failure(reply, 400, 'capabilities_incompatible', 'Extensão de entrega indisponível.');
    const input = ucpDeliveryUpdate.parse(request.body);
    const key = checkoutIdempotencyKey.optional().parse(request.headers['idempotency-key']);
    const quote = await readCheckout(quoteId.parse(request.params).id, platform, Boolean(key));
    return updateUcpDelivery(credentials, quote, input, transports, {
      requestKey: key, multiGroup: platform.multiGroup, serialize: delivery => checkoutResource(quote, platform, delivery)
    });
  }));

  app.post(path + '/:id/cancel', { bodyLimit: 1024 }, checkoutHandler(async (request, _reply, platform) => {
    if (request.body !== undefined) z.strictObject({}).parse(request.body);
    const { id } = quoteId.parse(request.params);
    const quote = await readCheckout(id, platform);
    const result = await cancelStorefrontCheckout(db, id, platform.owner, 'ucp');
    return checkoutResource({ ...quote, canceledAt: result.canceledAt, expiresAt: result.canceledAt }, platform);
  }));
}
