import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { ConversationalAgent } from '../src/chat/agent';
import { mapChatStreamError } from '../src/http/chat-routes';
import { signStripePayload } from '../src/payments/stripe';
import { createMigratedTestDb } from './helpers/test-database';
import { ensureDemoWriter, writerAuth } from './helpers/demo-operator';

test('falhas: confirmação, cotação, Stripe ausente, webhook repetido e valor divergente', async () => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_SECRET_KEY;
  const webhookSecret = 'whsec_teste_local';
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

  const { db, dispose } = await createMigratedTestDb();
  const adminToken = 'b'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '2'.repeat(64), adminToken });

  try {
    const writer = await ensureDemoWriter(app, db, adminToken);
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'falha-add', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'acp', surface: 'boopay_sandbox' }
    });
    const session = opened.json();

    const missingStripe = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/initialize',
      headers: writerAuth(writer.token),
      payload: { sessionId: session.id, email: 'ana@example.invalid' }
    });
    assert.equal(missingStripe.statusCode, 503);
    assert.equal(missingStripe.json().error, 'stripe_not_configured');

    process.env.STRIPE_SECRET_KEY = 'sk_live_local_guard';
    const liveKeyBlocked = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/initialize',
      headers: writerAuth(writer.token),
      payload: { sessionId: session.id, email: 'ana@example.invalid' }
    });
    assert.equal(liveKeyBlocked.statusCode, 503);
    assert.equal(liveKeyBlocked.json().error, 'stripe_test_mode_required');
    delete process.env.STRIPE_SECRET_KEY;

    const blocked = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(blocked.statusCode, 400);
    assert.equal(blocked.json().error, 'stripe_not_initialized');

    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_local_falha',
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
      data: { paymentToken: 'stripe:pi_local_falha' }
    });

    const completed = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(completed.statusCode, 200);
    assert.equal(completed.json().order.paymentStatus, 'PENDING_STRIPE');

    const event = {
      id: 'evt_local_falha',
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_local_falha',
          amount: session.totalCents,
          currency: 'brl',
          status: 'succeeded',
          metadata: { session_id: session.id }
        }
      }
    };
    const wrong = { ...event, data: { object: { ...event.data.object, amount: session.totalCents + 1 } } };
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

    const mismatch = await send(wrong);
    assert.equal(mismatch.statusCode, 409);
    assert.equal(mismatch.json().error, 'stripe_amount_mismatch');

    const paid = await send(event);
    assert.equal(paid.statusCode, 200);
    assert.equal(paid.json().duplicate, false);
    const order = await app.inject({ method: 'GET', url: `/api/orders/${completed.json().order.id}?conversationId=${encodeURIComponent(conversationId)}` });
    assert.equal(order.json().paymentStatus, 'PAID_STRIPE');

    const duplicate = await send(event);
    assert.equal(duplicate.statusCode, 200);
    assert.equal(duplicate.json().duplicate, true);
    const events = await db.stripeEvent.count({ where: { id: 'evt_local_falha' } });
    assert.equal(events, 1);

    delete process.env.STRIPE_WEBHOOK_SECRET;
    const unsigned = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/webhook',
      headers: { 'content-type': 'application/json' },
      payload: event
    });
    assert.equal(unsigned.statusCode, 401);
  } finally {
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousSecret;
    if (previousWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook;
    await app.close();
    await dispose();
  }
});

test('webhook Stripe anterior ao pedido não grava o evento e a repetição paga o pedido', async () => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_SECRET_KEY;
  const webhookSecret = 'whsec_teste_local';
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '3'.repeat(64), adminToken: 'c'.repeat(40) });

  try {
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'cedo-add', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'acp', surface: 'boopay_sandbox' }
    });
    const session = opened.json();
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_local_cedo',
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
      data: { paymentToken: 'stripe:pi_local_cedo' }
    });
    const event = {
      id: 'evt_local_cedo',
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_local_cedo',
          amount: session.totalCents,
          currency: 'brl',
          status: 'succeeded',
          metadata: { session_id: session.id }
        }
      }
    };
    const raw = Buffer.from(JSON.stringify(event));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const early = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${signStripePayload(timestamp, raw, webhookSecret)}`
      },
      payload: raw
    });
    assert.equal(early.statusCode, 409);
    assert.equal(early.json().error, 'stripe_order_not_ready');
    assert.equal(await db.stripeEvent.count({ where: { id: 'evt_local_cedo' } }), 0);

    const completed = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(completed.json().order.paymentStatus, 'PENDING_STRIPE');

    const larger = session.totalCents + 1;
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_local_maior',
        sessionId: session.id,
        tenantId: session.tenantId,
        email: 'ana@example.invalid',
        amountMinor: larger,
        currency: 'brl',
        quoteHash: session.quoteHash,
        status: 'requires_payment_method'
      }
    });
    const largerEvent = {
      id: 'evt_local_maior',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_local_maior', amount: larger, currency: 'brl', status: 'succeeded' } }
    };
    const largerRaw = Buffer.from(JSON.stringify(largerEvent));
    const rejected = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${signStripePayload(timestamp, largerRaw, webhookSecret)}`
      },
      payload: largerRaw
    });
    assert.equal(rejected.statusCode, 409);
    assert.equal(rejected.json().error, 'stripe_order_not_ready');
    const stillPending = await app.inject({ method: 'GET', url: `/api/orders/${completed.json().order.id}?conversationId=${encodeURIComponent(conversationId)}` });
    assert.equal(stillPending.json().paymentStatus, 'PENDING_STRIPE');
    assert.equal(await db.stripeEvent.count({ where: { id: 'evt_local_maior' } }), 0);

    const paid = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${signStripePayload(timestamp, raw, webhookSecret)}`
      },
      payload: raw
    });
    assert.equal(paid.statusCode, 200);
    assert.equal(paid.json().status, 'succeeded');
    const order = await app.inject({ method: 'GET', url: `/api/orders/${completed.json().order.id}?conversationId=${encodeURIComponent(conversationId)}` });
    assert.equal(order.json().paymentStatus, 'PAID_STRIPE');
    assert.equal(await db.stripeEvent.count({ where: { id: 'evt_local_cedo' } }), 1);
  } finally {
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousSecret;
    if (previousWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook;
    await app.close();
    await dispose();
  }
});

test('mapChatStreamError mantém códigos de checkout e não vaza stack nem credenciais', () => {
  const internal = new Error(
    'Bearer gsk_leaked_key\n    at ConversationalAgent.runTurn (/home/runner/Boopay/src/chat/agent.ts:132:11)'
  );
  const generic = mapChatStreamError(internal);
  assert.equal(generic.code, 'stream_failed');
  assert.ok(!JSON.stringify(generic).includes('gsk_'));
  assert.ok(!JSON.stringify(generic).includes('Bearer'));
  assert.ok(!JSON.stringify(generic).includes('agent.ts'));

  const checkout = mapChatStreamError(new Error('empty_cart'));
  assert.equal(checkout.code, 'empty_cart');
  assert.match(checkout.message, /sacola está vazia/i);
});

test('chat stream: payload inválido retorna 400 e falha interna no SSE não vaza detalhes', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '4'.repeat(64), adminToken: 'd'.repeat(40) });
  const originalRunTurn = ConversationalAgent.prototype.runTurn;

  try {
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/chat/stream',
      payload: { message: '' }
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().error, 'invalid_payload');
    assert.ok(!invalid.body.includes('event: error'));

    ConversationalAgent.prototype.runTurn = async function () {
      throw new Error('postgresql://boopay:super-secret@127.0.0.1:5432/boopay');
    };
    const session = await app.inject({ method: 'GET', url: '/api/session' });
    const conversationId = session.json().conversationId as string;
    const failed = await app.inject({
      method: 'POST',
      url: '/api/chat/stream',
      payload: { conversationId, requestId: 'req-stream-fail', message: 'teste de erro' }
    });
    assert.equal(failed.statusCode, 200);
    assert.ok(failed.body.includes('event: error'));
    assert.ok(failed.body.includes('"code":"stream_failed"'));
    assert.ok(!failed.body.includes('postgresql://'));
    assert.ok(!failed.body.includes('super-secret'));
  } finally {
    ConversationalAgent.prototype.runTurn = originalRunTurn;
    await app.close();
    await dispose();
  }
});

test('conclusão recusa sacola vazia, checkout sem pagamento e sessão inexistente sem vazar o erro interno', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '3'.repeat(64), adminToken: 'c'.repeat(40) });

  try {
    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo' }
    });
    const conversationId = conversation.json().conversationId as string;
    const empty = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'acp', surface: 'boopay_sandbox' }
    });
    const emptySession = empty.json();
    const emptyCart = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${emptySession.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: emptySession.quoteHash }
    });
    assert.equal(emptyCart.statusCode, 400);
    assert.equal(emptyCart.json().error, 'empty_cart');

    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'falha-info', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId }
    });
    const session = opened.json();
    assert.ok(session.totalCents > 0);
    await db.checkoutSession.update({ where: { id: session.id }, data: { paymentMethod: null } });
    const refreshed = await app.inject({ method: 'GET', url: `/api/checkout/sessions/${session.id}` });
    assert.notEqual(refreshed.json().quoteHash, session.quoteHash);
    const incomplete = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: refreshed.json().quoteHash }
    });
    assert.equal(incomplete.statusCode, 400);
    assert.equal(incomplete.json().error, 'checkout_requires_information');

    const missing = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions/sessao-inexistente/complete',
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(missing.statusCode, 500);
    assert.equal(missing.json().error, 'internal_error');
  } finally {
    await app.close();
    await dispose();
  }
});
