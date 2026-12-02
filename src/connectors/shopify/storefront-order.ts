import { z } from 'zod';
import { readProviderJson } from '../../http/read-provider-json';
import { AccessError } from '../../security/credentials';
import { shopifyDomain } from './authorization';
import { shopifyVariantId } from './storefront-delivery';

const draftId = z.string().regex(/^gid:\/\/shopify\/DraftOrder\/\d{1,20}$/);
const orderId = z.string().regex(/^gid:\/\/shopify\/Order\/\d{1,20}$/);
const amount = z.object({
  currencyCode: z.literal('BRL'),
  amount: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/)
}).transform(({ amount }) => {
  const [reais, cents = ''] = amount.split('.');
  return Number(reais) * 100 + Number(cents.padEnd(2, '0'));
});
const moneyBag = z.object({ presentmentMoney: amount }).transform(value => value.presentmentMoney);
const completedOrder = z.object({
  id: orderId,
  name: z.string().min(1).max(120),
  displayFinancialStatus: z.enum(['AUTHORIZED', 'EXPIRED', 'PAID', 'PARTIALLY_PAID',
    'PARTIALLY_REFUNDED', 'PENDING', 'REFUNDED', 'VOIDED']),
  displayFulfillmentStatus: z.string().min(1).max(40),
  cancelledAt: z.iso.datetime({ offset: true }).nullable(),
  fulfillments: z.array(z.object({
    displayStatus: z.string().regex(/^[A-Z_]{1,40}$/).nullable(),
    requiresShipping: z.boolean(),
    trackingInfo: z.array(z.object({
      number: z.string().trim().max(100).nullable(),
      company: z.string().trim().max(100).nullable()
    })).max(10)
  })).max(20).optional()
});
const draft = z.object({
  id: draftId,
  status: z.literal('OPEN'),
  tags: z.array(z.string()),
  totalPriceSet: moneyBag,
  totalLineItemsPriceSet: moneyBag,
  totalShippingPriceSet: moneyBag,
  paymentTerms: z.object({ paymentTermsType: z.literal('RECEIPT') }),
  lineItems: z.object({
    pageInfo: z.object({ hasNextPage: z.literal(false) }),
    nodes: z.array(z.object({
      quantity: z.number().int().positive(),
      variant: z.object({ id: shopifyVariantId }),
      originalUnitPriceSet: moneyBag
    })).min(1).max(20)
  })
});
const draftWithOrder = z.object({ id: draftId, order: completedOrder.nullable() });
const packet = z.object({ data: z.record(z.string(), z.unknown()), errors: z.array(z.unknown()).max(0).optional() });
const draftFields = `
  id status tags
  paymentTerms { paymentTermsType }
  totalPriceSet { presentmentMoney { amount currencyCode } }
  totalLineItemsPriceSet { presentmentMoney { amount currencyCode } }
  totalShippingPriceSet { presentmentMoney { amount currencyCode } }
  lineItems(first: 20) { pageInfo { hasNextPage } nodes {
    quantity variant { id } originalUnitPriceSet { presentmentMoney { amount currencyCode } }
  } }
`;
const orderFields = 'id name displayFinancialStatus displayFulfillmentStatus cancelledAt';

export type ShopifyOrderReview = {
  reference: string;
  lines: { id: string; quantity: number; unitPriceCents: number }[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  shippingTitle?: string;
};
type Address = {
  firstName: string; lastName: string; address1: string; address2: string;
  city: string; provinceCode: string; zip: string; phone: string;
};

export class ShopifyStorefrontOrders {
  private readonly endpoint: string;

  constructor(shop: string, private readonly accessToken: string, private readonly transport: typeof fetch = fetch) {
    this.endpoint = 'https://' + shopifyDomain.parse(shop) + '/admin/api/2026-10/graphql.json';
  }

  private async request(query: string, variables: object) {
    try {
      const response = await this.transport(this.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Shopify-Access-Token': this.accessToken },
        body: JSON.stringify({ query, variables })
      });
      if (response.ok) return packet.parse(await readProviderJson(response)).data;
    } catch {
      // Provider responses may contain buyer data and must not reach the client or logs.
    }
    throw new AccessError(502, 'shopify_order_unavailable');
  }

  async createDraft(review: ShopifyOrderReview, buyer: { email: string; address: Address }) {
    const data = await this.request(
      'query BoopayPaymentTerms { paymentTermsTemplates(paymentTermsType: RECEIPT) { id paymentTermsType } }', {}
    );
    const templates = z.array(z.object({
      id: z.string().regex(/^gid:\/\/shopify\/PaymentTermsTemplate\/\d{1,20}$/), paymentTermsType: z.literal('RECEIPT')
    })).length(1).safeParse(data.paymentTermsTemplates);
    if (!templates.success) throw new AccessError(409, 'shopify_payment_terms_unavailable');

    const input = {
      email: buyer.email,
      shippingAddress: { ...buyer.address, countryCode: 'BR' },
      billingAddress: { ...buyer.address, countryCode: 'BR' },
      presentmentCurrencyCode: 'BRL',
      lineItems: review.lines.map(({ id, quantity }) => ({ variantId: id, quantity })),
      paymentTerms: { paymentTermsTemplateId: templates.data[0].id },
      tags: ['boopay-' + review.reference],
      visibleToCustomer: false,
      acceptAutomaticDiscounts: false,
      allowDiscountCodesInCheckout: false,
      ...(review.shippingTitle ? { shippingLine: { title: review.shippingTitle, priceWithCurrency: {
        currencyCode: 'BRL', amount: (review.shippingCents / 100).toFixed(2)
      } } } : {})
    };
    const result = await this.request(
      `mutation BoopayDraftCreate($input: DraftOrderInput!) {
        draftOrderCreate(input: $input) { draftOrder { id } userErrors { field } }
      }`, { input }
    );
    const parsed = z.object({ draftOrder: z.object({ id: draftId }), userErrors: z.array(z.unknown()).max(0) })
      .safeParse(result.draftOrderCreate);
    if (!parsed.success) throw new AccessError(502, 'shopify_order_unavailable');
    return parsed.data.draftOrder.id;
  }

  async completeDraft(id: string, review: ShopifyOrderReview) {
    const data = await this.request(`query BoopayVerifyDraft($id: ID!) { draftOrder(id: $id) { ${draftFields} } }`,
      { id: draftId.parse(id) });
    const parsed = draft.safeParse(data.draftOrder);
    if (!parsed.success) throw new AccessError(409, 'shopify_draft_changed');
    const active = parsed.data;
    const lines = new Map(active.lineItems.nodes.map(line => [line.variant.id, line]));
    if (active.id !== id || !active.tags.includes('boopay-' + review.reference) ||
        active.totalPriceSet !== review.totalCents || active.totalLineItemsPriceSet !== review.subtotalCents ||
        active.totalShippingPriceSet !== review.shippingCents || lines.size !== active.lineItems.nodes.length ||
        lines.size !== review.lines.length || review.lines.some(line => {
          const providerLine = lines.get(line.id);
          return providerLine?.quantity !== line.quantity || providerLine.originalUnitPriceSet !== line.unitPriceCents;
        })) throw new AccessError(409, 'shopify_draft_changed');

    const result = await this.request(`mutation BoopayDraftComplete($id: ID!) {
      draftOrderComplete(id: $id) { draftOrder { id order { ${orderFields} } } userErrors { field } }
    }`, { id });
    const completed = z.object({ draftOrder: draftWithOrder, userErrors: z.array(z.unknown()).max(0) })
      .safeParse(result.draftOrderComplete);
    if (!completed.success || completed.data.draftOrder.id !== id || !completed.data.draftOrder.order) {
      throw new AccessError(502, 'shopify_order_unavailable');
    }
    return completed.data.draftOrder.order;
  }

  async readDraftOrder(id: string) {
    const data = await this.request(`query BoopayDraftStatus($id: ID!) {
      draftOrder(id: $id) { id order {
        ${orderFields}
        fulfillments(first: 20) { displayStatus requiresShipping trackingInfo(first: 10) { number company } }
      } }
    }`, { id: draftId.parse(id) });
    const parsed = draftWithOrder.safeParse(data.draftOrder);
    if (!parsed.success || parsed.data.id !== id) throw new AccessError(502, 'shopify_order_unavailable');
    return parsed.data.order;
  }
}
