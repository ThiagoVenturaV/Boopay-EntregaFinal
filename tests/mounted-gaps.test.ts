import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { readBootSecrets } from '../src/boot-secrets';
import { signStripePayload } from '../src/payments/stripe';
import { createMigratedTestDb } from './helpers/test-database';

test('segredos de boot não são inventados', () => {
  assert.throws(() => readBootSecrets({}), /missing_credential_key/);
  assert.throws(() => readBootSecrets({ BOOPAY_CREDENTIAL_KEY: 'ab'.repeat(32) }), /missing_admin_token/);
  const secrets = readBootSecrets({ BOOPAY_CREDENTIAL_KEY: 'ab'.repeat(32), BOOPAY_ADMIN_TOKEN: 'd'.repeat(32) });
  assert.equal(secrets.credentialKey, 'ab'.repeat(32));
  assert.equal(secrets.adminToken.length, 32);
});

test('cors, métricas, catálogo e reembolso Stripe exigem a credencial certa', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'e'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '5'.repeat(64), adminToken: admin });
  const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_lacuna_local';
  try {
    const evil = await app.inject({
      method: 'GET',
      url: '/api/cep/60115080',
      headers: { origin: 'https://evil.example' }
    });
    assert.equal(evil.headers['access-control-allow-origin'], undefined);
    assert.equal(evil.headers['access-control-allow-credentials'], undefined);
    const local = await app.inject({
      method: 'GET',
      url: '/api/cep/60115080',
      headers: { origin: 'http://127.0.0.1:3000' }
    });
    assert.equal(local.headers['access-control-allow-origin'], 'http://127.0.0.1:3000');

    const metrics = await app.inject({ method: 'GET', url: '/v1/admin/metrics' });
    assert.equal(metrics.statusCode, 401);
    const catalog = await app.inject({ method: 'GET', url: '/v1/catalog/products' });
    assert.equal(catalog.statusCode, 401);
    const allowed = await app.inject({
      method: 'GET',
      url: '/v1/admin/metrics',
      headers: { authorization: `Bearer ${admin}` }
    });
    assert.equal(allowed.statusCode, 200);
    assert.equal(allowed.json().status, 'success');

    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    const sessionId = '11111111-1111-4111-8111-111111111111';
    await db.checkoutSession.create({
      data: {
        id: sessionId,
        conversationId,
        tenantId: 'demo-tenant',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'completed',
        quoteHash: 'b'.repeat(64),
        subtotalCents: 1500,
        discountCents: 0,
        shippingCents: 0,
        taxCents: 0,
        totalCents: 1500
      }
    });
    await db.chatOrder.create({
      data: {
        id: 'BOO-REEMBOLSO-1',
        conversationId,
        checkoutSessionId: sessionId,
        tenantId: 'demo-tenant',
        source: 'demo',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'CONFIRMADO',
        simulated: true,
        deliveryType: 'express',
        addressJson: '{}',
        paymentMethod: 'stripe',
        paymentStatus: 'PAID_STRIPE',
        paymentIntentId: 'pi_reembolso_local',
        subtotalCents: 1500,
        discountCents: 0,
        shippingCents: 0,
        totalCents: 1500,
        itemsJson: '[]',
        quoteHash: 'b'.repeat(64),
        confirmedAt: new Date()
      }
    });
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_reembolso_local',
        sessionId,
        tenantId: 'demo-tenant',
        email: 'ana@example.invalid',
        amountMinor: 1500,
        currency: 'brl',
        quoteHash: 'b'.repeat(64),
        status: 'succeeded'
      }
    });
    const event = {
      id: 'evt_reembolso_local',
      type: 'charge.refunded',
      data: {
        object: {
          id: 'ch_reembolso_local',
          amount: 1500,
          amount_refunded: 1500,
          currency: 'brl',
          status: 'succeeded',
          payment_intent: 'pi_reembolso_local'
        }
      }
    };
    const raw = Buffer.from(JSON.stringify(event));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const refunded = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${signStripePayload(timestamp, raw, 'whsec_lacuna_local')}`
      },
      payload: raw
    });
    assert.equal(refunded.statusCode, 200);
    const order = await app.inject({
      method: 'GET',
      url: `/api/orders/BOO-REEMBOLSO-1?conversationId=${encodeURIComponent(conversationId)}`
    });
    assert.equal(order.statusCode, 200);
    assert.equal(order.json().paymentStatus, 'REFUNDED');
  } finally {
    if (previousWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook;
    await app.close();
    await dispose();
  }
});
