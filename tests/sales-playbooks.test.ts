import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('playbooks publish and restore customer answers independently for each seller of a SKU', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app, credentials, tenantAccess } = buildApp({
    db, credentialKey: '1'.repeat(64), adminToken: 'a'.repeat(40)
  });
  try {
    async function store(name: string) {
      const merchant = await db.merchant.create({ data: {
        nome: name, razao_social: name, email: name + '@example.invalid',
        consumer_key: 'unused', consumer_secretHash: 'unused'
      } });
      const url = `https://${name}.example`;
      const issued = await credentials.issueCode(name, merchant.id, url);
      const integration = await credentials.exchange(issued.code, url);
      const offer = await db.catalogItem.create({ data: {
        integrationId: integration.integration_id,
        sourceId: 1,
        revision: 1,
        snapshot: JSON.stringify({ sku: 'SAME-SKU', name: 'Tênis', price: '10.00' })
      } });
      const { token } = await tenantAccess.provision({
        display_name: name, grants: [{ merchant_id: merchant.id, role: 'writer' }]
      });
      return { merchant, token, offer, integration, path: `/v1/operator/stores/${merchant.id}/playbook` };
    }
    const a = await store('loja-a');
    const b = await store('loja-b');
    const question = 'O tênis serve para CORRIDA?';
    const rules = (answer: string) => [{ keywords: ['corrida'], answer }];
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });
    const save = (target: typeof a, revision: number, answer: string) => app.inject({
      method: 'PUT', url: target.path, headers: auth(target.token),
      payload: { revision, training: 'Manual interno confidencial', rules: rules(answer) }
    });
    const publish = (target: typeof a, revision: number, action = 'publish') => app.inject({
      method: 'POST', url: target.path + '/publication', headers: auth(target.token), payload: { revision, action }
    });
    const ask = (target: typeof a, message = question) => app.inject({
      method: 'POST', url: `/api/offers/${target.offer.id}/sales-answer`, payload: { question: message }
    });
    assert.equal((await app.inject({ url: b.path, headers: auth(a.token) })).statusCode, 403);
    assert.equal((await save(a, 0, 'Orientação A')).statusCode, 200);
    assert.equal((await save(a, 0, 'Rascunho concorrente')).statusCode, 409);
    assert.equal((await ask(a)).json().answer, null);
    const preview = await app.inject({
      method: 'POST', url: a.path + '/preview', headers: auth(a.token),
      payload: { productId: a.offer.id, question, rules: rules('Rascunho local') }
    });
    assert.deepEqual(preview.json(), { seller: 'loja-a', answer: 'Rascunho local' });
    assert.equal(preview.headers['cache-control'], 'no-store');
    assert.equal((await ask(a)).json().answer, null);
    assert.equal((await app.inject({
      method: 'POST', url: a.path + '/preview', headers: auth(a.token),
      payload: { productId: b.offer.id, question, rules: rules('Rascunho') }
    })).statusCode, 404);
    assert.equal((await publish(a, 1)).statusCode, 200);
    assert.equal((await save(b, 0, 'Orientação B')).statusCode, 200);
    assert.equal((await publish(b, 1)).statusCode, 200);
    assert.deepEqual((await ask(a)).json(), { seller: 'loja-a', answer: 'Orientação A', playbookVersion: 2 });
    assert.equal((await ask(b)).json().answer, 'Orientação B');
    assert.equal((await ask(a, 'Tem garantia?')).json().answer, null);
    assert.equal((await save(a, 2, 'Orientação atualizada')).statusCode, 200);
    assert.equal((await ask(a)).json().answer, 'Orientação A');
    assert.equal((await publish(a, 3)).statusCode, 200);
    assert.equal((await ask(a)).json().answer, 'Orientação atualizada');
    assert.equal((await publish(a, 4, 'restore')).statusCode, 200);
    assert.equal((await ask(a)).json().answer, 'Orientação A');
    assert.equal((await publish(a, 5, 'unpublish')).statusCode, 200);
    assert.equal((await ask(a)).json().answer, null);
    await db.integration.update({ where: { id: b.integration.integration_id }, data: { revokedAt: new Date() } });
    assert.equal((await ask(b)).statusCode, 404);
  } finally {
    await app.close();
    await dispose();
  }
});
