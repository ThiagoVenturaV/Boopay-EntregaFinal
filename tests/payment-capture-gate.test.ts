import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';
import { ensureDemoWriter, writerAuth } from './helpers/demo-operator';

test('pedido Stripe pendente não avança a fulfillment', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const adminToken = 'b'.repeat(40);
  const { app } = buildApp({ db, credentialKey: 'a'.repeat(64), adminToken });
  try {
    const writer = await ensureDemoWriter(app, db, adminToken);
    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo' }
    });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: {
        conversationId,
        requestId: 'pay-gate-add',
        action: 'add',
        productRef: 'boo-prod-01',
        qty: 1
      }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'ucp', surface: 'boopay_sandbox' }
    });
    const session = opened.json();
    await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/delivery`,
      payload: { deliveryType: 'express', cep: '01310-100' }
    });
    await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/payment`,
      payload: { paymentMethod: 'stripe', paymentToken: 'stripe:pi_pay_gate_pending' }
    });
    const refreshed = await app.inject({ method: 'GET', url: `/api/checkout/sessions/${session.id}` });
    const quoteHash = refreshed.json().quoteHash as string;
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_pay_gate_pending',
        sessionId: session.id,
        tenantId: 'demo-tenant',
        email: 'buyer@example.invalid',
        amountMinor: refreshed.json().totalCents,
        currency: 'brl',
        quoteHash,
        status: 'requires_payment_method'
      }
    });
    const complete = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: {
        explicitConfirmation: true,
        quoteHash,
        termsVersion: 'v1.0-sandbox-2026'
      }
    });
    assert.equal(complete.statusCode, 200);
    assert.equal(complete.json().order.paymentStatus, 'PENDING_STRIPE');
    const orderId = complete.json().order.id as string;

    const blocked = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/advance`,
      headers: writerAuth(writer.token),
      payload: { conversationId }
    });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error, 'payment_not_captured');
    const still = await db.chatOrder.findUniqueOrThrow({ where: { id: orderId } });
    assert.equal(still.status, 'CONFIRMADO');

    await db.chatOrder.update({
      where: { id: orderId },
      data: { paymentStatus: 'PAID_STRIPE' }
    });
    const advanced = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/advance`,
      headers: writerAuth(writer.token),
      payload: { conversationId }
    });
    assert.equal(advanced.statusCode, 200);
    assert.equal(advanced.json().status, 'EM_SEPARACAO');
  } finally {
    await app.close();
    await dispose();
  }
});

test('WooCommerce createOrder nunca envia set_paid true no checkout conversacional', async () => {
  const previous = {
    url: process.env.WOO_STORE_URL,
    key: process.env.WOO_CONSUMER_KEY,
    secret: process.env.WOO_CONSUMER_SECRET
  };
  process.env.WOO_STORE_URL = 'https://loja.example.invalid';
  process.env.WOO_CONSUMER_KEY = 'ck_test';
  process.env.WOO_CONSUMER_SECRET = 'cs_test';

  const bodies: unknown[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    return new Response(JSON.stringify({ id: 991 }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' }
    });
  }) as typeof fetch;

  try {
    const { createCommerceAdapter } = await import('../src/commerce/adapter');
    const { db, dispose } = await createMigratedTestDb();
    try {
      const adapter = createCommerceAdapter(db, 'woocommerce', 'demo-tenant');
      const result = await adapter.createOrder({
        orderId: 'BOO-WOO-SET-PAID',
        quote: {
          source: 'woocommerce',
          lines: [
            {
              productRef: 'woo-12',
              name: 'Item',
              brand: 'Demo',
              category: 'demo',
              priceCents: 1000,
              qty: 1,
              stock: 10,
              imageUrl: '',
              geoScore: 1
            }
          ],
          subtotalCents: 1000,
          discountCents: 0,
          shippingCents: 0,
          taxCents: 0,
          totalCents: 1000,
          quoteHash: 'hash-woo'
        },
        delivery: {
          type: 'express',
          cep: '01310-100',
          address: {
            cep: '01310-100',
            logradouro: 'Av. Paulista',
            bairro: 'Bela Vista',
            cidade: 'São Paulo',
            estado: 'SP'
          }
        },
        paymentMethod: 'pix_sandbox'
      });
      assert.equal(result.simulated, false);
      assert.equal(result.externalOrderId, 'WOO-991');
      assert.equal(bodies.length, 1);
      const payload = bodies[0] as { set_paid: boolean; status: string };
      assert.equal(payload.set_paid, false);
      assert.equal(payload.status, 'pending');
    } finally {
      await dispose();
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (previous.url === undefined) delete process.env.WOO_STORE_URL;
    else process.env.WOO_STORE_URL = previous.url;
    if (previous.key === undefined) delete process.env.WOO_CONSUMER_KEY;
    else process.env.WOO_CONSUMER_KEY = previous.key;
    if (previous.secret === undefined) delete process.env.WOO_CONSUMER_SECRET;
    else process.env.WOO_CONSUMER_SECRET = previous.secret;
  }
});
