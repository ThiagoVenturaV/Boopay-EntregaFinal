import { createHmac, timingSafeEqual } from 'node:crypto';

export const STRIPE_API = 'https://api.stripe.com';

export class StripeNotConfigured extends Error {
  readonly code = 'stripe_not_configured';
  constructor() {
    super('stripe_not_configured');
  }
}

export function stripeSecretFromEnv(): string | null {
  const value = process.env.STRIPE_SECRET_KEY?.trim();
  return value ? value : null;
}

export function stripeTestSecretFromEnv(): string | null {
  const value = stripeSecretFromEnv();
  return value?.startsWith('sk_test_') ? value : null;
}

export function demoStripeCustomer(): string | undefined {
  const customer = process.env.BOOPAY_DEMO_STRIPE_CUSTOMER?.trim();
  return stripeTestSecretFromEnv() && customer && /^cus_[A-Za-z0-9]+$/.test(customer) ? customer : undefined;
}

export async function listDemoStripeCards(customer: string) {
  const secret = stripeTestSecretFromEnv();
  if (!secret) throw new StripeNotConfigured();
  const params = new URLSearchParams({ type: 'card', limit: '10' });
  const paymentMethods = await stripeApiRequest<{ data?: Array<{
    customer?: string; livemode?: boolean; allow_redisplay?: string; card?: { brand?: string; last4?: string }
  }> }>({ secret, path: `/v1/customers/${encodeURIComponent(customer)}/payment_methods?${params}` });
  return (paymentMethods.data ?? []).flatMap(method => {
    const card = method.card;
    return method.customer === customer && method.livemode === false &&
      (method.allow_redisplay === 'always' || method.allow_redisplay === 'unspecified') &&
      card?.brand && card.last4 && /^\d{4}$/.test(card.last4) ? [{ brand: card.brand, last4: card.last4 }] : [];
  });
}

export async function createDemoStripeCardSetup(customer: string, returnUrl: string) {
  const secret = stripeTestSecretFromEnv();
  if (!secret) throw new StripeNotConfigured();
  const body = new URLSearchParams({
    mode: 'setup', customer, currency: 'brl', 'payment_method_types[0]': 'card',
    success_url: returnUrl, cancel_url: returnUrl
  });
  const result = await stripeApiRequest<{ url?: string; livemode?: boolean }>({
    secret, path: '/v1/checkout/sessions', method: 'POST', body
  });
  const url = result.url && URL.parse(result.url);
  if (result.livemode !== false || !url || url.origin !== 'https://checkout.stripe.com' || url.username || url.password) {
    throw new StripeProviderError('stripe_provider_invalid_response', 200);
  }
  return url.href;
}

export function stripeWebhookSecretFromEnv(): string | null {
  const value = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  return value ? value : null;
}

export function signStripePayload(timestamp: string, raw: Buffer, secret: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${raw.toString('utf8')}`).digest('hex');
}

export function verifyStripeSignature(raw: Buffer, header: string | undefined, secret: string, nowMs = Date.now()): boolean {
  if (!header || !secret) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const piece of header.split(',')) {
    const index = piece.indexOf('=');
    const key = piece.slice(0, index).trim();
    const value = piece.slice(index + 1).trim();
    if (key === 't' && !timestamp) timestamp = value;
    if (key === 'v1' && value) signatures.push(value);
  }
  if (!timestamp || signatures.length === 0 || !/^\d+$/.test(timestamp)) return false;
  const age = Math.abs(nowMs - Number(timestamp) * 1000);
  if (age > 5 * 60 * 1000) return false;
  const expected = Buffer.from(signStripePayload(timestamp, raw, secret));
  return signatures.some(signature => {
    const received = Buffer.from(signature);
    return expected.length === received.length && timingSafeEqual(expected, received);
  });
}

export interface StripePaymentIntent {
  id: string;
  clientSecret: string;
  amount: number;
  currency: string;
  status: string;
}

export class StripeProviderError extends Error {
  constructor(
    readonly code: 'stripe_provider_rejected' | 'stripe_provider_uncertain' | 'stripe_provider_invalid_response',
    readonly statusCode: number
  ) {
    super(code);
  }
}

export interface StripePaymentState {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface StripeRefund {
  id: string;
  amount: number;
  currency: string;
  status: string;
  paymentIntentId: string;
  reference: string | null;
}

function validRefundStatus(status: string): boolean {
  return ['pending', 'requires_action', 'succeeded', 'failed', 'canceled'].includes(status);
}

async function stripeApiRequest<T>(input: {
  secret: string;
  path: string;
  method?: 'GET' | 'POST';
  body?: URLSearchParams;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<T> {
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${STRIPE_API}${input.path}`, {
      method: input.method || 'GET',
      headers: {
        Authorization: `Bearer ${input.secret}`,
        ...(input.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {})
      },
      ...(input.body ? { body: input.body } : {}),
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw new StripeProviderError('stripe_provider_uncertain', 0);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new StripeProviderError('stripe_provider_invalid_response', response.status);
  }
  if (!response.ok) {
    throw new StripeProviderError(
      response.status >= 500 || response.status === 408 || response.status === 429
        ? 'stripe_provider_uncertain'
        : 'stripe_provider_rejected',
      response.status
    );
  }
  return payload as T;
}

function assertPaymentIntentId(paymentIntentId: string): void {
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentId)) throw new Error('stripe_payment_intent_invalid');
}

export async function retrieveStripePaymentIntent(input: {
  secret: string;
  paymentIntentId: string;
  fetchImpl?: typeof fetch;
}): Promise<StripePaymentState> {
  assertPaymentIntentId(input.paymentIntentId);
  const result = await stripeApiRequest<Partial<StripePaymentState>>({
    secret: input.secret,
    path: `/v1/payment_intents/${encodeURIComponent(input.paymentIntentId)}`,
    fetchImpl: input.fetchImpl
  });
  if (result.id !== input.paymentIntentId || typeof result.amount !== 'number' || !Number.isSafeInteger(result.amount)
    || !result.currency || !result.status) {
    throw new StripeProviderError('stripe_provider_invalid_response', 200);
  }
  return {
    id: result.id,
    amount: result.amount,
    currency: result.currency,
    status: result.status
  };
}

export async function cancelStripePaymentIntent(input: {
  secret: string;
  paymentIntentId: string;
  reference: string;
  fetchImpl?: typeof fetch;
}): Promise<StripePaymentState> {
  assertPaymentIntentId(input.paymentIntentId);
  const result = await stripeApiRequest<Partial<StripePaymentState>>({
    secret: input.secret,
    path: `/v1/payment_intents/${encodeURIComponent(input.paymentIntentId)}/cancel`,
    method: 'POST',
    idempotencyKey: `boopay_cancel_${input.reference}`,
    fetchImpl: input.fetchImpl
  });
  if (result.id !== input.paymentIntentId || typeof result.amount !== 'number' || !Number.isSafeInteger(result.amount)
    || !result.currency || !result.status) {
    throw new StripeProviderError('stripe_provider_invalid_response', 200);
  }
  return {
    id: result.id,
    amount: result.amount,
    currency: result.currency,
    status: result.status
  };
}

export async function createStripeRefund(input: {
  secret: string;
  paymentIntentId: string;
  amountMinor: number;
  reference: string;
  fetchImpl?: typeof fetch;
}): Promise<StripeRefund> {
  assertPaymentIntentId(input.paymentIntentId);
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) throw new Error('stripe_refund_amount_invalid');
  const body = new URLSearchParams({
    payment_intent: input.paymentIntentId,
    amount: String(input.amountMinor),
    'metadata[boopay_reference]': input.reference
  });
  const result = await stripeApiRequest<{
    id?: string;
    amount?: number;
    currency?: string;
    status?: string;
    payment_intent?: string | { id?: string };
    metadata?: { boopay_reference?: string };
  }>({
    secret: input.secret,
    path: '/v1/refunds',
    method: 'POST',
    body,
    idempotencyKey: `boopay_refund_${input.reference}`,
    fetchImpl: input.fetchImpl
  });
  const paymentIntentId = typeof result.payment_intent === 'string'
    ? result.payment_intent
    : result.payment_intent?.id;
  if (!result.id || typeof result.amount !== 'number' || !Number.isSafeInteger(result.amount) || !result.currency
    || !result.status || !validRefundStatus(result.status)
    || paymentIntentId !== input.paymentIntentId) {
    throw new StripeProviderError('stripe_provider_invalid_response', 200);
  }
  return {
    id: result.id,
    amount: result.amount,
    currency: result.currency,
    status: result.status,
    paymentIntentId,
    reference: result.metadata?.boopay_reference || null
  };
}

export async function listStripeRefunds(input: {
  secret: string;
  paymentIntentId: string;
  fetchImpl?: typeof fetch;
}): Promise<StripeRefund[]> {
  assertPaymentIntentId(input.paymentIntentId);
  const refunds: StripeRefund[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const query = new URLSearchParams({ payment_intent: input.paymentIntentId, limit: '100' });
    if (startingAfter) query.set('starting_after', startingAfter);
    const result = await stripeApiRequest<{
      data?: Array<{
        id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        payment_intent?: string | { id?: string };
        metadata?: { boopay_reference?: string };
      }>;
      has_more?: boolean;
    }>({
      secret: input.secret,
      path: `/v1/refunds?${query}`,
      fetchImpl: input.fetchImpl
    });
    if (!Array.isArray(result.data)) throw new StripeProviderError('stripe_provider_invalid_response', 200);
    for (const refund of result.data) {
      const paymentIntentId = typeof refund.payment_intent === 'string'
        ? refund.payment_intent
        : refund.payment_intent?.id;
      if (!refund.id || typeof refund.amount !== 'number' || !Number.isSafeInteger(refund.amount) || !refund.currency
        || !refund.status || !validRefundStatus(refund.status)
        || paymentIntentId !== input.paymentIntentId) {
        throw new StripeProviderError('stripe_provider_invalid_response', 200);
      }
      refunds.push({
        id: refund.id,
        amount: refund.amount,
        currency: refund.currency,
        status: refund.status,
        paymentIntentId,
        reference: refund.metadata?.boopay_reference || null
      });
    }
    if (!result.has_more) return refunds;
    const lastId = result.data.at(-1)?.id;
    if (!lastId) throw new StripeProviderError('stripe_provider_invalid_response', 200);
    startingAfter = lastId;
  }
  throw new StripeProviderError('stripe_provider_uncertain', 0);
}

export async function createStripePaymentIntent(input: {
  secret: string | null;
  amountMinor: number;
  currency: string;
  sessionId: string;
  quoteHash: string;
  fetchImpl?: typeof fetch;
}): Promise<StripePaymentIntent> {
  if (!input.secret) throw new StripeNotConfigured();
  const body = new URLSearchParams({
    amount: String(input.amountMinor),
    currency: input.currency,
    'automatic_payment_methods[enabled]': 'true',
    'metadata[session_id]': input.sessionId,
    'metadata[quote_hash]': input.quoteHash
  });
  const response = await (input.fetchImpl ?? fetch)(`${STRIPE_API}/v1/payment_intents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.secret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': `boopay:${input.sessionId}:${input.quoteHash}`
    },
    body
  });
  const payload = (await response.json()) as {
    id?: string;
    client_secret?: string;
    amount?: number;
    currency?: string;
    status?: string;
  };
  if (!response.ok || !payload.id || !payload.client_secret) throw new Error('stripe_initialize_failed');
  return {
    id: payload.id,
    clientSecret: payload.client_secret,
    amount: Number(payload.amount),
    currency: String(payload.currency || input.currency),
    status: String(payload.status || '')
  };
}

export interface StripeEvent {
  id: string;
  type: string;
  paymentIntentId: string;
  amount: number;
  amountRefunded: number | null;
  currency: string;
  status: string;
  sessionId: string | null;
}

export function parseStripeEvent(raw: Buffer): StripeEvent {
  const payload = JSON.parse(raw.toString('utf8')) as {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        amount?: number;
        amount_refunded?: number;
        currency?: string;
        status?: string;
        payment_intent?: string | { id?: string };
        metadata?: { session_id?: string };
      };
    };
  };
  const object = payload.data?.object;
  const linked = object?.payment_intent;
  const paymentIntentId = typeof linked === 'string'
    ? linked
    : linked?.id || (object?.id?.startsWith('pi_') ? object.id : '');
  if (!payload.id || !payload.type || !paymentIntentId.startsWith('pi_')) throw new Error('stripe_event_invalid');
  return {
    id: payload.id,
    type: payload.type,
    paymentIntentId,
    amount: Number(object?.amount),
    amountRefunded: typeof object?.amount_refunded === 'number' ? object.amount_refunded : null,
    currency: String(object?.currency || ''),
    status: String(object?.status || ''),
    sessionId: object?.metadata?.session_id || null
  };
}
