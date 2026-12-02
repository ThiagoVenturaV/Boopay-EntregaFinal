import { z } from 'zod';
import {
  attachVtexCheckoutProfile, createVtexManualCheckout, vtexCheckoutCartEnabled, vtexCheckoutProfileEnabled,
  vtexManualPaymentSystem, vtexPreparedCart
} from '../connectors/vtex/storefront-cart';
import { vtexKeys } from '../connectors/vtex/managed-catalog-api';
import { storefrontDeliveryInput } from './delivery-input';
import { AccessError, hashToken, type CredentialService } from '../security/credentials';
import { claimOrder, orderView } from './storefront-order';

function validCpf(value: string) {
  if (/^(\d)\1+$/.test(value)) return false;
  for (const size of [9, 10]) {
    const sum = [...value.slice(0, size)].reduce((total, digit, index) => total + Number(digit) * (size + 1 - index), 0);
    if ((sum * 10 % 11) % 10 !== Number(value[size])) return false;
  }
  return true;
}

const reviewInput = z.object({
  reviewId: z.string().uuid(),
  expectedTotalCents: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
});
const name = z.string().trim().min(1).max(80);
const checkoutAddress = z.object({
  street: z.string().trim().min(3).max(150),
  number: z.string().trim().min(1).max(20),
  neighborhood: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(100),
  state: storefrontDeliveryInput.shape.state.unwrap(),
  complement: z.string().trim().max(120).default('')
}).strict();
export const vtexBuyerVaultInput = reviewInput.extend({
  firstName: name,
  lastName: name,
  email: z.email().max(254),
  phone: z.string().regex(/^(?:\+55[ ]?)?(?:\(\d{2}\)|\d{2})[ ]?\d{4,5}-?\d{4}$/),
  cpf: z.string().regex(/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/)
    .transform(value => value.replace(/\D/g, '')).refine(validCpf),
  address: checkoutAddress
}).strict();
const stored = z.object({
  purpose: z.literal('vtex-checkout'), expiresAt: z.number().int(),
  revisionHash: z.string(), data: vtexBuyerVaultInput
}).strict();
const reviewedCart = z.object({
  provider: z.literal('vtex'), postcode: z.string().regex(/^\d{8}$/), cart: vtexPreparedCart
});

async function ownedVtexReview(
  credentials: CredentialService, quoteId: string, owner: string, input: z.infer<typeof reviewInput>
) {
  const review = await credentials.db.storefrontDeliveryReview.findFirst({
    where: { id: input.reviewId, quoteId, quote: { buyerSessionHash: owner, expiresAt: { gt: credentials.now() } } },
    select: { id: true, cartContext: true, vtexCheckoutContext: true, totalCents: true,
      quote: { select: { expiresAt: true, integrationId: true, merchantId: true } } }
  });
  if (!review?.cartContext) throw new AccessError(404, 'delivery_review_not_found');
  if (review.totalCents !== BigInt(input.expectedTotalCents)) throw new AccessError(409, 'offer_revision_changed');
  let context: z.infer<typeof reviewedCart>;
  try {
    context = reviewedCart.parse(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)));
  } catch {
    throw new AccessError(409, 'native_order_unavailable');
  }
  const { account, salesChannel, seller } = context.cart;
  const connection = await credentials.db.vtexConnection.findFirst({
    where: { account, salesChannel, seller, integration: { id: review.quote.integrationId,
      merchantId: review.quote.merchantId, platform: 'vtex', revokedAt: null, merchant: { status: 'ativo' } } },
    select: { encryptedKeys: true }
  });
  if (!connection || !vtexCheckoutCartEnabled(account)) throw new AccessError(409, 'native_order_unavailable');
  return { review: { ...review, cartContext: review.cartContext }, context, connection };
}

export async function createVtexBuyerVault(
  credentials: CredentialService, quoteId: string, owner: string, data: z.infer<typeof vtexBuyerVaultInput>
) {
  const { review } = await ownedVtexReview(credentials, quoteId, owner, data);
  const expiresAt = Math.min(review.quote.expiresAt.getTime(), credentials.now().getTime() + 5 * 60_000);
  const payload = { purpose: 'vtex-checkout', expiresAt, revisionHash: hashToken(review.cartContext), data };
  return { vaultToken: credentials.sealBuyerVault(quoteId, owner, JSON.stringify(payload)) };
}

export async function readVtexBuyerVault(
  credentials: CredentialService, quoteId: string, owner: string, input: z.infer<typeof reviewInput> & { vaultToken: string }
) {
  let opened: z.infer<typeof stored>;
  try {
    opened = stored.parse(JSON.parse(credentials.openBuyerVault(quoteId, owner, input.vaultToken)));
  } catch {
    throw new AccessError(404, 'vault_unavailable');
  }
  if (opened.expiresAt <= credentials.now().getTime() || opened.data.reviewId !== input.reviewId ||
      opened.data.expectedTotalCents !== input.expectedTotalCents) {
    throw new AccessError(409, 'vault_expired_or_changed');
  }
  const { review, context } = await ownedVtexReview(credentials, quoteId, owner, input);
  if (opened.revisionHash !== hashToken(review.cartContext)) throw new AccessError(409, 'vault_expired_or_changed');
  const data = opened.data;
  const phone = data.phone.replace(/\D/g, '');
  return {
    cart: context.cart,
    clientProfileData: { firstName: data.firstName, lastName: data.lastName, email: data.email,
      phone: data.phone.startsWith('+55') ? '+' + phone : '+55' + phone, documentType: 'cpf' as const, document: data.cpf,
      isCorporate: false },
    address: { ...data.address, postalCode: context.postcode, country: 'BRA' as const, addressType: 'residential',
      receiverName: data.firstName + ' ' + data.lastName, isDisposable: true as const }
  };
}

export async function prepareVtexBuyerCheckout(
  credentials: CredentialService, quoteId: string, owner: string, input: z.infer<typeof reviewInput> & { vaultToken: string },
  transport: typeof fetch = fetch, requireManualPayment = false
) {
  const profile = await readVtexBuyerVault(credentials, quoteId, owner, input);
  if (!vtexCheckoutProfileEnabled(profile.cart.account)) throw new AccessError(409, 'native_order_unavailable');
  if (requireManualPayment && !vtexManualPaymentSystem(profile.cart.account)) {
    throw new AccessError(409, 'native_payment_unavailable');
  }
  if (!profile.cart.lines?.length) throw new AccessError(409, 'store_cart_changed');

  const { db } = credentials;
  const review = await db.storefrontDeliveryReview.findUniqueOrThrow({
    where: { id: input.reviewId }, select: { vtexCheckoutContext: true }
  });
  const tokenHash = hashToken(input.vaultToken);
  if (review.vtexCheckoutContext) {
    const state = z.object({ state: z.string(), tokenHash: z.string() })
      .parse(JSON.parse(credentials.openDeliveryReview(input.reviewId, review.vtexCheckoutContext)));
    if (state.state === 'ready' && state.tokenHash === tokenHash) return { status: 'checkout_prepared' };
    throw new AccessError(409, 'store_checkout_review_required');
  }
  const seal = (state: string, cart?: z.infer<typeof vtexPreparedCart>) =>
    credentials.sealDeliveryReview(input.reviewId, JSON.stringify({ state, tokenHash, cart }));
  const preparing = seal('preparing');
  const claim = await db.storefrontDeliveryReview.updateMany({
    where: { id: input.reviewId, vtexCheckoutContext: null,
      quote: { id: quoteId, buyerSessionHash: owner, expiresAt: { gt: credentials.now() } } },
    data: { vtexCheckoutContext: preparing }
  });
  if (!claim.count) throw new AccessError(409, 'store_checkout_review_required');
  const activeClaim = () => ({
    id: input.reviewId, vtexCheckoutContext: preparing,
    quote: { id: quoteId, buyerSessionHash: owner, expiresAt: { gt: credentials.now() } }
  });

  try {
    const cart = await attachVtexCheckoutProfile(profile.cart, profile, input.expectedTotalCents, transport);
    await ownedVtexReview(credentials, quoteId, owner, input);
    const prepared = await db.storefrontDeliveryReview.updateMany({
      where: activeClaim(), data: { vtexCheckoutContext: seal('ready', cart) }
    });
    if (!prepared.count) throw new AccessError(409, 'store_checkout_review_required');
    return { status: 'checkout_prepared' };
  } catch (error) {
    await db.storefrontDeliveryReview.updateMany({
      where: activeClaim(), data: { vtexCheckoutContext: seal('review_required') }
    });
    throw error;
  }
}

export async function submitVtexManualOrder(
  credentials: CredentialService, quoteId: string, owner: string, input: z.infer<typeof reviewInput> & { vaultToken: string },
  transport: typeof fetch = fetch
) {
  const { db } = credentials;
  const { review, context, connection } = await ownedVtexReview(credentials, quoteId, owner, input);
  const configured = vtexManualPaymentSystem(context.cart.account);
  if (!configured || !vtexCheckoutProfileEnabled(context.cart.account)) throw new AccessError(409, 'native_payment_unavailable');

  const ready = z.object({ state: z.literal('ready'), tokenHash: z.literal(hashToken(input.vaultToken)), cart: vtexPreparedCart });
  if (!review.vtexCheckoutContext) throw new AccessError(409, 'store_checkout_review_required');
  const prepared = ready.safeParse(JSON.parse(credentials.openDeliveryReview(review.id, review.vtexCheckoutContext)));
  if (!prepared.success) throw new AccessError(409, 'store_checkout_review_required');
  const existing = await db.storefrontOrder.findUnique({ where: { quoteId } });
  if (existing) {
    if (existing.reviewId !== review.id) throw new AccessError(409, 'store_checkout_review_required');
    return orderView(existing);
  }
  const identity = await readVtexBuyerVault(credentials, quoteId, owner, input);
  const keys = vtexKeys.parse(JSON.parse(credentials.openVtexKeys(review.quote.integrationId, connection.encryptedKeys)));
  const checkout = await createVtexManualCheckout(prepared.data.cart, identity, input.expectedTotalCents, configured, keys, transport);
  const { order, claimed } = await claimOrder(db, quoteId, review.id);
  if (!claimed) {
    if (order.reviewId !== review.id) throw new AccessError(409, 'store_checkout_review_required');
    return orderView(order);
  }
  let placementStarted = false;
  try {
    await checkout(() => { placementStarted = true; }, async vtexOrderGroup => {
      await db.storefrontOrder.update({ where: { id: order.id }, data: { vtexOrderGroup } });
    });
    await db.storefrontOrder.updateMany({
      where: { id: order.id, state: 'reconciliation_required', storeEventAt: null },
      data: { state: 'awaiting_store_payment', storeStatus: 'payment_pending' }
    });
    return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
  } catch (error) {
    if (!placementStarted) {
      await db.storefrontOrder.delete({ where: { id: order.id } });
      throw error;
    }
    // The store may have created the order or received payment before the connection failed.
    // Preserve the claim and any provider reference so the same review cannot place a second order.
    return orderView(await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } }));
  }
}
