import { expect, test } from '@playwright/test';
import { confirmCheckoutPayment } from '../app/demo/checkout-confirm';
import type { CheckoutSessionView } from '../app/demo/page';

const session = { id: 'sessao-qa', quoteHash: 'cotacao-original', totalCents: 10000 } as CheckoutSessionView;

function runCheckout(replies: Response[], paymentMethod = 'stripe') {
  const calls: { path: string; method: string; headers: Headers; body: unknown }[] = [];
  const fakeFetch: typeof fetch = async (path, init) => {
    calls.push({
      path: String(path), method: init?.method ?? 'GET', headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null
    });
    const reply = replies.shift();
    if (!reply) throw new Error('Requisição inesperada durante a confirmação');
    return reply;
  };
  const result = confirmCheckoutPayment({
    session, paymentMethod, customerEmail: 'qa@example.invalid',
    authorizationToken: 'token-sintetico', fetch: fakeFetch
  });
  return { calls, result };
}

test('checkout bloqueia conclusão quando a inicialização Stripe falha', async () => {
  const { result, calls } = runCheckout([
    Response.json(session),
    Response.json({ error: 'stripe_not_configured' }, { status: 503 })
  ]);
  await expect(result).resolves.toMatchObject({ ok: false, error: expect.stringContaining('Pagamento com cartão indisponível') });
  expect(calls.map(call => call.path)).toEqual([
    '/api/checkout/sessions/sessao-qa/payment',
    '/api/payments/stripe/initialize'
  ]);
});

test('checkout confirma a cotação mais recente e mantém a autorização', async () => {
  const updated = { ...session, quoteHash: 'cotacao-atualizada' };
  const { result, calls } = runCheckout([
    Response.json(session), Response.json({}), Response.json(updated), Response.json({ order: { id: 'pedido-qa' } })
  ]);
  await expect(result).resolves.toMatchObject({ ok: true, order: { id: 'pedido-qa' } });
  expect(calls.map(call => call.method)).toEqual(['PUT', 'POST', 'GET', 'POST']);
  expect(calls.every(call => call.headers.get('authorization') === 'Bearer token-sintetico')).toBe(true);
  expect(calls[3]).toMatchObject({
    path: '/api/checkout/sessions/sessao-qa/complete',
    body: { explicitConfirmation: true, quoteHash: 'cotacao-atualizada' }
  });
});

test('pagamento sandbox usa cotação devolvida pelo servidor e apresenta erro de conclusão', async () => {
  const { calls, result } = runCheckout([
    Response.json({ ...session, quoteHash: 'cotacao-sandbox' }),
    Response.json({ error: 'quote_mismatch' }, { status: 409 })
  ], 'pix_sandbox');
  await expect(result).resolves.toMatchObject({ ok: false, error: 'quote_mismatch' });
  expect(calls.map(call => call.path)).toEqual([
    '/api/checkout/sessions/sessao-qa/payment', '/api/checkout/sessions/sessao-qa/complete'
  ]);
  expect(calls[1].body).toMatchObject({ explicitConfirmation: true, quoteHash: 'cotacao-sandbox' });
});
