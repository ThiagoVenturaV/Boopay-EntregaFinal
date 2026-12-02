import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createPortalSession, newPortalToken } from '../src/security/portal-session';
import { createMigratedTestDb } from './helpers/test-database';

test('VTEX binds credentials, channel and seller, resumes SKU pages, and publishes the completed catalog', async () => {
  const origin = 'https://catalogovtex.vtexcommercestable.com.br';
  const { db, dispose } = await createMigratedTestDb();
  let updating = false;
  let failPage = false;
  let currency = 'BRL';
  let calls = 0;
  const transport: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(url.origin, origin);
    assert.equal(init?.redirect, 'error');
    if (url.pathname === '/api/checkout/pub/orderForms/simulation') {
      assert.equal(headers.has('x-vtex-api-apptoken'), false);
      assert.equal(url.searchParams.get('sc'), '7');
      assert.equal(url.searchParams.get('RnbBehavior'), '1');
      const item = JSON.parse(String(init?.body)).items[0];
      assert.equal(item.seller, 'seller-a');
      assert.equal(item.quantity, 1);
      const total = item.id === '11' ? updating ? 9900 : 12000 : 14000;
      return Response.json({ items: [{ ...item, quantity: item.id === '12' ? 0 : 1,
        availability: item.id === '12' ? 'withoutStock' : 'available',
        sellingPrice: 5555, priceDefinition: { total } }] });
    }
    assert.equal(headers.get('x-vtex-api-appkey'), 'fixture-key');
    if (headers.get('x-vtex-api-apptoken') !== 'fixture-token') return new Response(null, { status: 403 });
    if (url.pathname.endsWith('GetProductAndSkuIds')) return Response.json({ data: { 101: [11, 12] } });
    if (url.pathname.endsWith('saleschannel/list')) {
      return Response.json([{ Id: 7, CountryCode: 'BRA', CurrencyCode: currency, IsActive: true }]);
    }
    if (url.pathname.endsWith('stockkeepingunitidsbysaleschannel')) {
      assert.equal(url.searchParams.get('sc'), '7');
      assert.equal(url.searchParams.get('onlyAssigned'), 'true');
      assert.equal(url.searchParams.get('pageSize'), '6');
      const page = Number(url.searchParams.get('page'));
      if (page === 2 && failPage) return new Response(null, { status: 429 });
      return Response.json(page === 1 ? [11, 98] : page === 2 ? updating ? [12] : [12, 13] : []);
    }
    assert.ok(url.pathname.includes('/stockkeepingunitbyid/'));
    const id = Number(url.pathname.split('/').at(-1));
    return Response.json({
      Id: id, ProductId: id === 13 ? 102 : 101, ProductName: id === 13 ? 'Oferta antiga' : 'Cafeteira',
      IsActive: true, IsProductActive: true, ProductIsVisible: true,
      DetailUrl: '/cafeteira/p', SalesChannels: [7],
      SkuSellers: [{ SellerId: id === 98 ? 'seller-b' : 'seller-a', IsActive: true }],
      Images: [{ ImageUrl: 'http://catalogovtex.vteximg.com.br/cafeteira.jpg' }],
      SkuSpecifications: [{ FieldName: 'Cor', FieldValues: [id === 12 ? 'Vermelha' : 'Preta'] }],
      AlternateIds: { RefId: 'VTEX-TEST-' + id, Ean: '789123456789' + id }
    });
  };
  const { app, credentials } = buildApp({ db, credentialKey: '3'.repeat(64),
    adminToken: 'a'.repeat(40), vtexTransport: transport });
  try {
    const shop = async (name: string, role: 'writer' | 'reader' = 'writer') => {
      const merchant = await db.merchant.create({ data: {
        nome: name, razao_social: name, email: name + '@example.invalid', tenantId: 'tenant-' + name,
        consumer_key: name, consumer_secretHash: 'fixture'
      } });
      const operator = await db.operator.create({ data: {
        displayName: name, oidcIssuer: 'https://id.example.invalid', oidcSubject: name,
        tokenHash: hashToken(newPortalToken()), grants: { create: { merchantId: merchant.id, role } }
      } });
      const cookie = (await createPortalSession(db, operator.id, 'shops')).split(';')[0];
      return { id: merchant.id, headers: { cookie } };
    };
    const a = await shop('LojaA');
    const b = await shop('LojaB');
    const reader = await shop('Leitor', 'reader');
    const base = (id: number) => '/api/portal/shops/stores/' + id;
    const input = { account: 'catalogovtex', salesChannel: 7, seller: 'seller-a', appKey: 'fixture-key', appToken: 'fixture-token' };
    const connect = (id: number, headers: Record<string, string>, payload = input) => app.inject({
      method: 'POST', url: base(id) + '/vtex/connect', headers, payload
    });
    assert.equal((await connect(a.id, {})).statusCode, 401);
    assert.equal((await connect(a.id, b.headers)).statusCode, 403);
    assert.equal((await connect(reader.id, reader.headers)).statusCode, 403);
    assert.equal((await connect(a.id, a.headers, { ...input, account: 'other.example' })).statusCode, 400);
    assert.equal(calls, 0);
    assert.equal((await connect(a.id, a.headers, { ...input, appToken: 'wrong' })).json().error, 'vtex_credentials_rejected');
    currency = 'USD';
    assert.equal((await connect(a.id, a.headers)).json().error, 'vtex_catalog_currency_unsupported');
    currency = 'BRL';
    assert.equal(await db.vtexConnection.count(), 0);
    const connected = await connect(a.id, a.headers);
    assert.equal(connected.statusCode, 200, connected.body);
    const { integrationId } = connected.json();
    const setExternal = (id: number, headers: Record<string, string>, enabled: boolean) => app.inject({
      method: 'PUT', url: base(id) + '/external-checkout', headers, payload: { integration_id: integrationId, enabled }
    });
    assert.equal((await setExternal(a.id, b.headers, true)).statusCode, 403);
    assert.equal((await setExternal(b.id, b.headers, true)).statusCode, 404);
    assert.equal((await setExternal(a.id, a.headers, true)).statusCode, 204);
    assert.equal((await connect(b.id, b.headers)).json().error, 'vtex_account_unavailable');
    const saved = await db.vtexConnection.findUniqueOrThrow({ where: { integrationId } });
    assert.equal(saved.encryptedKeys.includes('fixture-'), false);
    assert.throws(() => credentials.openVtexKeys('another-integration', saved.encryptedKeys));
    const step = (action: string, id = a.id, headers = a.headers) => app.inject({
      method: 'POST', url: base(id) + '/vtex/' + action, headers, payload: { integrationId }
    });
    const activeCatalog = () => db.catalogItem.findMany({ where: { integrationId }, orderBy: { sourceId: 'asc' } });
    const search = async (sku: number) => (await app.inject('/api/storefront/offers?q=VTEX-TEST-' + sku)).json().items;
    assert.equal((await step('sync', b.id, b.headers)).statusCode, 404);
    assert.deepEqual((await step('sync')).json(), { inProgress: true, page: 1 });
    assert.deepEqual((await step('sync')).json(), { inProgress: true, page: 2 });
    assert.deepEqual(await activeCatalog(), []);
    const finished = await step('sync');
    assert.equal(finished.statusCode, 200, finished.body);
    assert.deepEqual(finished.json(), { inProgress: false, page: 3 });
    const [camera, obsolete] = await activeCatalog();
    assert.equal((await search(11)).length, 0);
    assert.equal(JSON.parse(camera.snapshot).variations.length, 2);
    assert.ok(JSON.parse(camera.snapshot).images[0].startsWith('https://'));
    for (const item of [camera, obsolete]) {
      const published = await app.inject({ method: 'PUT', url: base(a.id) + '/catalog/' + item.id + '/publication',
        headers: a.headers, payload: { currency: 'BRL', revision: String(item.revision) } });
      assert.equal(published.statusCode, 204);
    }
    const [firstOffer] = await search(11);
    assert.equal(firstOffer.priceCents, 12000);
    assert.equal(firstOffer.variantId, 11);
    assert.equal((await search(12))[0].inStock, false);
    assert.equal((await search(98)).length, 0);

    updating = true;
    failPage = true;
    assert.equal((await step('sync')).json().page, 1);
    assert.equal((await step('sync')).statusCode, 429);
    assert.equal((await search(11))[0].priceCents, 12000);
    assert.equal((await search(13)).length, 1);
    failPage = false;
    assert.equal((await step('sync')).json().page, 2);
    assert.equal((await search(11))[0].priceCents, 12000);
    assert.equal((await step('sync')).json().inProgress, false);
    assert.equal((await search(11))[0].offerId, firstOffer.offerId);
    assert.equal((await search(11))[0].priceCents, 9900);
    assert.equal((await search(13)).length, 0);
    assert.equal(await db.catalogEmbedding.count({ where: { integrationId, deleted: true } }), 1);
    const health = await app.inject({ url: base(a.id) + '/health', headers: a.headers });
    assert.deepEqual(health.json().onboarding, { importedOffers: 1, publishedOffers: 1, hasAcceptedOrder: false, hasConfirmedPayment: false });
    assert.equal(health.json().integrations[0].vtex_catalog.salesChannel, 7);
    assert.ok(health.json().integrations[0].vtex_catalog.lastSyncAt);
    assert.equal(health.json().integrations[0].external_checkout_enabled, true);
    assert.equal(health.body.includes('fixture-token'), false);
    assert.equal((await step('disconnect', b.id, b.headers)).statusCode, 404);
    assert.equal((await step('disconnect')).statusCode, 204);
    const inactiveHealth = await app.inject({ url: base(a.id) + '/health', headers: a.headers });
    assert.deepEqual(inactiveHealth.json().onboarding, { importedOffers: 0, publishedOffers: 0, hasAcceptedOrder: false, hasConfirmedPayment: false });
    assert.equal((await db.vtexConnection.findUniqueOrThrow({ where: { integrationId } })).encryptedKeys, '');
    assert.equal((await search(11)).length, 0);
    assert.equal((await connect(a.id, a.headers)).json().integrationId, integrationId);
    assert.equal((await db.integration.findUniqueOrThrow({ where: { id: integrationId } })).externalCheckoutEnabled, false);
  } finally {
    await app.close();
    await dispose();
  }
});
