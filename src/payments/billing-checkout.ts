import { STRIPE_API, StripeNotConfigured, StripeProviderError, stripeSecretFromEnv } from './stripe';

export type BillingPlanId = 'loja' | 'escala';
export type BillingPeriod = 'mensal' | 'anual';

/** Valores ilustrativos alinhados à UI — take rate é cobrado à parte sobre vendas traqueadas. */
export const BILLING_PLANS: Record<
  BillingPlanId,
  {
    label: string;
    description: string;
    implementacaoMinor: number;
    mensalMinor: number;
    anualMinor: number;
    takeRatePercent: number;
  }
> = {
  loja: {
    label: 'Boopay · Uma loja',
    description: 'Implementação + recorrência. Take rate sobre vendas traqueadas cobrado à parte.',
    implementacaoMinor: 490_000,
    mensalMinor: 19_700,
    anualMinor: 197_000,
    takeRatePercent: 1.9
  },
  escala: {
    label: 'Boopay · Várias lojas',
    description: 'Multi-loja. Take rate sobre vendas traqueadas cobrado à parte.',
    implementacaoMinor: 990_000,
    mensalMinor: 49_700,
    anualMinor: 497_000,
    takeRatePercent: 1.4
  }
};

export function billingPlanFromEnvPrice(plan: BillingPlanId): string | null {
  const key = plan === 'loja' ? 'STRIPE_PRICE_LOJA' : 'STRIPE_PRICE_ESCALA';
  const value = process.env[key]?.trim();
  return value && /^price_[A-Za-z0-9]+$/.test(value) ? value : null;
}

export async function createBillingCheckoutSession(input: {
  plan: BillingPlanId;
  period?: BillingPeriod;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; url: string }> {
  const secret = stripeSecretFromEnv();
  if (!secret) throw new StripeNotConfigured();
  if (!secret.startsWith('sk_test_')) {
    throw new StripeProviderError('stripe_provider_rejected', 503);
  }

  const plan = BILLING_PLANS[input.plan];
  const period: BillingPeriod = input.period === 'anual' ? 'anual' : 'mensal';
  const recorrente = period === 'anual' ? plan.anualMinor : plan.mensalMinor;
  // Checkout cobre implementação + 1º ciclo; take rate fica fora (cobrança sobre GMV traqueado).
  const amountMinor = plan.implementacaoMinor + recorrente;
  const priceId = billingPlanFromEnvPrice(input.plan);
  const body = new URLSearchParams({
    mode: 'payment',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    'metadata[boopay_billing_plan]': input.plan,
    'metadata[boopay_billing_period]': period,
    'metadata[boopay_take_rate_percent]': String(plan.takeRatePercent),
    'metadata[boopay_surface]': 'paywall'
  });
  if (input.customerEmail) body.set('customer_email', input.customerEmail);

  if (priceId) {
    body.set('line_items[0][price]', priceId);
    body.set('line_items[0][quantity]', '1');
  } else {
    body.set('line_items[0][quantity]', '1');
    body.set('line_items[0][price_data][currency]', 'brl');
    body.set('line_items[0][price_data][unit_amount]', String(amountMinor));
    body.set('line_items[0][price_data][product_data][name]', `${plan.label} (${period})`);
    body.set(
      'line_items[0][price_data][product_data][description]',
      `${plan.description} Take rate ${plan.takeRatePercent}% fora deste Checkout.`
    );
  }

  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${STRIPE_API}/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body,
      signal: AbortSignal.timeout(12_000)
    });
  } catch {
    throw new StripeProviderError('stripe_provider_uncertain', 0);
  }

  let payload: { id?: string; url?: string | null };
  try {
    payload = (await response.json()) as { id?: string; url?: string | null };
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
  if (!payload.id || !payload.url || !/^https:\/\//.test(payload.url)) {
    throw new StripeProviderError('stripe_provider_invalid_response', 200);
  }
  return { id: payload.id, url: payload.url };
}
