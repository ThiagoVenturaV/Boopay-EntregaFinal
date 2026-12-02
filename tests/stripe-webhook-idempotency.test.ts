import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createStripePaymentIntent, signStripePayload } from '../src/payments/stripe';
import { createMigratedTestDb } from './helpers/test-database';

test('initialize Stripe envia Idempotency-Key e metadata quote_hash', async () => {
  const calls: Array<{ headers: HeadersInit | undefined; body: string }> = [];
  const created = await createStripePaymentIntent({
    secret: 'sk_test_local',
    amountMinor: 2500,
    currency: 'brl',
    sessionId: '11111111-1111-4111-8111-111111111111',
    quoteHash: 'abc123quotehash',
    fetchImpl: (async (_url, init) => {
      calls.push({ headers: init?.headers, body: String(init?.body || '') });
      return new Response(
        JSON.stringify({
          id: 'pi_idempotente',
          client_secret: 'pi_idempotente_secret',
          amount: 2500,
          currency: 'brl',
          status: 'requires_payment_method'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch
  });
  assert.equal(created.id, 'pi_idempotente');
  assert.equal(calls.length, 1);
  const headers = new Headers(calls[0].headers);
  assert.equal(headers.get('Idempotency-Key'), 'boopay:11111111-1111-4111-8111-111111111111:abc123quotehash');
  assert.match(calls[0].body, /metadata%5Bquote_hash%5D=abc123quotehash|metadata\[quote_hash\]=abc123quotehash/);
});

test('webhook: refund.created parcial e replay de pagamento após reembolso ficam idempotentes', async () => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_SECRET_KEY;
  const webhookSecret = 'whsec_refund_created';
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '5'.repeat(64), adminToken: 'e'.repeat(40) });

  try {
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'refund-created-add', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'acp', surface: 'boopay_sandbox' }
    });
    const session = opened.json();
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_refund_created',
        sessionId: session.id,
        tenantId: session.tenantId,
        email: 'ana@example.invalid',
        amountMinor: session.totalCents,
        currency: 'brl',
        quoteHash: session.quoteHash,
        status: 'requires_payment_method'
      }
    });
    await db.checkoutSession.update({
      where: { id: session.id },
      data: { paymentToken: 'stripe:pi_refund_created' }
    });
    const completed = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(completed.statusCode, 200);

    const send = (body: unknown) => {
      const raw = Buffer.from(JSON.stringify(body));
      const timestamp = String(Math.floor(Date.now() / 1000));
      return app.inject({
        method: 'POST',
        url: '/api/payments/stripe/webhook',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': `t=${timestamp},v1=${signStripePayload(timestamp, raw, webhookSecret)}`
        },
        payload: raw
      });
    };

    const paidEvent = {
      id: 'evt_paid_before_refund',
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_refund_created',
          amount: session.totalCents,
          currency: 'brl',
          status: 'succeeded',
          metadata: { session_id: session.id }
        }
      }
    };
    const paid = await send(paidEvent);
    assert.equal(paid.statusCode, 200);
    assert.equal(paid.json().duplicate, false);

    const partialRefund = {
      id: 'evt_refund_created_parcial',
      type: 'refund.created',
      data: {
        object: {
          id: 're_parcial',
          amount: 1,
          currency: 'brl',
          status: 'succeeded',
          payment_intent: 'pi_refund_created'
        }
      }
    };
    const partial = await send(partialRefund);
    assert.equal(partial.statusCode, 200);
    assert.equal(partial.json().status, 'refund_pending');
    const afterPartial = await app.inject({
      method: 'GET',
      url: `/api/orders/${completed.json().order.id}?conversationId=${encodeURIComponent(conversationId)}`
    });
    assert.equal(afterPartial.json().paymentStatus, 'REFUND_PENDING');

    const paidReplay = await send(paidEvent);
    assert.equal(paidReplay.statusCode, 200);
    assert.equal(paidReplay.json().duplicate, true);
    const afterReplay = await app.inject({
      method: 'GET',
      url: `/api/orders/${completed.json().order.id}?conversationId=${encodeURIComponent(conversationId)}`
    });
    assert.equal(afterReplay.json().paymentStatus, 'REFUND_PENDING');
    assert.equal(await db.stripeEvent.count({ where: { id: 'evt_paid_before_refund' } }), 1);
    assert.equal(await db.stripeEvent.count({ where: { id: 'evt_refund_created_parcial' } }), 1);
  } finally {
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousSecret;
    if (previousWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook;
    await app.close();
    await dispose();
  }
});
