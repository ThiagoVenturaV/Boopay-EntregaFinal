import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('estado operacional exige o token de admin e não chama o Firestore sem credencial', async () => {
  const previousCredentials = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const previousEmulator = process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.FIRESTORE_EMULATOR_HOST;
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'd'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '4'.repeat(64), adminToken: admin });
  try {
    const anonymous = await app.inject({
      method: 'POST',
      url: '/v1/admin/operational/state',
      payload: { storeId: 'loja-demo', note: 'não gravar' }
    });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.json().error, 'missing_credentials');

    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/admin/operational/state',
      headers: { authorization: `Bearer ${'e'.repeat(40)}` },
      payload: { storeId: 'loja-demo' }
    });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.json().error, 'invalid_admin_credentials');

    const missingStore = await app.inject({
      method: 'POST',
      url: '/v1/admin/operational/state',
      headers: { authorization: `Bearer ${admin}` },
      payload: {}
    });
    assert.equal(missingStore.statusCode, 400);
    assert.equal(missingStore.json().error, 'store_id_required');

    const unavailable = await app.inject({
      method: 'POST',
      url: '/v1/admin/operational/state',
      headers: { authorization: `Bearer ${admin}` },
      payload: { storeId: 'loja-demo', note: 'sandbox' }
    });
    assert.equal(unavailable.statusCode, 503);
    assert.equal(unavailable.json().error, 'operational_state_unavailable');
    assert.equal(JSON.stringify(unavailable.json()).includes('Firebase'), false);
  } finally {
    if (previousCredentials === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    else process.env.GOOGLE_APPLICATION_CREDENTIALS = previousCredentials;
    if (previousEmulator === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
    else process.env.FIRESTORE_EMULATOR_HOST = previousEmulator;
    await app.close();
    await dispose();
  }
});
