import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';
import { ensureDemoWriter, writerAuth } from './helpers/demo-operator';

test('jornada sandbox: catálogo, revisão, confirmação humana, pedido Stripe pendente e painel da própria loja', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const adminToken = 'a'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken });
  const stripeKey = process.env.STRIPE_SECRET_KEY?.trim() || '';
  const liveCharge = stripeKey.startsWith('sk_test_');

  try {
    const writer = await ensureDemoWriter(app, db, adminToken);
    const catalog = await app.inject({ method: 'GET', url: '/api/catalog/products?q=pulse&limit=4' });
    assert.equal(catalog.statusCode, 200);
    const product = catalog.json().items[0];
    assert.equal(typeof product.id, 'string');
    assert.ok(product.id.length > 0);

    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo', cep: '01310-100' }
    });
    assert.equal(conversation.statusCode, 200);
    const conversationId = conversation.json().conversationId as string;

    const cart = await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'jornada-add-1', action: 'add', productRef: product.id, qty: 1 }
    });
    assert.equal(cart.statusCode, 200);
    assert.equal(cart.json().itemCount, 1);

    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'ucp', surface: 'boopay_sandbox' }
    });
    assert.equal(opened.statusCode, 200);
    const session = opened.json();
    assert.equal(session.paymentMethod, 'stripe');
    assert.ok(session.totalCents > 0);
    assert.equal(session.quoteHash.length > 16, true);

    const denied = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: false, quoteHash: session.quoteHash }
    });
    assert.equal(denied.statusCode, 400);
    assert.equal(denied.json().error, 'explicit_human_confirmation_required');

    const mismatch = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: '0'.repeat(64) }
    });
    assert.equal(mismatch.statusCode, 400);
    assert.equal(mismatch.json().error, 'quote_version_mismatch');

    const missingHash = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true }
    });
    assert.equal(missingHash.statusCode, 400);
    assert.equal(missingHash.json().error, 'quote_hash_required');

    if (!liveCharge) {
      const initialize = await app.inject({
        method: 'POST',
        url: '/api/payments/stripe/initialize',
        headers: writerAuth(writer.token),
        payload: { sessionId: session.id, email: 'ana@example.invalid' }
      });
      assert.equal(initialize.statusCode, 503);
      assert.equal(initialize.json().error, stripeKey && !stripeKey.startsWith('sk_test_')
        ? 'stripe_test_mode_required'
        : 'stripe_not_configured');
      const blocked = await app.inject({
        method: 'POST',
        url: `/api/checkout/sessions/${session.id}/complete`,
        payload: { explicitConfirmation: true, quoteHash: session.quoteHash, termsVersion: 'v1.0-sandbox-2026' }
      });
      assert.equal(blocked.statusCode, 400);
      assert.equal(blocked.json().error, 'stripe_not_initialized');
    }
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_jornada_local',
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
      data: { paymentToken: 'stripe:pi_jornada_local' }
    });

    const completed = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash, termsVersion: 'v1.0-sandbox-2026' }
    });
    assert.equal(completed.statusCode, 200);
    const order = completed.json().order;
    assert.equal(order.paymentMethod, 'stripe');
    assert.equal(order.paymentStatus, 'PENDING_STRIPE');
    assert.equal(order.totalCents, session.totalCents);
    assert.equal(order.quoteHash, session.quoteHash);

    const repeated = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: session.quoteHash }
    });
    assert.equal(repeated.json().order.id, order.id);

    await db.chatOrder.create({
      data: {
        id: 'BOO-OUTRA-LOJA',
        conversationId,
        checkoutSessionId: 'sessao-outra-loja',
        tenantId: 'loja-b',
        source: 'demo',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'CONFIRMADO',
        simulated: true,
        deliveryType: 'express',
        addressJson: '{}',
        paymentMethod: 'stripe',
        paymentStatus: 'PAID_STRIPE',
        subtotalCents: 9_999_99,
        discountCents: 0,
        shippingCents: 0,
        totalCents: 9_999_99,
        itemsJson: '[]',
        quoteHash: session.quoteHash,
        confirmedAt: new Date()
      }
    });

    const hidden = await app.inject({ method: 'GET', url: '/api/dashboard/sandbox' });
    assert.equal(hidden.statusCode, 401);
    const dashboard = await app.inject({
      method: 'GET',
      url: '/api/dashboard/sandbox',
      headers: { authorization: `Bearer ${'a'.repeat(40)}` }
    });
    assert.equal(dashboard.statusCode, 200);
    const revenue = dashboard.json().revenue;
    assert.equal(revenue.pendingCents, session.totalCents);
    assert.equal(revenue.paidCents, 0);
    assert.notEqual(revenue.paidCents, 9_999_99);

    const foreign = await app.inject({
      method: 'GET',
      url: `/api/orders/${order.id}?conversationId=${encodeURIComponent('outra-conversa-demo')}`
    });
    assert.equal(foreign.statusCode, 404);
    const fetched = await app.inject({
      method: 'GET',
      url: `/api/orders/${order.id}?conversationId=${encodeURIComponent(conversationId)}`
    });
    assert.equal(fetched.json().id, order.id);
    assert.equal(fetched.json().paymentStatus, 'PENDING_STRIPE');

    for (const protocol of ['acp', 'ucp']) {
      assert.equal((await app.inject('/.well-known/' + protocol)).statusCode, 404);
      assert.equal((await app.inject('/api/demo/protocols/' + protocol)).statusCode, 401);
    }
    const headers = writerAuth(writer.token);
    const ucp = await app.inject({ method: 'GET', url: '/api/demo/protocols/ucp', headers });
    assert.equal(ucp.statusCode, 200, ucp.body);
    assert.equal(ucp.json().requires_explicit_buyer_confirmation, true);
    const acp = await app.inject({ method: 'GET', url: '/api/demo/protocols/acp', headers });
    assert.equal(acp.json().sandbox, true);
  } finally {
    await app.close();
    await dispose();
  }
});
