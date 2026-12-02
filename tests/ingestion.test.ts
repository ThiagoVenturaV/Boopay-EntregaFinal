import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app';
import { storeEventSchema } from '../src/http/catalog-contract';
import { signRequest } from '../src/security/signed-request';
import { createMigratedTestDb } from './helpers/test-database';

test('contrato de eventos exige taxonomia, campos e consentimento', () => {
  const event = { version: 1, event_id: randomUUID(), kind: 'view', session_hash: 'a'.repeat(64),
    product_id: 1, occurred_at: new Date().toISOString(), consent: true };
  assert.equal(storeEventSchema.safeParse(event).success, true);
  assert.equal(storeEventSchema.safeParse({ ...event, kind: 'purchase' }).success, false);
  assert.equal(storeEventSchema.safeParse({ ...event, consent: false }).success, false);
  assert.equal(storeEventSchema.safeParse({ ...event, session_hash: undefined }).success, false);
  assert.equal(storeEventSchema.safeParse({ ...event, product_id: 2_147_483_648 }).success, false);
  assert.equal(storeEventSchema.safeParse({ ...event, email: 'person@example.invalid' }).success, false);
});

test('catálogo transacional: ordem, tombstone, variações, concorrência, tenants e eventos', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app, credentials, tenantAccess } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: 'a'.repeat(40) });
  try {
    const merchant = await db.merchant.create({ data: { nome: 'Sintética', razao_social: 'Fixture',
      email: 'fixture@example.invalid', consumer_key: 'fixture', consumer_secretHash: 'fixture' } });
    const identity = await credentials.exchange((await credentials.issueCode('tenant-a', merchant.id, 'https://store.example')).code, 'https://store.example');
    const send = async (path: string, input: unknown, who = identity) => {
      const payload = JSON.stringify(input), timestamp = String(Math.floor(Date.now() / 1000)), nonce = randomBytes(16).toString('hex');
      return app.inject({ method: 'POST', url: path, payload, headers: { 'content-type': 'application/json',
        authorization: 'Bearer ' + who.token, 'x-boopay-tenant': who.tenant_id, 'x-boopay-integration': who.integration_id,
        'x-boopay-timestamp': timestamp, 'x-boopay-nonce': nonce,
        'x-boopay-signature': signRequest(who.signing_secret, 'POST', path, timestamp, nonce, Buffer.from(payload)) } });
    };
    const product = { action: 'upsert', source_id: 1, revision: 1, sku: '', name: 'Teste', type: 'variable',
      price: '10.50', stock: null, in_stock: true, url: 'https://store.example/product/1', images: [], variations: [
        { source_id: 2, sku: '', price: '11', stock: 2, in_stock: true, attributes: { cor: 'azul' } }] };
    const batch = (items: unknown[]) => ({ version: 1, event_id: randomUUID(), merchant_id: merchant.id, items });
    const sync = (input: unknown, who = identity) => send('/v1/admin/catalog/sync', input, who);
    const first = batch([product]);
    assert.equal((await sync(first)).statusCode, 200);
    assert.equal((await sync(first)).json().duplicate, true);
    assert.equal((await sync({ ...first, items: [] })).statusCode, 409);
    const concurrent = batch([{ ...product, revision: 2, variations: [] }]);
    const responses = await Promise.all([sync(concurrent), sync(concurrent)]);
    assert.ok(responses.every(r => r.statusCode === 200));
    assert.equal((await db.catalogItem.count()), 1);
    assert.deepEqual(JSON.parse((await db.catalogItem.findFirstOrThrow()).snapshot).variations, []);
    assert.equal((await sync(batch([{ action: 'delete', source_id: 1, revision: 4 }]))).statusCode, 200);
    assert.equal((await sync(batch([{ ...product, revision: 3 }]))).json().ignored, 1);
    assert.equal((await db.catalogItem.findFirstOrThrow()).deleted, true);
    const count = await db.catalogReceipt.count();
    assert.equal((await sync(batch([{ ...product, source_id: 3 }, { ...product, source_id: 4, price: '-1' }]))).statusCode, 400);
    assert.equal(await db.catalogItem.count({ where: { sourceId: 3 } }), 0);
    assert.equal(await db.catalogReceipt.count(), count);
    const secondMerchant = await db.merchant.create({ data: { nome: 'Outra loja', razao_social: 'Fixture',
      email: 'other@example.invalid', consumer_key: 'fixture', consumer_secretHash: 'fixture' } });
    const second = await credentials.exchange((await credentials.issueCode('tenant-b', secondMerchant.id, 'https://other.example')).code, 'https://other.example');
    assert.equal((await sync({ ...batch([product]), merchant_id: secondMerchant.id }, second)).statusCode, 200);
    assert.equal(await db.catalogItem.count(), 2);
    const event = { version: 1, event_id: randomUUID(), kind: 'view', session_hash: 'a'.repeat(64),
      product_id: 1, occurred_at: new Date().toISOString(), consent: true };
    assert.equal((await send('/v1/events', event)).statusCode, 200);
    assert.equal((await send('/v1/events', event)).json().duplicate, true);
    const sameBody = await send('/v1/events', { ...event, event_id: randomUUID() });
    assert.equal(sameBody.statusCode, 200);
    assert.equal(sameBody.json().duplicate, true);
    const conflictingId = await send('/v1/events', { ...event, kind: 'add_to_cart' });
    assert.equal(conflictingId.statusCode, 409);
    assert.deepEqual(conflictingId.json(), { error: 'event_id_conflict' });
    const withPii = await send('/v1/events', { ...event, email: 'personal@example.invalid' });
    assert.equal(withPii.statusCode, 400);
    assert.deepEqual(withPii.json(), { error: 'invalid_payload' });
    const withoutConsent = await send('/v1/events', { ...event, consent: false });
    assert.equal(withoutConsent.statusCode, 400);
    assert.deepEqual(withoutConsent.json(), { error: 'invalid_payload' });
    const unsupportedKind = await send('/v1/events', { ...event, kind: 'purchase' });
    assert.equal(unsupportedKind.statusCode, 400);
    assert.deepEqual(unsupportedKind.json(), { error: 'invalid_payload' });
    assert.equal((await send('/v1/events', { ...event, product_id: 2_147_483_648 })).statusCode, 400);
    const missingRequired = { ...event };
    delete (missingRequired as { session_hash?: string }).session_hash;
    assert.equal((await send('/v1/events', missingRequired)).json().error, 'invalid_payload');
    assert.equal(await db.storeEvent.count({ where: { integrationId: identity.integration_id } }), 1);
    const publicHealth = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(publicHealth.statusCode, 200);
    assert.deepEqual(publicHealth.json(), { status: 'ok', api: 'Boopay API' });
    assert.equal((await app.inject({ method: 'POST', url: '/v1/integrations/health', payload: {} })).statusCode, 401);
    const health = (await send('/v1/integrations/health', {})).json();
    assert.equal(health.catalog_count, 0);
    assert.equal(health.event_count, 1);
    assert.equal(health.last_event.eventId, event.event_id);
    assert.equal(health.php, undefined);
    assert.equal((await send('/v1/integrations/health', { php_version: '8.3' })).statusCode, 400);
    const reviewed = (await send('/v1/integrations/health', { php_version: '8.3.35' })).json();
    assert.equal(reviewed.php.status, 'review_patch');
    assert.equal(reviewed.php.minimum_patch, '8.3.37');
    const updated = (await send('/v1/integrations/health', { php_version: '8.3.37' })).json();
    assert.equal(updated.php.status, 'meets_baseline');
    assert.equal((await send('/v1/events', event, second)).json().duplicate, false);
    const otherHealth = (await send('/v1/integrations/health', {}, second)).json();
    assert.equal(otherHealth.event_count, 1);
    assert.equal(otherHealth.last_event.eventId, event.event_id);
    assert.equal((await db.integration.findUniqueOrThrow({ where: { id: identity.integration_id } })).phpVersion, '8.3.37');
    assert.equal((await db.integration.findUniqueOrThrow({ where: { id: second.integration_id } })).phpVersion, null);
    const operator = await tenantAccess.provision({ display_name: 'Leitor QA',
      grants: [{ merchant_id: merchant.id, role: 'reader' }] });
    const operatorHealth = (id: number) => app.inject({
      url: `/v1/operator/stores/${id}/health`, headers: { authorization: `Bearer ${operator.token}` }
    });
    assert.equal((await operatorHealth(merchant.id)).json().integrations[0].php.version, '8.3.37');
    assert.equal((await operatorHealth(secondMerchant.id)).statusCode, 403);
    assert.equal(await db.storeEvent.count({ where: { integrationId: second.integration_id } }), 1);
    await credentials.revoke(identity.token);
    assert.equal((await send('/v1/events', event)).statusCode, 401);
  } finally {
    try {
      await app.close();
    } finally {
      await dispose();
    }
  }
});
