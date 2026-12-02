import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';
import { TenantAccess } from '../src/security/tenant-context';

test('login demo: seed por senha, bearer rotativo e advance/stripe exigem operador', async () => {
  const previousDemo = process.env.DEMO_MODE;
  const previousCheckout = process.env.BOOPAY_CHECKOUT_MODE;
  process.env.DEMO_MODE = 'true';
  process.env.BOOPAY_CHECKOUT_MODE = 'demo';
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'a'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: admin });

  try {
    const merchant = await db.merchant.create({
      data: {
        nome: 'Demo',
        razao_social: 'Sintética',
        email: 'demo-login@example.invalid',
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: 'demo-tenant',
        status: 'ativo'
      }
    });
    const access = new TenantAccess(db);
    await access.upsertDemoOperator({
      email: 'demo@boopay.local',
      password: 'local-demo-password',
      merchantId: merchant.id,
      role: 'writer'
    });

    const disabledGuess = await app.inject({
      method: 'POST',
      url: '/api/auth/demo/login',
      payload: { email: 'demo@boopay.local', password: 'wrong-password-xx' }
    });
    assert.equal(disabledGuess.statusCode, 401);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/demo/login',
      payload: { email: 'demo@boopay.local', password: 'local-demo-password' }
    });
    assert.equal(login.statusCode, 200);
    const token = login.json().token as string;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(login.json().email, 'demo@boopay.local');

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/demo/me',
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().email, 'demo@boopay.local');

    const sessionProbe = await app.inject({ method: 'GET', url: '/api/session' });
    assert.equal(sessionProbe.statusCode, 200);
    assert.equal(sessionProbe.json().aiProvider, 'groq');
    assert.equal(sessionProbe.json().connectors[1].status, 'sandbox_fallback');

    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo' }
    });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId }
    });
    const session = opened.json();
    assert.equal(session.paymentToken, null);
    const options = '/api/demo/checkout/' + session.id + '/payment-options';
    const authenticated = { authorization: `Bearer ${token}` };
    assert.equal((await app.inject(options)).statusCode, 401);
    assert.equal((await app.inject({ url: options, headers: authenticated })).statusCode, 200);

    const anonStripe = await app.inject({
      method: 'POST',
      url: '/api/payments/stripe/initialize',
      payload: { sessionId: session.id, email: 'buyer@example.invalid' }
    });
    assert.equal(anonStripe.statusCode, 401);

    await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/delivery`,
      payload: { deliveryType: 'express', cep: '01310-100' }
    });
    const payment = {
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/payment`,
      payload: { paymentMethod: 'pix_sandbox', paymentToken: 'tok_boopay_pix_sandbox' }
    } as const;
    process.env.BOOPAY_CHECKOUT_MODE = 'production';
    assert.equal((await app.inject({ ...payment, headers: authenticated })).statusCode, 403);
    process.env.BOOPAY_CHECKOUT_MODE = 'demo';
    assert.equal((await app.inject(payment)).statusCode, 401);
    assert.equal((await app.inject({ ...payment, headers: authenticated })).statusCode, 200);
    const paid = await app.inject({ method: 'GET', url: `/api/checkout/sessions/${session.id}` });
    assert.equal(paid.json().paymentToken, 'configured');
    const complete = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      headers: authenticated,
      payload: {
        explicitConfirmation: true,
        quoteHash: paid.json().quoteHash,
        termsVersion: 'v1.0-sandbox-2026'
      }
    });
    assert.equal(complete.statusCode, 200);
    const orderId = complete.json().order.id as string;

    const anonAdvance = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/advance`,
      payload: { conversationId }
    });
    assert.equal(anonAdvance.statusCode, 401);

    const advance = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/advance`,
      headers: { authorization: `Bearer ${token}` },
      payload: { conversationId }
    });
    assert.equal(advance.statusCode, 200);
    assert.equal(advance.json().status, 'EM_SEPARACAO');
  } finally {
    if (previousDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = previousDemo;
    if (previousCheckout === undefined) delete process.env.BOOPAY_CHECKOUT_MODE;
    else process.env.BOOPAY_CHECKOUT_MODE = previousCheckout;
    await app.close();
    await dispose();
  }
});
