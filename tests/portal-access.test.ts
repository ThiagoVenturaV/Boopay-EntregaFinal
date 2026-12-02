import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { newPortalToken } from '../src/security/portal-session';
import { createMigratedTestDb } from './helpers/test-database';

test('portal sessions enforce the role, shop grants and revocation with an audit record', async () => {
  const issuer = 'https://identity.example.invalid';
  const previousIssuer = process.env.BOOPAY_OIDC_ISSUER;
  process.env.BOOPAY_OIDC_ISSUER = issuer;
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: 'x'.repeat(40) });
  try {
    const store = (nome: string, tenantId: string) => db.merchant.create({ data: {
      tenantId, nome, razao_social: nome, email: nome + '@example.invalid',
      consumer_key: nome, consumer_secretHash: 'fixture'
    } });
    const a = await store('LojaA', 'tenant-a');
    const b = await store('LojaB', 'tenant-b');
    const demo = await store('Demo', 'demo-tenant');
    const admin = await db.operator.create({ data: {
      displayName: 'Equipe Boopay', tokenHash: hashToken(newPortalToken()),
      oidcIssuer: issuer, oidcSubject: 'admin', platformAdmin: true
    } });
    const session = async (operatorId: string, role: string, expiresAt = new Date(Date.now() + 60_000)) => {
      const token = newPortalToken();
      await db.portalSession.create({ data: { tokenHash: hashToken(token), operatorId, role, expiresAt } });
      return { cookie: 'boopay_portal=' + token };
    };
    const adminHeaders = await session(admin.id, 'admin');
    const grant = (id: number, headers = adminHeaders) => app.inject({
      method: 'PUT', url: '/api/portal/admin/stores/' + id + '/access', headers,
      payload: { displayName: 'Pessoa lojista', subject: 'shopper', role: 'writer' }
    });
    assert.equal((await app.inject('/api/portal/admin/stores')).statusCode, 401);
    const adminView = await app.inject({ url: '/api/portal/admin/stores', headers: adminHeaders });
    assert.deepEqual(adminView.json().stores.map((entry: { id: number }) => entry.id), [a.id, b.id]);
    assert.equal((await grant(a.id)).statusCode, 204);
    assert.equal((await grant(demo.id)).statusCode, 404);

    const user = await db.operator.findUniqueOrThrow({
      where: { oidcIssuer_oidcSubject: { oidcIssuer: issuer, oidcSubject: 'shopper' } }
    });
    const shopHeaders = await session(user.id, 'shops');
    const myStores = () => app.inject({ url: '/api/portal/shops/stores', headers: shopHeaders });
    assert.deepEqual((await myStores()).json().stores, [{ id: a.id, name: a.nome, role: 'writer' }]);
    assert.equal((await grant(b.id, shopHeaders)).statusCode, 401);
    const catalog = (id: number) => app.inject({
      url: '/api/portal/shops/stores/' + id + '/catalog', headers: shopHeaders
    });
    assert.equal((await catalog(a.id)).statusCode, 200);
    assert.equal((await catalog(b.id)).statusCode, 403);
    assert.equal((await catalog(demo.id)).statusCode, 403);
    const playbook = await app.inject({
      url: '/api/portal/shops/stores/' + a.id + '/playbook', headers: shopHeaders
    });
    assert.equal(playbook.statusCode, 200);
    assert.equal(playbook.json().revision, 0);
    const forgedRole = await session(user.id, 'admin');
    assert.equal((await grant(b.id, forgedRole)).statusCode, 401);
    const expired = await session(admin.id, 'admin', new Date(0));
    assert.equal((await grant(b.id, expired)).statusCode, 401);
    assert.equal((await grant(b.id, { ...adminHeaders, origin: 'https://invalid.example' })).statusCode, 403);

    const recordOrder = async (merchantId: number, storeOrderId: number, state: string, storePaid: boolean) => {
      const quote = await db.storefrontQuote.create({ data: {
        merchantId, integrationId: 'fixture', buyerSessionHash: 'private-buyer', seller: 'Loja',
        lines: [], subtotalCents: 12000n, expiresAt: new Date(Date.now() + 1000)
      } });
      const review = await db.storefrontDeliveryReview.create({ data: {
        quoteId: quote.id, cartContext: 'private-cart', shippingCents: 1000n, totalCents: 13000n,
        shippingMethods: [], selections: []
      } });
      return db.storefrontOrder.create({ data: {
        quoteId: quote.id, reviewId: review.id, state, storeOrderId, storePaid
      } });
    };
    const ownOrder = await recordOrder(a.id, 123, 'reconciliation_required', false);
    const otherOrder = await recordOrder(b.id, 456, 'processing', true);
    const onboarding = async () => (await app.inject({
      url: '/api/portal/shops/stores/' + a.id + '/health', headers: shopHeaders
    })).json().onboarding;
    const initialMilestones = { importedOffers: 0, publishedOffers: 0, hasAcceptedOrder: false, hasConfirmedPayment: false };
    assert.deepEqual(await onboarding(), initialMilestones);
    await db.storefrontOrder.update({ where: { id: ownOrder.id }, data: { state: 'awaiting_store_payment' } });
    assert.deepEqual(await onboarding(), { ...initialMilestones, hasAcceptedOrder: true });
    await db.storefrontOrder.update({ where: { id: ownOrder.id }, data: { state: 'processing', storePaid: true } });
    assert.deepEqual(await onboarding(), { ...initialMilestones, hasAcceptedOrder: true, hasConfirmedPayment: true });
    const orders = (id: number, query = '', headers = shopHeaders) =>
      app.inject({ url: '/api/portal/shops/stores/' + id + '/orders' + query, headers });
    const list = await orders(a.id);
    assert.equal(list.statusCode, 200);
    assert.equal(list.headers['cache-control'], 'no-store');
    assert.deepEqual(list.json().items, [{
      reference: ownOrder.id, storeReference: '123', state: 'processing', paid: true,
      totalCents: 13000, createdAt: ownOrder.createdAt.toISOString()
    }]);
    assert.deepEqual((await orders(a.id, '?reference=' + otherOrder.id)).json().items, []);
    assert.deepEqual((await orders(a.id, '?reference=' + ownOrder.id)).json().items, list.json().items);
    assert.equal((await orders(a.id, '?reference=invalid')).statusCode, 400);
    assert.equal((await orders(a.id, '', adminHeaders)).statusCode, 401);
    assert.equal((await orders(b.id)).statusCode, 403);
    assert.equal((await orders(demo.id)).statusCode, 403);
    await db.operatorGrant.update({
      where: { operatorId_merchantId: { operatorId: user.id, merchantId: a.id } }, data: { role: 'reader' }
    });
    assert.equal((await orders(a.id)).statusCode, 200);

    const remove = await app.inject({
      method: 'DELETE', url: '/api/portal/admin/stores/' + a.id + '/access/' + user.id,
      headers: adminHeaders
    });
    assert.equal(remove.statusCode, 204);
    assert.deepEqual((await myStores()).json().stores, []);
    assert.equal((await catalog(a.id)).statusCode, 403);
    assert.equal((await orders(a.id)).statusCode, 403);
    const audit = await db.portalAudit.findMany({ where: { actorId: admin.id } });
    assert.deepEqual(new Set(audit.map(event => event.action)), new Set(['grant:writer', 'revoke']));
    await db.operator.update({ where: { id: user.id }, data: { revokedAt: new Date() } });
    assert.equal((await myStores()).statusCode, 401);
  } finally {
    if (previousIssuer === undefined) delete process.env.BOOPAY_OIDC_ISSUER;
    else process.env.BOOPAY_OIDC_ISSUER = previousIssuer;
    await app.close();
    await dispose();
  }
});
