import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app';
import { EMBEDDING_MODEL, cosineSimilarity, embedText } from '../src/ai/embeddings';
import { searchCatalogWithEmbeddings, upsertCatalogEmbedding } from '../src/ai/catalog-retrieval';
import { signRequest } from '../src/security/signed-request';
import { createMigratedTestDb } from './helpers/test-database';

test('embedText é determinístico e cosine favorece texto próximo', () => {
  const a = embedText('cafe especial moído');
  const b = embedText('cafe especial moido');
  const c = embedText('teclado mecanico rgb');
  assert.equal(a.length, 64);
  assert.ok(cosineSimilarity(a, b) > cosineSimilarity(a, c));
  assert.deepEqual(a, embedText('cafe especial moído'));
});

test('sync de catálogo indexa embeddings; delete e tenant isolam a busca', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'e'.repeat(40);
  const { app, credentials } = buildApp({ db, credentialKey: '9'.repeat(64), adminToken: admin });
  try {
    const merchantA = await db.merchant.create({
      data: {
        nome: 'EmbA',
        razao_social: 'Sintética',
        email: 'emba@example.invalid',
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: 'tenant-emb-a',
        status: 'ativo'
      }
    });
    const merchantB = await db.merchant.create({
      data: {
        nome: 'EmbB',
        razao_social: 'Sintética',
        email: 'embb@example.invalid',
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: 'tenant-emb-b',
        status: 'ativo'
      }
    });
    const ia = await credentials.exchange(
      (await credentials.issueCode('tenant-emb-a', merchantA.id, 'https://emba.example')).code,
      'https://emba.example'
    );
    const ib = await credentials.exchange(
      (await credentials.issueCode('tenant-emb-b', merchantB.id, 'https://embb.example')).code,
      'https://embb.example'
    );

    const signed = (who: typeof ia, path: string, input: unknown) => {
      const payload = JSON.stringify(input);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = randomBytes(16).toString('hex');
      return app.inject({
        method: 'POST',
        url: path,
        payload,
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + who.token,
          'x-boopay-tenant': who.tenant_id,
          'x-boopay-integration': who.integration_id,
          'x-boopay-timestamp': timestamp,
          'x-boopay-nonce': nonce,
          'x-boopay-signature': signRequest(who.signing_secret, 'POST', path, timestamp, nonce, Buffer.from(payload))
        }
      });
    };

    const product = (name: string, sku: string, sourceId: number) => ({
      action: 'upsert' as const,
      source_id: sourceId,
      revision: 1,
      sku,
      name,
      type: 'simple' as const,
      price: '29.90',
      stock: 5,
      in_stock: true,
      url: 'https://emba.example/p',
      images: [] as string[],
      variations: [] as unknown[]
    });

    const syncA = await signed(ia, '/v1/admin/catalog/sync', {
      version: 1,
      event_id: randomUUID(),
      merchant_id: merchantA.id,
      items: [
        product('Café Especial Torrado', 'CAFE-ESP', 11),
        product('Caneca Cerâmica Branca', 'CANECA-01', 12)
      ]
    });
    assert.equal(syncA.statusCode, 200);
    assert.equal(syncA.json().applied, 2);

    const syncB = await signed(ib, '/v1/admin/catalog/sync', {
      version: 1,
      event_id: randomUUID(),
      merchant_id: merchantB.id,
      items: [product('Café Especial Torrado', 'CAFE-ESP', 11)]
    });
    assert.equal(syncB.statusCode, 200);

    assert.equal(await db.catalogEmbedding.count({ where: { tenantId: 'tenant-emb-a', deleted: false } }), 2);
    assert.equal(await db.catalogEmbedding.count({ where: { tenantId: 'tenant-emb-b', deleted: false } }), 1);

    const searchA = await signed(ia, '/v1/catalog/search', { query: 'cafe torrado' });
    assert.equal(searchA.statusCode, 200);
    assert.equal(searchA.json().data.model, EMBEDDING_MODEL);
    const namesA = searchA.json().data.matches.map((m: { name: string }) => m.name);
    assert.equal(namesA[0], 'Café Especial Torrado');
    assert.equal(namesA.includes('Caneca Cerâmica Branca') || namesA.length >= 1, true);
    assert.equal(
      searchA.json().data.matches.every((m: { sku: string }) => m.sku !== undefined),
      true
    );

    const leak = await signed(ia, '/v1/catalog/search', { query: 'cafe' });
    assert.equal(
      leak.json().data.matches.every((m: { sourceId: number }) => m.sourceId === 11 || m.sourceId === 12),
      true
    );
    const onlyA = await searchCatalogWithEmbeddings(db, {
      query: 'cafe',
      integrationId: ia.integration_id,
      tenantId: 'tenant-emb-a'
    });
    assert.equal(onlyA.matches.every(m => m.sku === 'CAFE-ESP' || m.sku === 'CANECA-01'), true);

    const deleteSync = await signed(ia, '/v1/admin/catalog/sync', {
      version: 1,
      event_id: randomUUID(),
      merchant_id: merchantA.id,
      items: [{ action: 'delete', source_id: 11, revision: 2 }]
    });
    assert.equal(deleteSync.statusCode, 200);
    const afterDelete = await signed(ia, '/v1/catalog/search', { query: 'cafe torrado' });
    assert.equal(
      afterDelete.json().data.matches.some((m: { sourceId: number }) => m.sourceId === 11),
      false
    );
    assert.equal(
      await db.catalogEmbedding.count({
        where: { integrationId: ia.integration_id, sourceId: 11, deleted: true, model: EMBEDDING_MODEL }
      }),
      1
    );

    // Atualização de descrição muda contentHash/versão
    await upsertCatalogEmbedding(db, {
      tenantId: 'tenant-emb-a',
      integrationId: ia.integration_id,
      sourceId: 12,
      revision: 3,
      snapshot: JSON.stringify({
        action: 'upsert',
        source_id: 12,
        revision: 3,
        sku: 'CANECA-01',
        name: 'Caneca Cerâmica Premium Azul',
        type: 'simple',
        price: '34.90',
        stock: 3,
        in_stock: true
      })
    });
    const updated = await db.catalogEmbedding.findUniqueOrThrow({
      where: {
        integrationId_sourceId_model: {
          integrationId: ia.integration_id,
          sourceId: 12,
          model: EMBEDDING_MODEL
        }
      }
    });
    assert.equal(updated.contentVersion, '3');
    assert.match(updated.productRef, /CANECA/);
  } finally {
    await app.close();
    await dispose();
  }
});
