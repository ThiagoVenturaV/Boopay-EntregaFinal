import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('storefront binds private resources to the buyer session', async t => {
  const previous = process.env.BOOPAY_ENFORCE_BUYER_SESSION;
  process.env.BOOPAY_ENFORCE_BUYER_SESSION = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.BOOPAY_ENFORCE_BUYER_SESSION;
    else process.env.BOOPAY_ENFORCE_BUYER_SESSION = previous;
  });
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: 'a'.repeat(40) });
  try {
    const start = () => app.inject({ method: 'POST', url: '/api/conversations', payload: {} });
    const first = await start();
    const second = await start();
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    const setCookie = String(first.headers['set-cookie']);
    assert.match(setCookie, /; HttpOnly; SameSite=Lax;/);
    const cookie = setCookie.split(';')[0];
    const otherCookie = String(second.headers['set-cookie']).split(';')[0];
    const { conversationId } = first.json();
    const cart = '/api/cart?conversationId=' + conversationId;
    assert.equal((await app.inject({ url: cart, headers: { cookie } })).statusCode, 200);
    assert.equal((await app.inject({ url: cart, headers: { cookie: otherCookie } })).statusCode, 404);
    const resume = (sessionCookie: string) => app.inject({
      method: 'POST', url: '/api/conversations', headers: { cookie: sessionCookie }, payload: { conversationId }
    });
    assert.equal((await resume(cookie)).json().conversationId, conversationId);
    assert.equal((await resume(otherCookie)).statusCode, 404);

    const session = await db.checkoutSession.create({ data: { conversationId } });
    const checkout = '/api/checkout/sessions/' + session.id;
    assert.equal((await app.inject({ url: checkout, headers: { cookie } })).statusCode, 200);
    assert.equal((await app.inject({ url: checkout, headers: { cookie: otherCookie } })).statusCode, 404);
    assert.equal((await app.inject({
      method: 'POST', url: checkout + '/cancel', headers: { cookie: otherCookie }
    })).statusCode, 404);
    assert.equal((await db.checkoutSession.findUniqueOrThrow({ where: { id: session.id } })).status, 'draft');

    const legacy = await db.conversation.create({ data: {} });
    assert.equal((await app.inject({
      url: '/api/cart?conversationId=' + legacy.id, headers: { cookie }
    })).statusCode, 404);

    const rejectedOrigin = await app.inject({
      method: 'POST', url: '/api/conversations', headers: { cookie, origin: 'https://example.invalid' }, payload: {}
    });
    assert.equal(rejectedOrigin.statusCode, 403);
  } finally {
    await app.close();
    await dispose();
  }
});
