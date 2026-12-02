import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createPortalSession, newPortalToken } from '../src/security/portal-session';
import { createMigratedTestDb } from './helpers/test-database';

test('Shopify OAuth is bound to a store writer and the browser session, with revocable encrypted credentials', async () => {
  const secret = 'shopify-test-client-secret';
  const settings = {
    BOOPAY_PORTAL_ORIGIN: 'https://portal.example.invalid',
    BOOPAY_SHOPIFY_CLIENT_ID: 'shopify-test-client',
    BOOPAY_SHOPIFY_CLIENT_SECRET: secret
  };
  const previous = Object.fromEntries(Object.keys(settings).map(name => [name, process.env[name]]));
  const { db, dispose } = await createMigratedTestDb();
  Object.assign(process.env, settings);
  let exchanges = 0;
  const shopifyTransport: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://loja-a.myshopify.com/admin/oauth/access_token');
    assert.equal(init?.redirect, 'error');
    const form = new URLSearchParams(String(init?.body));
    assert.equal(form.get('client_secret'), secret);
    assert.equal(form.get('expiring'), '1');
    assert.equal(form.get('code'), 'authorized-code');
    exchanges++;
    return Response.json({ access_token: 'private-access-token', refresh_token: 'private-refresh-token',
      scope: 'read_products,read_inventory', expires_in: 3600, refresh_token_expires_in: 7_776_000 });
  };
  const { app, credentials } = buildApp({
    db, credentialKey: '1'.repeat(64), adminToken: 'x'.repeat(40), shopifyTransport
  });
  try {
    const identity = async (name: string, tenantId: string, role: 'reader' | 'writer') => {
      const store = await db.merchant.create({ data: {
        tenantId, nome: name, razao_social: name, email: name + '@example.invalid',
        consumer_key: name, consumer_secretHash: 'fixture'
      } });
      const operator = await db.operator.create({ data: {
        displayName: name, tokenHash: hashToken(newPortalToken()), oidcIssuer: 'https://identity.example.invalid',
        oidcSubject: name, grants: { create: { merchantId: store.id, role } }
      } });
      const session = await createPortalSession(db, operator.id, 'shops');
      return { store, operator, headers: { cookie: session.split(';')[0] } };
    };
    const a = await identity('LojaA', 'tenant-a', 'writer');
    const b = await identity('LojaB', 'tenant-b', 'writer');
    const reader = await identity('Leitor', 'tenant-reader', 'reader');
    const demo = await identity('Demo', 'demo-tenant', 'writer');
    const shop = 'loja-a.myshopify.com';
    const base = (id: number) => '/api/portal/shops/stores/' + id;
    const start = (id: number, headers: Record<string, string>, value = shop) => app.inject({
      method: 'POST', url: base(id) + '/shopify/authorize', payload: { shop: value }, headers
    });
    assert.equal((await start(a.store.id, {})).statusCode, 401);
    assert.equal((await start(a.store.id, b.headers)).statusCode, 403);
    assert.equal((await start(reader.store.id, reader.headers)).statusCode, 403);
    assert.equal((await start(demo.store.id, demo.headers)).statusCode, 403);
    assert.equal((await start(a.store.id, { ...a.headers, origin: 'https://external.invalid' })).statusCode, 403);
    assert.equal((await start(a.store.id, a.headers, 'loja-a.myshopify.com.external.invalid')).statusCode, 400);

    const begin = await start(a.store.id, a.headers);
    assert.equal(begin.statusCode, 200, begin.body);
    const authorization = new URL(begin.json().url);
    assert.equal(authorization.origin, 'https://' + shop);
    assert.equal(authorization.searchParams.get('redirect_uri'),
      settings.BOOPAY_PORTAL_ORIGIN + '/api/portal/shops/shopify/callback');
    assert.equal(authorization.searchParams.get('scope'), 'read_products,read_inventory');
    const state = authorization.searchParams.get('state')!;
    const competingStart = await start(b.store.id, b.headers);
    assert.equal(competingStart.statusCode, 200);
    const competingState = new URL(competingStart.json().url).searchParams.get('state')!;
    assert.equal(await db.shopifyAuthorization.count({ where: { stateHash: hashToken(state) } }), 1);
    const signedCallback = (override: Record<string, string> = {}) => {
      const values = { code: 'authorized-code', host: 'syntheticHost', shop, state,
        timestamp: String(Math.floor(Date.now() / 1000)), ...override };
      const canonical = Object.entries(values).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => key + '=' + value).join('&');
      const hmac = createHmac('sha256', secret).update(canonical).digest('hex');
      return '/api/portal/shops/shopify/callback?' + new URLSearchParams({ ...values, hmac });
    };
    const callback = signedCallback();
    assert.equal((await app.inject({ url: callback, headers: b.headers })).statusCode, 401);
    const otherSession = await createPortalSession(db, a.operator.id, 'shops');
    assert.equal((await app.inject({ url: callback, headers: { cookie: otherSession.split(';')[0] } })).statusCode, 401);
    assert.equal((await app.inject({ url: callback + '&shop=' + shop, headers: a.headers })).statusCode, 400);
    assert.equal((await app.inject({ url: callback.replace('authorized-code', 'other-code'), headers: a.headers })).statusCode, 401);
    assert.equal((await app.inject({ url: signedCallback({ timestamp: '1' }), headers: a.headers })).statusCode, 400);
    assert.equal((await app.inject({ url: signedCallback({ shop: 'loja-b.myshopify.com' }), headers: a.headers })).statusCode, 401);
    assert.equal(exchanges, 0);

    const concurrent = await Promise.all(Array.from({ length: 2 }, () => app.inject({ url: callback, headers: a.headers })));
    const result = concurrent.find(response => response.statusCode === 303)!;
    assert.ok(result, concurrent.map(response => response.body).join(' / '));
    assert.equal(concurrent.filter(response => [401, 409].includes(response.statusCode)).length, 1);
    assert.equal(result.statusCode, 303, result.body);
    assert.equal(result.headers.location, '/shops?shopify=connected');
    assert.equal(result.headers['referrer-policy'], 'no-referrer');
    assert.equal((await app.inject({ url: callback, headers: a.headers })).statusCode, 401);
    assert.equal((await app.inject({ url: signedCallback({ state: competingState }), headers: b.headers })).statusCode, 409);
    assert.equal((await start(b.store.id, b.headers)).statusCode, 409);
    assert.equal(exchanges, 1);
    const connection = await db.shopifyConnection.findUniqueOrThrow({ where: { shop }, include: { integration: true } });
    assert.equal(connection.integration.merchantId, a.store.id);
    assert.equal(connection.integration.tenantId, 'tenant-a');
    assert.equal(connection.integration.platform, 'shopify');
    assert.equal(connection.tokenBundle.includes('private-'), false);
    assert.deepEqual(JSON.parse(credentials.openShopifyTokens(connection.integrationId, connection.tokenBundle)), {
      accessToken: 'private-access-token', refreshToken: 'private-refresh-token'
    });
    assert.throws(() => credentials.openShopifyTokens('different-connection', connection.tokenBundle));
    const health = await app.inject({ url: base(a.store.id) + '/health', headers: a.headers });
    assert.equal(health.json().integrations[0].platform, 'shopify');
    assert.equal(health.json().integrations[0].php, undefined);
    assert.equal(health.body.includes('private-'), false);
    const enableCheckout = (id: number, headers: Record<string, string>) => app.inject({
      method: 'PUT', url: base(id) + '/external-checkout', headers,
      payload: { integration_id: connection.integrationId, enabled: true }
    });
    assert.equal((await enableCheckout(b.store.id, b.headers)).statusCode, 404);
    assert.equal((await enableCheckout(a.store.id, a.headers)).statusCode, 204);
    const disconnect = (id: number, headers: Record<string, string>) => app.inject({
      method: 'POST', url: base(id) + '/shopify/disconnect', headers, payload: { integrationId: connection.integrationId }
    });
    const offer = await db.catalogItem.create({ data: {
      integrationId: connection.integrationId, sourceId: 1, revision: 1n, snapshot: '{}', storefrontCurrency: 'BRL'
    } });
    assert.equal((await disconnect(b.store.id, b.headers)).statusCode, 404);
    assert.equal((await disconnect(a.store.id, a.headers)).statusCode, 204);
    const disconnected = await db.shopifyConnection.findUniqueOrThrow({ where: { shop }, include: { integration: true } });
    assert.ok(disconnected.integration.revokedAt);
    assert.equal(disconnected.integration.externalCheckoutEnabled, false);
    assert.equal(disconnected.tokenBundle, '');
    assert.equal((await db.catalogItem.findUniqueOrThrow({ where: { id: offer.id } })).storefrontCurrency, null);
    assert.deepEqual((await db.portalAudit.findMany({ orderBy: { createdAt: 'asc' } })).map(entry => entry.action),
      ['shopify:connected', 'external-checkout:enabled:' + connection.integrationId, 'shopify:disconnected']);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await app.close();
    await dispose();
  }
});
