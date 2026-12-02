import { readBuyerVault, submitStorefrontOrder } from '../src/commerce/storefront-order';
import { quoteStorefrontDelivery } from '../src/commerce/storefront-quote';
import { hashToken } from '../src/security/credentials';
import { randomBytes } from 'node:crypto';
import { signRequest } from '../src/security/signed-request';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('storefront lists only published offers and ranks exact SKUs before text matches', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app, tenantAccess, credentials } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: 'a'.repeat(40) });
  try {
    async function store(name: string, tenantId: string, revokedAt?: Date) {
      const merchant = await db.merchant.create({ data: {
        tenantId, nome: name, razao_social: name, email: name + '@example.invalid',
        consumer_key: name, consumer_secretHash: 'unused'
      } });
      if (tenantId === 'tenant-a' || tenantId === 'tenant-b') {
        const url = 'https://example.invalid';
        const code = await credentials.issueCode(tenantId, merchant.id, url);
        const keys = await credentials.exchange(code.code, url);
        const integration = await db.integration.findUniqueOrThrow({ where: { id: keys.integration_id } });
        return { merchant, integration, keys };
      }
      const integration = await db.integration.create({ data: {
        merchantId: merchant.id, tenantId, storeUrl: 'https://example.invalid', tokenHash: name,
        encryptedSecret: 'unused', revokedAt
      } });
      return { merchant, integration };
    }
    const a = await store('Loja A', 'tenant-a');
    const b = await store('Loja B', 'tenant-b');
    const demo = await store('Demo', 'demo-tenant');
    const revoked = await store('Revogada', 'tenant-revoked', new Date());
    const item = (integrationId: string, sourceId: number, snapshot: object, published = true) =>
      db.catalogItem.create({ data: {
        integrationId, sourceId, revision: 1, snapshot: JSON.stringify(snapshot),
        storefrontCurrency: published ? 'BRL' : null
      } });
    const shared = { type: 'simple', name: 'Câmera Digital', sku: 'AB-42', price: '199.95', in_stock: true,
      images: ['https://example.invalid/camera.jpg'] };
    const publicOffer = await item(a.integration.id, 1, shared);
    await db.salesPlaybook.create({ data: {
      merchantId: a.merchant.id, updatedBy: 'fixture', draft: { training: '', rules: [] },
      published: { version: 2, rules: [{ keywords: ['garantia'], answer: 'Consulte os termos da Loja A.' }] }
    } });
    await item(b.integration.id, 1, {
      type: 'variable', name: 'Câmera Digital', description: '<p>Câmera compacta.</p>', variations: [
        { source_id: 11, sku: 'AB-42', price: '209.95', in_stock: true, attributes: { cor: 'azul', kit: 'básico' } },
        { source_id: 12, sku: 'AB-43', price: '219.95', in_stock: false, attributes: { cor: 'preta', kit: 'básico' } },
        { source_id: 13, sku: 'AB-44', price: '219.95', in_stock: true, attributes: { cor: 'preta', kit: 'completo' } }
      ]
    });
    await item(a.integration.id, 2, { ...shared, name: 'Suporte AB-42', sku: 'OTHER' });
    const draft = await item(a.integration.id, 3, { ...shared, sku: 'PRIVATE-3' }, false);
    await item(demo.integration.id, 1, shared);
    await item(revoked.integration.id, 1, shared);

    const exact = await app.inject('/api/storefront/offers?q=ab-42&limit=2');
    assert.equal(exact.statusCode, 200, exact.body);
    assert.equal(exact.json().hasMore, true);
    assert.deepEqual(exact.json().items.map((offer: { seller: string }) => offer.seller).sort(), ['Loja A', 'Loja B']);
    assert.equal(exact.json().items.find((offer: { seller: string }) => offer.seller === 'Loja A').imageUrl,
      'https://example.invalid/camera.jpg');
    const next = await app.inject('/api/storefront/offers?q=ab-42&limit=2&page=2');
    assert.deepEqual(next.json().items.map((offer: { sku: string }) => offer.sku), ['OTHER']);

    const variant = await app.inject('/api/storefront/offers?q=camera+azul&merchantId=' + b.merchant.id);
    assert.equal(variant.statusCode, 200, variant.body);
    assert.equal(variant.json().items.length, 1);
    assert.equal(variant.json().items[0].variantId, 11);
    assert.equal(variant.json().items[0].priceCents, 20995);
    assert.equal(variant.json().items[0].currency, 'BRL');
    assert.equal(variant.json().items[0].imageUrl, null);

    await item(a.integration.id, 6, { ...shared, sku: 'CAM-EMPTY', price: '89.00', in_stock: false });
    await item(a.integration.id, 7, { ...shared, sku: 'CAM-ROUND', price: '149.995', in_stock: true });
    const search = (params: string) => app.inject('/api/storefront/offers?q=camera+digital&' + params);
    const cheap = await search('maxPriceCents=19995&inStockOnly=true&sort=lowest_price&limit=1');
    assert.equal(cheap.statusCode, 200, cheap.body);
    assert.equal(cheap.json().hasMore, true);
    assert.deepEqual(cheap.json().items.map((offer: { sku: string }) => offer.sku), ['CAM-ROUND']);
    const filteredSecond = await search('maxPriceCents=19995&inStockOnly=true&sort=lowest_price&limit=1&page=2');
    assert.equal(filteredSecond.json().hasMore, false);
    assert.deepEqual(filteredSecond.json().items.map((offer: { sku: string }) => offer.sku), ['AB-42']);
    assert.deepEqual((await search('maxPriceCents=14999&inStockOnly=true')).json().items, []);
    assert.equal((await search('maxPriceCents=oops')).statusCode, 400);
    assert.equal((await search('inStockOnly=yes')).statusCode, 400);

    const profileUrl = 'https://agent.example.invalid/ucp';
    const cap = 'dev.ucp.shopping.catalog.search';
    const lookup = 'dev.ucp.shopping.catalog.lookup';
    const checkoutCap = 'dev.ucp.shopping.checkout';
    const token = randomBytes(32).toString('hex');
    const otherToken = randomBytes(32).toString('hex');
    const checkoutKeyA = randomBytes(32).toString('hex');
    const checkoutKeyB = randomBytes(32).toString('hex');
    const checkoutKeyPartner = randomBytes(32).toString('hex');
    const partnerUrl = 'https://partner.example.invalid/ucp';
    const platform = (secret: string, version = '2026-04-08', capabilities = [cap, lookup]) => ({
      url: profileUrl, bearerSha256: hashToken(secret), validUntil: new Date(Date.now() + 60_000).toISOString(),
      profile: { ucp: { version, services: {}, payment_handlers: {},
        capabilities: Object.fromEntries(capabilities.map(name => [name, [{ version }]])) } }
    });
    const checkoutPlatform = (secret: string, key: string, url = profileUrl) => ({
      ...platform(secret, '2026-04-08', [cap, lookup, checkoutCap]), url, checkoutApiKeySha256: hashToken(key)
    });
    const checkout = { termsUrl: 'https://store.example.invalid/terms', privacyUrl: 'https://store.example.invalid/privacy' };
    const previousUcpConfig = process.env.BOOPAY_UCP_CATALOG_STORES;
    process.env.BOOPAY_UCP_CATALOG_STORES = JSON.stringify([
      { origin: 'https://loja-a.example.invalid', merchantId: a.merchant.id, checkout,
        platforms: [checkoutPlatform(token, checkoutKeyA), checkoutPlatform(token, checkoutKeyPartner, partnerUrl)] },
      { origin: 'https://loja-b.example.invalid', merchantId: b.merchant.id, checkout,
        platforms: [checkoutPlatform(otherToken, checkoutKeyB)] },
      { origin: 'https://old.example.invalid', merchantId: a.merchant.id, platforms: [platform(token, '2026-01-23')] },
      { origin: 'https://search-only.example.invalid', merchantId: a.merchant.id, platforms: [platform(token, '2026-04-08', [cap])] }
    ]);
    try {
      assert.equal((await app.inject('/.well-known/ucp')).statusCode, 404);
      const { app: catalog } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: 'a'.repeat(40) });
      try {
        const host = 'loja-a.example.invalid';
        const profile = await catalog.inject({ url: '/.well-known/ucp', headers: { host } });
        assert.equal(profile.statusCode, 200, profile.body);
        assert.equal(profile.json().ucp.services['dev.ucp.shopping'][0].endpoint, 'https://' + host + '/ucp');
        assert.deepEqual(Object.keys(profile.json().ucp.capabilities), [cap, lookup]);
        assert.deepEqual(profile.json().ucp.payment_handlers, {});
        assert.equal((await catalog.inject({ url: '/.well-known/ucp', headers: { host: 'unconfigured.example.invalid',
          'x-forwarded-host': host } })).statusCode, 404);
        const ucpCatalog = (endpoint: string, payload: object, overrides: Record<string, string> = {}) => catalog.inject({
          method: 'POST', url: '/ucp/catalog/' + endpoint,
          headers: { host, authorization: 'Bearer ' + token, 'ucp-agent': 'profile="' + profileUrl + '"', ...overrides }, payload
        });
        const ucpSearch = (payload: object, overrides?: Record<string, string>) => ucpCatalog('search', payload, overrides);
        const criteria = { query: 'camera digital', filters: { price: { min: 10000, max: 20000 } }, context: { currency: 'BRL' } };
        const page = await ucpSearch({ ...criteria, pagination: { limit: 1 } });
        assert.equal(page.statusCode, 200, page.body);
        assert.equal(page.json().ucp.version, '2026-04-08');
        assert.equal(page.json().products.length, 1);
        assert.equal(page.json().pagination.has_next_page, true);
        const cursor = page.json().pagination.cursor;
        const criteriaPage = { ...criteria, pagination: { limit: 1, cursor } };
        const pageTwo = await ucpSearch(criteriaPage);
        assert.equal(pageTwo.statusCode, 200, pageTwo.body);
        const results = [...page.json().products, ...pageTwo.json().products];
        assert.deepEqual(results.map(result => result.variants[0].sku).sort(), ['AB-42', 'CAM-ROUND']);
        assert.equal((await ucpSearch(criteriaPage, { host: 'loja-b.example.invalid' })).statusCode, 401);
        assert.equal((await ucpSearch(criteriaPage, { host: 'loja-b.example.invalid', authorization: 'Bearer ' + otherToken })).statusCode, 400);
        const anonymous = await ucpSearch(criteria, { authorization: '' });
        assert.equal(anonymous.statusCode, 401);
        assert.equal(anonymous.json().ucp.status, 'error');
        assert.equal((await ucpSearch(criteria, { 'ucp-agent': 'profile="https://unapproved.example.invalid/"' })).statusCode, 401);
        assert.equal((await ucpSearch(criteria, { host: 'old.example.invalid' })).json().messages[0].code, 'version_unsupported');
        const storeB = await ucpSearch({ query: 'camera digital' }, {
          host: 'loja-b.example.invalid', authorization: 'Bearer ' + otherToken
        });
        assert.equal(storeB.statusCode, 200, storeB.body);
        assert.equal(storeB.json().products.length, 1);
        assert.equal(storeB.json().products[0].variants[0].price.amount, 20995);
        assert.deepEqual(storeB.json().products[0].price_range, {
          min: { amount: 20995, currency: 'BRL' }, max: { amount: 21995, currency: 'BRL' }
        });
        assert.match(storeB.json().products[0].variants[0].id, /^[0-9a-f-]{36}:\d+:1$/);
        assert.equal((await ucpSearch({ filters: { price: { max: 1 } }, context: { currency: 'BRL' } })).json().products.length, 0);
        const storeBHeaders = { host: 'loja-b.example.invalid', authorization: 'Bearer ' + otherToken };
        const product = storeB.json().products[0];
        const featuredId = product.variants[0].id;
        const unavailableId = product.id + ':12:1';
        const batch = await ucpCatalog('lookup', { ids: [
          product.id, featuredId, product.id, unavailableId, publicOffer.id, 'missing', product.id + ':11:invalid'
        ] }, storeBHeaders);
        assert.equal(batch.statusCode, 200, batch.body);
        assert.deepEqual(batch.json().ucp.capabilities, { [lookup]: [{ version: '2026-04-08' }] });
        assert.equal(batch.json().products.length, 1);
        assert.deepEqual(batch.json().products[0].variants.map(row => row.inputs), [
          [{ id: product.id, match: 'featured' }, { id: featuredId, match: 'exact' }],
          [{ id: unavailableId, match: 'exact' }]
        ]);
        assert.equal((await ucpCatalog('lookup', { ids: Array(21).fill(product.id) }, storeBHeaders))
          .json().messages[0].code, 'request_too_large');
        assert.deepEqual((await ucpCatalog('lookup', { ids: [product.id, draft.id] })).json().products, []);
        assert.equal((await ucpCatalog('lookup', { ids: [publicOffer.id] }, { host: 'search-only.example.invalid' }))
          .json().messages[0].code, 'capabilities_incompatible');

        const detail = await ucpCatalog('product', {
          id: unavailableId, selected: [{ name: 'cor', label: 'azul' }]
        }, storeBHeaders);
        assert.equal(detail.statusCode, 200, detail.body);
        assert.deepEqual(detail.json().product.description, { plain: 'Câmera compacta.' });
        assert.equal(detail.json().product.variants[0].id, unavailableId);
        assert.equal(detail.json().product.variants[0].availability.available, false);
        assert.deepEqual(detail.json().product.selected, [{ name: 'cor', label: 'preta' }, { name: 'kit', label: 'básico' }]);
        assert.deepEqual(detail.json().product.options.find(option => option.name === 'cor').values, [
          { label: 'azul', exists: true, available: true }, { label: 'preta', exists: true, available: false }
        ]);
        const relaxed = await ucpCatalog('product', { id: product.id, selected: [
          { name: 'kit', label: 'completo' }, { name: 'cor', label: 'azul' }
        ], preferences: ['cor', 'kit'] }, storeBHeaders);
        assert.deepEqual(relaxed.json().product.selected, [{ name: 'cor', label: 'azul' }]);
        assert.deepEqual(relaxed.json().product.options.find(option => option.name === 'kit').values, [
          { label: 'básico', exists: true, available: true }, { label: 'completo', exists: false, available: false }
        ]);
        const byPrice = await ucpCatalog('product', { id: product.id, context: { currency: 'BRL' },
          filters: { price: { min: 21995 } } }, storeBHeaders);
        assert.equal(byPrice.json().product.variants[0].sku, 'AB-44');
        const latest = await ucpCatalog('product', { id: product.id + ':12:0' }, storeBHeaders);
        assert.equal(latest.json().product.variants[0].id, unavailableId);
        const crossTenant = await ucpCatalog('product', { id: unavailableId });
        assert.equal(crossTenant.statusCode, 200);
        assert.equal(crossTenant.json().ucp.status, 'error');
        assert.equal(crossTenant.json().messages[0].code, 'not_found');

        const checkoutPath = '/ucp/checkout-sessions';
        const key = randomBytes(24).toString('hex');
        const checkoutRequest = (method: 'GET' | 'POST', subpath: string, payload?: object, overrides: Record<string, string> = {}) =>
          catalog.inject({ method, url: checkoutPath + subpath, payload, headers: {
            host, 'ucp-agent': 'profile="' + profileUrl + '"', 'x-api-key': checkoutKeyA, 'idempotency-key': key, ...overrides
          } });
        const cart = { line_items: [{ item: { id: publicOffer.id + '::1' }, quantity: 2 }] };
        assert.equal((await app.inject({ method: 'POST', url: checkoutPath, payload: cart })).statusCode, 404);
        assert.equal((await checkoutRequest('POST', '', cart, { 'x-api-key': token })).statusCode, 401);
        assert.equal((await checkoutRequest('POST', '', cart, { 'idempotency-key': '' })).statusCode, 400);
        assert.equal((await checkoutRequest('POST', '', cart, { host: 'search-only.example.invalid' })).statusCode, 404);
        const wrongStore = await checkoutRequest('POST', '', cart, { host: 'loja-b.example.invalid', 'x-api-key': checkoutKeyB });
        assert.equal(wrongStore.statusCode, 200);
        assert.equal(wrongStore.json().messages[0].code, 'item_unavailable');
        const [created, retried] = await Promise.all([checkoutRequest('POST', '', cart), checkoutRequest('POST', '', cart)]);
        assert.equal(created.statusCode, 201, created.body);
        assert.equal(retried.statusCode, 201, retried.body);
        const draftCheckout = created.json();
        assert.deepEqual(retried.json(), draftCheckout);
        assert.equal(draftCheckout.status, 'incomplete');
        assert.equal(draftCheckout.currency, 'BRL');
        assert.deepEqual(draftCheckout.totals, [{ type: 'subtotal', amount: 39990 }]);
        assert.deepEqual(draftCheckout.links, [
          { type: 'terms_of_service', url: checkout.termsUrl }, { type: 'privacy_policy', url: checkout.privacyUrl }
        ]);
        assert.equal(created.headers['set-cookie'], undefined);
        const sessionPath = '/' + draftCheckout.id;
        assert.deepEqual((await checkoutRequest('GET', sessionPath)).json(), draftCheckout);
        assert.equal((await checkoutRequest('GET', sessionPath, undefined, {
          'x-api-key': checkoutKeyPartner, 'ucp-agent': 'profile="' + partnerUrl + '"'
        })).statusCode, 404);
        assert.equal((await checkoutRequest('GET', sessionPath, undefined, {
          host: 'loja-b.example.invalid', 'x-api-key': checkoutKeyB
        })).statusCode, 404);
        assert.equal((await checkoutRequest('POST', '', { line_items: [{ ...cart.line_items[0], quantity: 3 }] })).statusCode, 409);
        const browser = await app.inject('/api/storefront/session');
        const browserCookie = String(browser.headers['set-cookie']).split(';')[0];
        assert.equal((await app.inject({ url: '/api/storefront/protocols/ucp/checkout' + sessionPath,
          headers: { cookie: browserCookie, 'api-version': '2026-04-08' } })).statusCode, 404);
        assert.equal((await checkoutRequest('POST', sessionPath + '/complete', {})).statusCode, 404);
        const canceled = await checkoutRequest('POST', sessionPath + '/cancel', {});
        assert.equal(canceled.statusCode, 200, canceled.body);
        assert.equal(canceled.json().status, 'canceled');
        assert.deepEqual((await checkoutRequest('POST', sessionPath + '/cancel', {})).json(), canceled.json());
        assert.deepEqual((await checkoutRequest('GET', sessionPath)).json(), canceled.json());
      } finally {
        await catalog.close();
      }
    } finally {
      if (previousUcpConfig === undefined) delete process.env.BOOPAY_UCP_CATALOG_STORES;
      else process.env.BOOPAY_UCP_CATALOG_STORES = previousUcpConfig;
    }
    const quotePath = '/api/storefront/quotes';
    const line = { offerId: publicOffer.id, variantId: null, revision: '1', quantity: 2 };
    const protocolItem = { id: publicOffer.id + '::1', quantity: 2 };
    const session = await app.inject('/api/storefront/session');
    assert.equal(session.statusCode, 204);
    const sessionCookie = String(session.headers['set-cookie']).split(';')[0];
    assert.equal((await app.inject({ url: '/api/storefront/session', headers: { cookie: sessionCookie } })).headers['set-cookie'], undefined);
    const replayKey = randomBytes(24).toString('hex');
    const keyedIds = new Set<string>();
    for (const { protocol, version, payload } of [
      { protocol: 'acp', version: '2026-04-17', payload: { items: [protocolItem] } },
      { protocol: 'ucp', version: '2026-04-08', payload: { line_items: [{ item: { id: protocolItem.id }, quantity: 2 }] } }
    ]) {
      const url = '/api/storefront/protocols/' + protocol + '/checkout';
      assert.equal((await app.inject({ method: 'POST', url, payload })).statusCode, 400);
      const created = await app.inject({ method: 'POST', url, headers: { 'api-version': version }, payload });
      assert.equal(created.statusCode, 201, created.body);
      assert.equal(created.json().protocolVersion, version);
      assert.equal(created.json().subtotalCents, 39990);
      const location = '/api/storefront/quotes/' + created.json().quoteId;
      assert.equal((await app.inject(location)).statusCode, 404);
      const cookie = String(created.headers['set-cookie']).split(';')[0];
      assert.equal((await app.inject({ url: location, headers: { cookie } })).statusCode, 200);

      const keyed = (body = payload, buyerCookie = sessionCookie) => app.inject({ method: 'POST', url, payload: body,
        headers: { 'api-version': version, 'idempotency-key': replayKey, cookie: buyerCookie } });
      assert.equal((await keyed(payload, '')).statusCode, 401);
      const before = await db.storefrontQuote.count();
      const [first, duplicate] = await Promise.all([keyed(), keyed()]);
      assert.equal(first.statusCode, 201, first.body);
      assert.equal(duplicate.statusCode, 201, duplicate.body);
      assert.deepEqual(first.json(), duplicate.json());
      assert.equal(await db.storefrontQuote.count(), before + 1);
      keyedIds.add(first.json().quoteId);
      const changed = protocol === 'acp' ? { items: [{ ...protocolItem, quantity: 3 }] }
        : { line_items: [{ item: { id: protocolItem.id }, quantity: 3 }] };
      const conflict = await keyed(changed);
      assert.equal(conflict.statusCode, 409, conflict.body);
      assert.equal(conflict.json().error, 'checkout_idempotency_conflict');
      const otherOwner = await keyed(payload, cookie);
      assert.equal(otherOwner.statusCode, 201, otherOwner.body);
      assert.notEqual(otherOwner.json().quoteId, first.json().quoteId);
    }
    assert.equal(keyedIds.size, 2, 'a mesma chave pode ser usada em outro protocolo');
    const replayRecord = await db.storefrontCheckoutReplay.findFirstOrThrow({
      where: { response: { path: ['quoteId'], equals: [...keyedIds][0] } }
    });
    assert.notEqual(replayRecord.scopeHash, replayKey);
    assert.ok(replayRecord.expiresAt.getTime() - Date.now() > 23 * 60 * 60_000);
    await db.storefrontCheckoutReplay.update({ where: { scopeHash: replayRecord.scopeHash }, data: { expiresAt: new Date(0) } });
    const recreated = await app.inject({ method: 'POST', url: '/api/storefront/protocols/acp/checkout',
      payload: { items: [protocolItem] }, headers: { 'api-version': '2026-04-17', 'idempotency-key': replayKey, cookie: sessionCookie } });
    assert.equal(recreated.statusCode, 201, recreated.body);
    assert.notEqual(recreated.json().quoteId, [...keyedIds][0]);
    const requestQuote = (lines: object[]) => app.inject({ method: 'POST', url: quotePath, payload: { lines } });
    const quote = await requestQuote([line]);
    assert.equal(quote.statusCode, 201, quote.body);
    assert.equal(quote.json().subtotalCents, 39990);
    assert.equal(quote.json().shippingCents, null);
    assert.equal(quote.json().totalCents, null);
    const cookie = String(quote.headers['set-cookie']).split(';')[0];
    const quoteUrl = quotePath + '/' + quote.json().quoteId;
    assert.equal((await app.inject(quoteUrl)).statusCode, 404);
    assert.equal((await app.inject({ url: quoteUrl, headers: { cookie } })).statusCode, 200);
    assert.equal((await requestQuote([{ ...line, revision: '2' }])).statusCode, 409);
    assert.equal((await requestQuote([{ ...line, offerId: draft.id }])).statusCode, 409);
    const other = exact.json().items.find((offer: { seller: string }) => offer.seller === 'Loja B');
    const mixed = await requestQuote([line, {
      offerId: other.offerId, variantId: other.variantId, revision: other.revision, quantity: 1
    }]);
    assert.equal(mixed.statusCode, 400);
    assert.equal(mixed.json().error, 'mixed_storefront_sellers');

    const question = (offerId: string, payload = { question: 'Qual a garantia?' } as { question: string; topic?: string }) => app.inject({
      method: 'POST', url: '/api/storefront/offers/' + offerId + '/sales-answer',
      payload
    });
    assert.equal((await question(draft.id)).statusCode, 404);
    assert.deepEqual((await question(publicOffer.id)).json(), {
      seller: 'Loja A', answer: 'Consulte os termos da Loja A.', playbookVersion: 2
    });
    assert.deepEqual((await question(publicOffer.id, { question: 'E se parar de funcionar?', topic: 'warranty' })).json(), {
      seller: 'Loja A', answer: 'Consulte os termos da Loja A.', playbookVersion: 2
    });
    assert.equal((await question(publicOffer.id, { question: 'Qual a garantia?', topic: 'unknown_topic' })).statusCode, 400);

    const owner = await tenantAccess.provision({
      display_name: 'Titular', grants: [{ merchant_id: a.merchant.id, role: 'writer' }]
    });
    const viewer = await tenantAccess.provision({
      display_name: 'Leitor', grants: [{ merchant_id: a.merchant.id, role: 'reader' }]
    });
    const publication = (token: string, shopId: number, currency: 'BRL' | null, revision = '1') =>
      app.inject({
        method: 'PUT', url: '/v1/operator/stores/' + shopId + '/catalog/' + draft.id + '/publication',
        headers: { authorization: 'Bearer ' + token }, payload: { currency, revision }
      });
    assert.equal((await publication(viewer.token, a.merchant.id, 'BRL')).statusCode, 403);
    assert.equal((await publication(owner.token, b.merchant.id, 'BRL')).statusCode, 403);
    assert.equal((await publication(owner.token, a.merchant.id, 'BRL', '2')).statusCode, 409);
    assert.equal((await publication(owner.token, a.merchant.id, 'BRL')).statusCode, 204);
    const published = await app.inject('/api/storefront/offers?q=PRIVATE-3');
    assert.equal(published.json().items[0].offerId, draft.id);
    assert.equal((await publication(owner.token, a.merchant.id, null)).statusCode, 204);
    assert.deepEqual((await app.inject('/api/storefront/offers?q=PRIVATE-3')).json().items, []);
    const checkoutSettings = (enabled: boolean) => app.inject({
      method: 'PUT', url: '/v1/operator/stores/' + a.merchant.id + '/external-checkout',
      headers: { authorization: 'Bearer ' + owner.token },
      payload: { integration_id: a.integration.id, enabled }
    });
    const delivery = (headers: Record<string, string>) => app.inject({
      method: 'POST', url: quoteUrl + '/delivery', headers,
      payload: { postcode: '01001000', state: 'SP', city: 'São Paulo' }
    });
    assert.equal((await delivery({})).statusCode, 404);
    const deliveryUnavailable = await delivery({ cookie });
    assert.equal(deliveryUnavailable.statusCode, 409);
    assert.equal(deliveryUnavailable.json().error, 'native_shipping_unavailable');
    const previousWooUrls = process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS;
    process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS = 'https://example.invalid';
    try {
      const ownerHash = hashToken(cookie.slice(cookie.indexOf('=') + 1));
      const destination = { postcode: '01001000', state: 'SP' as const, city: 'São Paulo' };
      const fakeWoo: typeof fetch = async (input, options) => Response.json({
        needs_shipping: true,
        items: options?.method === 'GET' ? [] : [{ id: 1, quantity: 2, key: 'woo-cart-line' }],
        shipping_rates: String(input).endsWith('/cart') ? [] : [{ package_id: 0, items: [{ key: 'woo-cart-line' }], shipping_rates: [
          { rate_id: 'padrao', name: 'Entrega padrão', price: '1000', taxes: '0', selected: true }
        ] }],
        totals: { currency_code: 'BRL', currency_minor_unit: 2, total_items: '39990',
          total_shipping: '1000', total_shipping_tax: '0', total_price: '40990' }
      }, { headers: { 'Cart-Token': 'secret-cart-fixture' } });
      const estimated = await quoteStorefrontDelivery(db, credentials, quote.json().quoteId, ownerHash, destination, { woo: fakeWoo });
      assert.equal(estimated.deliveryReviewId, null);
      assert.deepEqual(estimated.packages[0].lineIndexes, [0]);
      const confirmed = await quoteStorefrontDelivery(db, credentials, quote.json().quoteId, ownerHash,
        { ...destination, selections: [{ packageId: 0, rateId: 'padrao' }] }, { woo: fakeWoo });
      assert.ok(confirmed.deliveryReviewId);
      assert.equal('cartToken' in confirmed, false);
      const review = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: confirmed.deliveryReviewId } });
      assert.equal(review.cartContext.includes('secret-cart-fixture'), false);
      assert.equal(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)).cartToken, 'secret-cart-fixture');
      assert.throws(() => credentials.openDeliveryReview('outra-revisao', review.cartContext));
      const url = quoteUrl + '/delivery/' + review.id;
      assert.equal((await app.inject(url)).statusCode, 404);
      const retrieved = await app.inject({ url, headers: { cookie } });
      assert.equal(retrieved.json().totalCents, 40990);
      assert.equal('cartContext' in retrieved.json(), false);
      const previousOrderUrls = process.env.BOOPAY_WOO_NATIVE_ORDER_URLS;
      process.env.BOOPAY_WOO_NATIVE_ORDER_URLS = 'https://example.invalid';
      try {
        const orderInput = { reviewId: review.id, confirmation: true as const, expectedTotalCents: 40990,
          firstName: 'Ana', lastName: 'Teste', email: 'ana@example.invalid', phone: '11999999999',
          address: 'Rua do Teste 200', complement: '' };
        const { confirmation, ...buyerData } = orderInput;
        const vaultUrl = quoteUrl + '/vault';
        const saveVault = (payload: object, headers: Record<string, string> = {}) =>
          app.inject({ method: 'POST', url: vaultUrl, payload, headers });
        assert.equal((await saveVault(buyerData)).statusCode, 404);
        assert.equal((await saveVault({ ...buyerData, expectedTotalCents: 1 }, { cookie })).statusCode, 409);
        const savedVault = await saveVault(buyerData, { cookie });
        assert.equal(savedVault.statusCode, 200, savedVault.body);
        assert.equal(savedVault.headers['cache-control'], 'no-store');
        assert.equal(savedVault.body.includes(buyerData.email), false);
        const vault = { vaultToken: savedVault.json().vaultToken, confirmation, reviewId: review.id, expectedTotalCents: 40990 };
        assert.deepEqual(readBuyerVault(credentials, quote.json().quoteId, ownerHash, vault), orderInput);
        assert.throws(() => readBuyerVault(credentials, quote.json().quoteId, 'other-session', vault), /vault_unavailable/);
        assert.throws(() => readBuyerVault(credentials, quote.json().quoteId, ownerHash,
          { ...vault, expectedTotalCents: 1 }), /vault_expired_or_changed/);
        assert.equal((await app.inject({ method: 'POST', url: quoteUrl + '/order',
          headers: { cookie }, payload: orderInput })).statusCode, 400);
        let writes = 0;
        const orderWoo: typeof fetch = async (input, options) => {
          assert.equal(new Headers(options?.headers).get('Cart-Token'), 'secret-cart-fixture');
          if (String(input).endsWith('/checkout')) {
            writes++;
            const body = JSON.parse(String(options?.body));
            assert.equal(body.expected_total, '40990');
            assert.equal(body.payment_method, 'bacs');
            assert.match(body.customer_note, /^Referência Boopay [0-9a-f-]{36}$/);
            assert.equal(body.shipping_address.postcode, '01001000');
            return Response.json({ order_id: 222, status: 'on-hold', payment_method: 'bacs',
              payment_result: { payment_status: 'success' } });
          }
          const response = await fakeWoo(input, options);
          return Response.json({ ...(await response.json()), payment_methods: ['bacs'] });
        };
        const submit = () => submitStorefrontOrder(db, credentials, quote.json().quoteId, ownerHash, orderInput, orderWoo);
        const [firstOrder, replay] = await Promise.all([submit(), submit()]);
        assert.equal(firstOrder.id, replay.id);
        assert.equal(writes, 1);
        const orderUrl = '/api/storefront/orders/' + firstOrder.id;
        assert.equal((await app.inject(orderUrl)).statusCode, 404);
        const status = await app.inject({ url: orderUrl, headers: { cookie } });
        assert.equal(status.json().state, 'awaiting_bank_transfer');
        assert.equal(status.json().storeOrderId, 222);
        assert.equal(status.json().paid, false);
        const path = '/v1/storefront/order-status';
        const update = {
          version: 1, reference: firstOrder.id, order_id: 222, status: 'processing', paid: true,
          occurred_at: new Date().toISOString()
        };
        const sendStatus = (event: object, keys = a.keys!) => {
          const payload = JSON.stringify(event);
          const timestamp = String(Math.floor(Date.now() / 1000));
          const nonce = randomBytes(16).toString('hex');
          return app.inject({ method: 'POST', url: path, payload, headers: {
            'content-type': 'application/json', authorization: 'Bearer ' + keys.token,
            'x-boopay-tenant': keys.tenant_id, 'x-boopay-integration': keys.integration_id,
            'x-boopay-timestamp': timestamp, 'x-boopay-nonce': nonce,
            'x-boopay-signature': signRequest(keys.signing_secret, 'POST', path, timestamp, nonce, Buffer.from(payload))
          } });
        };
        const buyerStatus = async () => (await app.inject({ url: orderUrl, headers: { cookie } })).json();
        assert.equal((await app.inject({ method: 'POST', url: path, payload: update })).statusCode, 401);
        assert.equal((await sendStatus(update, b.keys!)).statusCode, 200);
        assert.equal((await sendStatus({ ...update, order_id: 223 })).statusCode, 200);
        assert.equal((await sendStatus({ ...update, email: 'ana@example.invalid' })).statusCode, 400);
        assert.equal((await buyerStatus()).state, 'awaiting_bank_transfer');
        assert.equal((await sendStatus(update)).statusCode, 200);
        assert.equal((await sendStatus(update)).statusCode, 200);
        assert.equal((await sendStatus({ ...update, status: 'on-hold', paid: false,
          occurred_at: new Date(Date.parse(update.occurred_at) - 1000).toISOString() })).statusCode, 200);
        assert.equal((await buyerStatus()).state, 'processing');
        assert.equal((await buyerStatus()).paid, true);
        const tracking = [{ number: 'BRWOO123', company: 'Correios' }, { number: 'BRWOO456', company: null }];
        const shipmentEvent = { ...update, tracking, occurred_at: new Date(Date.parse(update.occurred_at) + 1000).toISOString() };
        assert.equal((await sendStatus(shipmentEvent, b.keys!)).statusCode, 200);
        assert.equal((await buyerStatus()).deliveryTracking, undefined);
        assert.equal((await sendStatus({ ...shipmentEvent, tracking: [{ ...tracking[0], url: 'https://example.invalid' }] })).statusCode, 400);
        assert.equal((await sendStatus(shipmentEvent)).statusCode, 200);
        const expectedTracking = tracking.map(code => ({ status: null, codes: [code] }));
        assert.deepEqual((await buyerStatus()).deliveryTracking, expectedTracking);
        assert.equal((await sendStatus({ ...update, tracking: [] })).statusCode, 200);
        assert.deepEqual((await buyerStatus()).deliveryTracking, expectedTracking);
        assert.equal((await sendStatus({ ...update, status: 'refunded',
          occurred_at: new Date(Date.parse(update.occurred_at) + 2000).toISOString() })).statusCode, 200);
        assert.equal((await buyerStatus()).state, 'refunded');
        assert.deepEqual((await buyerStatus()).deliveryTracking, expectedTracking);
        assert.equal((await sendStatus({ ...update, status: 'refunded', tracking: [],
          occurred_at: new Date(Date.parse(update.occurred_at) + 3000).toISOString() })).statusCode, 200);
        assert.equal((await buyerStatus()).deliveryTracking, undefined);
        const history = (headers: Record<string, string> = {}) => app.inject({ url: '/api/storefront/orders', headers });
        assert.deepEqual((await history()).json(), { items: [] });
        const otherQuote = await requestQuote([line]);
        const otherSession = String(otherQuote.headers['set-cookie']).split(';')[0];
        assert.deepEqual((await history({ cookie: otherSession })).json(), { items: [] });
        const ownHistory = await history({ cookie });
        assert.equal(ownHistory.headers['cache-control'], 'no-store');
        assert.deepEqual(ownHistory.json(), { items: [{ ...(await buyerStatus()), seller: 'Loja A' }] });
        await db.storefrontOrder.update({
          where: { id: firstOrder.id }, data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) }
        });
        assert.deepEqual((await history({ cookie })).json(), { items: [] });
        assert.equal((await app.inject({ url: orderUrl, headers: { cookie } })).statusCode, 404);

        async function verifyReconciliation(eventBeforeResponse: boolean) {
          const receipt = await requestQuote([line]);
          assert.equal(receipt.statusCode, 201, receipt.body);
          const checkoutQuote = receipt.json().quoteId;
          const checkoutCookie = String(receipt.headers['set-cookie']).split(';')[0];
          const checkoutOwner = hashToken(checkoutCookie.slice(checkoutCookie.indexOf('=') + 1));
          const delivery = await quoteStorefrontDelivery(db, credentials, checkoutQuote, checkoutOwner,
            { ...destination, selections: [{ packageId: 0, rateId: 'padrao' }] }, { woo: fakeWoo });
          assert.ok(delivery.deliveryReviewId);
          const nativeInput = { ...orderInput, reviewId: delivery.deliveryReviewId };
          let attempts = 0;
          let proofForReconciliation: string | null = null;
          const checkout: typeof fetch = async (input, options) => {
            if (!String(input).endsWith('/checkout')) return orderWoo(input, options);
            attempts++;
            const payload = JSON.parse(String(options?.body));
            const proof = new Headers(options?.headers).get('X-Boopay-Order-Proof');
            assert.match(proof ?? '', /^[a-f0-9]{64}$/);
            proofForReconciliation = proof;
            const reference = String(payload.customer_note).slice('Referência Boopay '.length);
            const record = await db.storefrontOrder.findUniqueOrThrow({ where: { id: reference } });
            assert.equal(record.reconciliationProofHash, hashToken(proof!));
            const signedEvent = {
              ...update, version: 2, reference, order_id: eventBeforeResponse ? 331 : 330, proof, total: '409.90',
              currency: 'BRL', occurred_at: new Date().toISOString()
            };
            if (eventBeforeResponse) {
              assert.equal((await sendStatus(signedEvent)).statusCode, 200);
              return Response.json({ order_id: signedEvent.order_id, status: 'on-hold', payment_method: 'bacs',
                payment_result: { payment_status: 'success' } });
            }
            assert.equal((await sendStatus(signedEvent, b.keys!)).statusCode, 200);
            await sendStatus({ ...signedEvent, proof: '0'.repeat(64) });
            await sendStatus({ ...signedEvent, total: '409.91' });
            await sendStatus({ ...signedEvent, status: 'pending', paid: false });
            const unlinked = await db.storefrontOrder.findUniqueOrThrow({ where: { id: reference } });
            assert.equal(unlinked.storeOrderId, null);
            return new Response(null, { status: 504 });
          };
          const place = () => submitStorefrontOrder(db, credentials, checkoutQuote, checkoutOwner, nativeInput, checkout);
          const result = await place();
          const lookup = (headers: Record<string, string>) =>
            app.inject({ url: '/api/storefront/orders/' + result.id, headers });
          if (!eventBeforeResponse) {
            assert.equal(result.state, 'reconciliation_required');
            assert.equal(result.storeOrderId, null);
            assert.equal((await place()).state, 'reconciliation_required');
            assert.ok(proofForReconciliation);
            const accepted = {
              ...update, version: 2, reference: result.id, order_id: 330, status: 'on-hold', paid: false,
              proof: proofForReconciliation, total: '409.9', currency: 'BRL', occurred_at: new Date().toISOString()
            };
            assert.equal((await sendStatus(accepted)).statusCode, 200);
            assert.equal((await lookup({ cookie: checkoutCookie })).json().state, 'awaiting_bank_transfer');
            assert.equal((await lookup({ cookie: checkoutCookie })).json().storeOrderId, 330);
          } else {
            assert.equal(result.state, 'processing');
            assert.equal(result.paid, true);
          }
          assert.equal((await lookup({ cookie })).statusCode, 404);
          assert.equal(attempts, 1);
        }
        await verifyReconciliation(false);
        await verifyReconciliation(true);
      } finally {
        if (previousOrderUrls === undefined) delete process.env.BOOPAY_WOO_NATIVE_ORDER_URLS;
        else process.env.BOOPAY_WOO_NATIVE_ORDER_URLS = previousOrderUrls;
      }

    } finally {
      if (previousWooUrls === undefined) delete process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS;
      else process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS = previousWooUrls;
    }
    const oldHandoff = await app.inject({ method: 'POST', url: quoteUrl + '/external-checkout', headers: { cookie } });
    assert.equal(oldHandoff.statusCode, 409);
    assert.equal((await checkoutSettings(true)).statusCode, 204);
    const externalQuote = await requestQuote([line]);
    assert.equal(externalQuote.statusCode, 201);
    assert.equal(externalQuote.json().externalCheckoutAvailable, true);
    const externalCookie = String(externalQuote.headers['set-cookie']).split(';')[0];
    const externalUrl = quotePath + '/' + externalQuote.json().quoteId + '/external-checkout';
    assert.equal((await app.inject({ method: 'POST', url: externalUrl })).statusCode, 404);
    const handoff = () => app.inject({ method: 'POST', url: externalUrl, headers: { cookie: externalCookie } });
    for (const response of await Promise.all([handoff(), handoff()])) {
      assert.equal(response.statusCode, 200, response.body);
      const url = new URL(response.json().url);
      assert.equal(url.origin, 'https://example.invalid');
      assert.equal(url.pathname, '/checkout-link/');
      assert.equal(url.searchParams.get('products'), '1:2');
    }
    const counters = await app.inject({
      url: '/v1/operator/stores/' + a.merchant.id + '/external-checkout/metrics',
      headers: { authorization: 'Bearer ' + owner.token }
    });
    assert.deepEqual(counters.json(), { windowDays: 30, eligibleQuotes: 1, handoffs: 1 });
    await db.catalogItem.update({ where: { id: publicOffer.id }, data: { revision: 2 } });
    assert.equal((await handoff()).json().error, 'offer_revision_changed');
    assert.equal((await checkoutSettings(false)).statusCode, 204);
    assert.equal((await handoff()).json().error, 'external_checkout_unavailable');

    const empty = await app.inject('/api/storefront/offers?q=notebook');
    assert.deepEqual(empty.json().items, []);
  } finally {
    await app.close();
    await dispose();
  }
});
