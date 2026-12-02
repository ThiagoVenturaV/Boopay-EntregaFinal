import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app';

test('Swagger publica o contrato da vitrine e seus arquivos pelo prefixo da API', async () => {
  const db = new PrismaClient();
  const { app } = buildApp({ db, credentialKey: '3'.repeat(64), adminToken: 'a'.repeat(40) });
  try {
    const spec = await app.inject('/api/docs/json');
    assert.equal(spec.statusCode, 200, spec.body);
    const document = spec.json();
    assert.equal(document.openapi, '3.0.3');
    assert.equal(document.servers[0].url, '/');
    assert.ok(document.paths['/api/storefront/offers'].get);
    assert.ok(document.paths['/api/storefront/protocols/{protocol}/checkout/{id}/complete'].post);
    assert.equal(Object.keys(document.paths).some(path =>
      path.startsWith('/v1/') || path.startsWith('/api/portal/')), false);
    const ui = await app.inject('/api/docs/');
    assert.equal(ui.statusCode, 200);
    assert.match(ui.body, /swagger-ui-bundle\.js/);
    const asset = await app.inject('/api/docs/static/swagger-ui-bundle.js');
    assert.equal(asset.statusCode, 200);
    assert.match(String(asset.headers['content-type']), /javascript/);
    assert.equal((await app.inject('/api/docs/api-documentation.ts')).statusCode, 404);
  } finally {
    await app.close();
    await db.$disconnect();
  }
});
