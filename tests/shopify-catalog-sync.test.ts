import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createPortalSession, newPortalToken } from '../src/security/portal-session';
import { createMigratedTestDb } from './helpers/test-database';

test('Shopify rotates tokens and atomically promotes a resumable catalog with stable variant IDs', async () => {
  const shop = 'catalogo.myshopify.com';
  const productId = 'gid://shopify/Product/9876543210123';
  const archivedId = 'gid://shopify/Product/9876543210124';
  const settings = {
    BOOPAY_PORTAL_ORIGIN: 'https://portal.example.invalid',
    BOOPAY_SHOPIFY_CLIENT_ID: 'test-client-id',
    BOOPAY_SHOPIFY_CLIENT_SECRET: 'test-client-secret'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(name => [name, process.env[name]]));
  const { db, dispose } = await createMigratedTestDb();
  Object.assign(process.env, settings);
  let attempts = 0;
  let rotations = 0;
  let phase = 1;
  let throttled = false;
  const variant = (id: string, sku: string, price: string, stock: number, option = 'Azul') => ({
    id: 'gid://shopify/ProductVariant/' + id, sku, barcode: '7891234567890', price,
    availableForSale: true, sellableOnlineQuantity: stock, inventoryPolicy: 'DENY', inventoryItem: { tracked: true },
    requiresComponents: false, selectedOptions: [{ name: 'Cor', value: option }]
  });
  const camera = () => variant('9876543210125', 'CAMERA-AZUL', phase === 1 ? '120.00' : '110.00', 5);
  const alternate = () => variant('9876543210126', 'CAMERA-PRETA', '130.00', 0, 'Preta');
  const product = (id: string, variants: object[], more: string | null) => ({
    id, title: id === productId ? 'Câmera Digital' : 'Oferta antiga', status: 'ACTIVE',
    onlineStoreUrl: 'https://catalogo.myshopify.com/products/camera', requiresSellingPlan: false,
    media: { nodes: [{ preview: { image: { url: 'https://cdn.shopify.com/camera.png' } } }] },
    variants: { nodes: variants, pageInfo: { hasNextPage: Boolean(more), endCursor: more } }
  });
  const transport: typeof fetch = async (input, init) => {
    assert.equal(init?.redirect, 'error');
    if (String(input).endsWith('/admin/oauth/access_token')) {
      rotations++;
      assert.equal(String(input), 'https://' + shop + '/admin/oauth/access_token');
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get('grant_type'), 'refresh_token');
      assert.equal(form.get('refresh_token'), 'first-refresh');
      return Response.json({
        access_token: 'second-access', refresh_token: 'second-refresh', scope: 'read_products,read_inventory',
        expires_in: 3600, refresh_token_expires_in: 7776000
      });
    }
    attempts++;
    assert.equal(String(input), 'https://' + shop + '/admin/api/2026-10/graphql.json');
    assert.equal(new Headers(init?.headers).get('X-Shopify-Access-Token'), 'second-access');
    const body = JSON.parse(String(init?.body));
    const store = { currencyCode: phase === 4 ? 'USD' : 'BRL' };
    if (body.query.includes('BoopayCatalogVariants')) {
      assert.deepEqual(body.variables, { productId, after: 'variant-page' });
      if (phase === 2 && !throttled) {
        throttled = true;
        return Response.json({ errors: [{ extensions: { code: 'THROTTLED' } }] });
      }
      return Response.json({ data: { shop: store, product: product(productId, [alternate()], null) } });
    }
    assert.ok(body.query.includes('BoopayCatalogProducts'));
    const first = body.variables.filter === 'status:active';
    assert.deepEqual(body.variables, { filter: first ? 'status:active' : 'status:active id:>9876543210123' });
    const nodes = first ? [product(productId, phase === 3 ? [camera(), alternate()] : [camera()],
      phase === 3 ? null : 'variant-page')] : phase === 1
      ? [product(archivedId, [variant('9876543210127', 'REMOVIDA', '55.00', 1)], null)] : [];
    const more = first && phase < 3;
    return Response.json({ data: { shop: store, products: {
      nodes, pageInfo: { hasNextPage: more, endCursor: more ? 'product-page' : null }
    } } });
  };

  const { app, credentials } = buildApp({
    db, credentialKey: '2'.repeat(64), adminToken: 'a'.repeat(40), shopifyTransport: transport
  });
  try {
    const fixture = async (tag: string, role: 'writer' | 'reader' = 'writer') => {
      const merchant = await db.merchant.create({ data: {
        tenantId: 'tenant-' + tag, nome: tag, razao_social: tag, email: tag + '@example.invalid',
        consumer_key: tag, consumer_secretHash: 'fixture'
      } });
      const operator = await db.operator.create({ data: {
        displayName: tag, tokenHash: hashToken(newPortalToken()), oidcIssuer: 'https://id.example.invalid',
        oidcSubject: tag, grants: { create: { merchantId: merchant.id, role } }
      } });
      const cookie = (await createPortalSession(db, operator.id, 'shops')).split(';')[0];
      return { merchant, headers: { cookie } };
    };
    const a = await fixture('Loja A');
    const b = await fixture('Loja B');
    const readOnly = await fixture('Leitura', 'reader');
    const integration = await db.integration.create({ data: {
      merchantId: a.merchant.id, tenantId: a.merchant.tenantId!, storeUrl: 'https://' + shop,
      tokenHash: hashToken(newPortalToken()), encryptedSecret: '', platform: 'shopify'
    } });
    await db.shopifyConnection.create({ data: {
      shop, integrationId: integration.id, accessExpiresAt: new Date(0), refreshExpiresAt: new Date(Date.now() + 120_000),
      tokenBundle: credentials.sealShopifyTokens(integration.id, JSON.stringify({
        accessToken: 'first-access', refreshToken: 'first-refresh'
      }))
    } });
    const endpoint = (merchantId: number) => '/api/portal/shops/stores/' + merchantId;
    const sync = (merchantId = a.merchant.id, headers = a.headers) => app.inject({
      method: 'POST', url: endpoint(merchantId) + '/shopify/sync', headers, payload: { integrationId: integration.id }
    });
    const offers = () => db.catalogItem.findMany({ where: { integrationId: integration.id }, orderBy: { sourceId: 'asc' } });
    const search = async (sku: string) => (await app.inject('/api/storefront/offers?q=' + sku)).json().items;

    assert.equal((await sync(a.merchant.id, b.headers)).statusCode, 403);
    assert.equal((await sync(b.merchant.id, b.headers)).statusCode, 404);
    assert.equal((await sync(readOnly.merchant.id, readOnly.headers)).statusCode, 403);
    assert.equal(attempts, 0);
    const first = await sync();
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual(first.json(), { inProgress: true, processed: 0 });
    assert.equal(rotations, 1);
    assert.equal((await offers()).length, 0);
    assert.deepEqual((await sync()).json(), { inProgress: true, processed: 1 });
    assert.equal((await offers()).length, 0);
    const finish = await sync();
    assert.equal(finish.statusCode, 200, finish.body);
    assert.deepEqual(finish.json(), { inProgress: false, processed: 2 });
    const [live, obsolete] = await offers();
    assert.equal(live.storefrontCurrency, null);
    assert.equal(await db.catalogEmbedding.count({ where: { integrationId: integration.id, deleted: false } }), 2);
    assert.equal(await db.managedCatalogStage.count({ where: { integrationId: integration.id } }), 0);
    assert.equal((await search('CAMERA-AZUL')).length, 0);
    for (const item of [live, obsolete]) {
      const publication = await app.inject({
        method: 'PUT', url: endpoint(a.merchant.id) + '/catalog/' + item.id + '/publication',
        headers: a.headers, payload: { currency: 'BRL', revision: String(item.revision) }
      });
      assert.equal(publication.statusCode, 204, publication.body);
    }
    const [blue] = await search('CAMERA-AZUL');
    assert.equal(blue.priceCents, 12000);
    assert.equal(blue.inStock, true);
    const [black] = await search('CAMERA-PRETA');
    assert.equal(black.inStock, false);
    assert.notEqual(blue.variantId, black.variantId);
    assert.equal((await search('REMOVIDA')).length, 1);

    phase = 2;
    assert.equal((await sync()).json().inProgress, true);
    assert.equal((await sync()).statusCode, 429);
    assert.equal((await search('CAMERA-AZUL'))[0].priceCents, 12000);
    assert.equal((await search('REMOVIDA')).length, 1);
    assert.equal((await sync()).json().inProgress, true);
    assert.equal((await search('CAMERA-AZUL'))[0].priceCents, 12000);
    assert.deepEqual((await sync()).json(), { inProgress: false, processed: 1 });
    const [cheaper] = await search('CAMERA-AZUL');
    assert.equal(cheaper.offerId, blue.offerId);
    assert.equal(cheaper.variantId, blue.variantId);
    assert.notEqual(cheaper.revision, blue.revision);
    assert.equal(cheaper.priceCents, 11000);
    assert.equal((await search('REMOVIDA')).length, 0);
    assert.equal((await offers())[1].deleted, true);
    assert.equal(await db.catalogEmbedding.count({ where: { integrationId: integration.id, deleted: true } }), 1);
    const health = await app.inject({ url: endpoint(a.merchant.id) + '/health', headers: a.headers });
    assert.ok(health.json().integrations[0].shopify_catalog.lastSyncAt);

    phase = 3;
    assert.deepEqual((await sync()).json(), { inProgress: false, processed: 1 });
    assert.equal((await search('CAMERA-AZUL'))[0].revision, cheaper.revision);
    phase = 4;
    assert.equal((await sync()).json().error, 'shopify_catalog_currency_unsupported');
    assert.equal((await search('CAMERA-AZUL'))[0].priceCents, 11000);
    assert.equal((await db.shopifyConnection.findUniqueOrThrow({ where: { shop } })).syncState, null);
    assert.equal(rotations, 1);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await app.close();
    await dispose();
  }
});
