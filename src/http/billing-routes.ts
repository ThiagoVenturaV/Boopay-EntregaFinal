import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BILLING_PLANS,
  createBillingCheckoutSession,
  type BillingPlanId
} from '../payments/billing-checkout';
import { StripeNotConfigured, StripeProviderError } from '../payments/stripe';

const bodySchema = z
  .object({
    plan: z.enum(['loja', 'escala']),
    period: z.enum(['mensal', 'anual']).optional(),
    successPath: z.string().max(200).optional(),
    cancelPath: z.string().max(200).optional(),
    email: z.string().email().optional()
  })
  .strict();

function webOrigin(request: {
  protocol: string;
  headers: { host?: string; origin?: string; referer?: string };
  hostname: string;
}): string {
  const fromEnv = process.env.BOOPAY_PUBLIC_WEB_URL?.trim().replace(/\/$/, '');
  if (fromEnv && /^https?:\/\//.test(fromEnv)) return fromEnv;
  const origin = request.headers.origin?.trim();
  if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/$/, '');
  const referer = request.headers.referer?.trim();
  if (referer) {
    try {
      const url = new URL(referer);
      return `${url.protocol}//${url.host}`;
    } catch {
      /* ignore */
    }
  }
  const host = request.headers.host || request.hostname || '127.0.0.1:3000';
  const proto = /^(localhost|127\.)/.test(host) ? 'http' : request.protocol;
  return `${proto}://${host}`;
}

function absoluteUrl(
  request: {
    protocol: string;
    headers: { host?: string; origin?: string; referer?: string };
    hostname: string;
  },
  path: string
): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${webOrigin(request)}${normalized}`;
}

export function billingRoutes(app: FastifyInstance) {
  app.get('/api/billing/plans', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      currency: 'brl',
      model: {
        implementation: true,
        recurring: ['mensal', 'anual'],
        takeRate: 'percent_of_tracked_gmv'
      },
      plans: (Object.keys(BILLING_PLANS) as BillingPlanId[]).map((id) => ({
        id,
        label: BILLING_PLANS[id].label,
        description: BILLING_PLANS[id].description,
        implementacaoMinor: BILLING_PLANS[id].implementacaoMinor,
        mensalMinor: BILLING_PLANS[id].mensalMinor,
        anualMinor: BILLING_PLANS[id].anualMinor,
        takeRatePercent: BILLING_PLANS[id].takeRatePercent
      }))
    };
  });

  app.post('/api/billing/checkout', async (request, reply) => {
    const input = bodySchema.parse(request.body ?? {});
    const successPath = input.successPath || '/app?billing=success';
    const cancelPath = input.cancelPath || '/app?billing=cancel';
    try {
      const session = await createBillingCheckoutSession({
        plan: input.plan,
        period: input.period,
        successUrl: absoluteUrl(request, successPath),
        cancelUrl: absoluteUrl(request, cancelPath),
        customerEmail: input.email
      });
      reply.header('Cache-Control', 'no-store');
      // URL do Checkout hospedado; nunca devolve sk_ / webhook secret / take-rate ledger.
      return {
        checkoutSessionId: session.id,
        url: session.url,
        plan: input.plan,
        period: input.period || 'mensal'
      };
    } catch (error) {
      if (error instanceof StripeNotConfigured) return reply.code(503).send({ error: 'stripe_not_configured' });
      if (error instanceof StripeProviderError) {
        const status = error.code === 'stripe_provider_rejected' ? 502 : 502;
        return reply.code(status).send({ error: error.code });
      }
      throw error;
    }
  });
}
