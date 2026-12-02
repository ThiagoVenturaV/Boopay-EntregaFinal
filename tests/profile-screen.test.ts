import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('tela de perfil: leitura parcial, RFM da própria loja e exclusão', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'a'.repeat(40);
  const { app } = buildApp({ db, credentialKey: '1'.repeat(64), adminToken: admin });

  try {
    const merchant = async (name: string, tenantId: string) => db.merchant.create({
      data: {
        nome: name,
        razao_social: 'Sintética',
        email: `${name}@example.invalid`,
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId,
        status: 'ativo'
      }
    });
    const demo = await merchant('demo', 'demo-tenant');
    const other = await merchant('outra', 'outra-loja');
    const provision = async (name: string, merchantId: number, role: 'reader' | 'writer') => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/admin/operators',
        headers: { authorization: `Bearer ${admin}` },
        payload: { display_name: name, grants: [{ merchant_id: merchantId, role }] }
      });
      assert.equal(response.statusCode, 200);
      return response.json().token as string;
    };
    const writer = await provision('Escritor demo', demo.id, 'writer');
    const reader = await provision('Leitor demo', demo.id, 'reader');
    const outsider = await provision('Outra loja', other.id, 'writer');
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo', cep: '01310-100' }
    });
    assert.equal(conversation.statusCode, 200);
    const conversationId = conversation.json().conversationId as string;

    const anonymous = await app.inject({ method: 'GET', url: `/api/profile/${conversationId}` });
    assert.equal(anonymous.statusCode, 401);
    const forbidden = await app.inject({
      method: 'GET',
      url: `/api/profile/${conversationId}`,
      headers: auth(outsider)
    });
    assert.equal(forbidden.statusCode, 403);
    const anonymousErase = await app.inject({ method: 'POST', url: `/api/profile/${conversationId}/erase` });
    assert.equal(anonymousErase.statusCode, 401);

    const empty = await app.inject({
      method: 'GET',
      url: `/api/profile/${conversationId}`,
      headers: auth(reader)
    });
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.json().status, 'partial');
    assert.equal(empty.json().identity.email, null);
    assert.equal(empty.json().interests, null);
    assert.equal(empty.json().embeddings, null);

    // Consent must update the canonical profile already created by the read.
    const consent = await app.inject({
      method: 'POST',
      url: `/v1/operator/stores/${demo.id}/cdp/profiles/${conversationId}/consent`,
      headers: auth(writer),
      payload: {
        profiling: true, analytics: false, marketing: false,
        policyVersion: 'test-v1', evidenceRef: 'synthetic-consent'
      }
    });
    assert.equal(consent.statusCode, 200);
    const attributes = await app.inject({
      method: 'POST',
      url: `/v1/operator/stores/${demo.id}/cdp/events`,
      headers: auth(writer),
      payload: {
        eventId: 'profile-screen-contact', conversationId,
        source: 'checkout', kind: 'attributes', occurredAt: new Date().toISOString(),
        attributes: { email: 'ana@example.invalid' }
      }
    });
    assert.equal(attributes.statusCode, 200);
    await db.chatOrder.create({
      data: {
        id: 'BOO-PERFIL-1',
        conversationId,
        checkoutSessionId: 'sessao-perfil-1',
        tenantId: 'demo-tenant',
        source: 'demo',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'CONFIRMADO',
        simulated: true,
        deliveryType: 'express',
        addressJson: '{}',
        paymentMethod: 'stripe',
        paymentStatus: 'PAID_STRIPE',
        subtotalCents: 15000,
        discountCents: 0,
        shippingCents: 0,
        totalCents: 15000,
        itemsJson: '[]',
        quoteHash: 'hash-perfil',
        confirmedAt: new Date()
      }
    });

    const filled = await app.inject({
      method: 'GET',
      url: `/api/profile/${conversationId}`,
      headers: auth(reader)
    });
    assert.equal(filled.statusCode, 200);
    assert.equal(filled.json().identity.email, 'ana@example.invalid');
    assert.equal(filled.json().frequency, 1);
    assert.equal(filled.json().monetaryCents, 15000);
    assert.deepEqual(filled.json().interests, []);

    const readerErase = await app.inject({
      method: 'POST',
      url: `/api/profile/${conversationId}/erase`,
      headers: auth(reader)
    });
    assert.equal(readerErase.statusCode, 403);
    const erased = await app.inject({
      method: 'POST',
      url: `/api/profile/${conversationId}/erase`,
      headers: auth(writer)
    });
    assert.equal(erased.statusCode, 200);
    assert.equal(erased.json().status, 'erased');
    assert.equal(erased.json().identity.email, null);
    assert.deepEqual(erased.json().segments, []);

    const again = await app.inject({
      method: 'GET',
      url: `/api/profile/${conversationId}`,
      headers: auth(reader)
    });
    assert.equal(again.json().status, 'erased');
  } finally {
    await app.close();
    await dispose();
  }
});
