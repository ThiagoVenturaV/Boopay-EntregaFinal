import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('kits customizados não vazam entre tenants e o erase redige endereço do pedido', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const admin = 'c'.repeat(40);
  const { app } = buildApp({ db, credentialKey: 'd'.repeat(64), adminToken: admin });
  try {
    const demo = await db.merchant.create({
      data: {
        nome: 'demo',
        razao_social: 'Sintética',
        email: 'demo@example.invalid',
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: 'demo-tenant',
        status: 'ativo'
      }
    });
    await db.merchant.create({
      data: {
        nome: 'outra',
        razao_social: 'Sintética',
        email: 'outra@example.invalid',
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: 'outra-loja',
        status: 'ativo'
      }
    });
    const writer = await app.inject({
      method: 'POST',
      url: '/v1/admin/operators',
      headers: { authorization: `Bearer ${admin}` },
      payload: { display_name: 'Escritor', grants: [{ merchant_id: demo.id, role: 'writer' }] }
    });
    const token = writer.json().token as string;

    await db.customBundle.create({
      data: {
        id: 'kit-ia-outra-loja',
        tenantId: 'outra-loja',
        title: 'Combo secreto',
        subtitle: 'não deve aparecer',
        goal: 'segredo-cross-tenant',
        discountPct: 10,
        itemsJson: JSON.stringify([])
      }
    });
    await db.customBundle.create({
      data: {
        id: 'kit-ia-demo-tenant',
        tenantId: 'demo-tenant',
        title: 'Combo demo',
        subtitle: 'visível',
        goal: 'demo-kit',
        discountPct: 10,
        itemsJson: JSON.stringify([])
      }
    });

    const conversation = await app.inject({
      method: 'POST',
      url: '/api/conversations',
      payload: { storeSource: 'demo' }
    });
    const conversationId = conversation.json().conversationId as string;
    const stored = await db.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    assert.equal(stored.tenantId, 'demo-tenant');

    const kits = await app.inject({
      method: 'GET',
      url: `/api/catalog/kits?conversationId=${encodeURIComponent(conversationId)}`
    });
    assert.equal(kits.statusCode, 200);
    const kitIds = (kits.json().items as Array<{ id: string }>).map((item) => item.id);
    assert.equal(kitIds.includes('kit-ia-demo-tenant'), true);
    assert.equal(kitIds.includes('kit-ia-outra-loja'), false);

    await db.chatOrder.create({
      data: {
        id: 'BOO-ERASE-ADDR',
        conversationId,
        checkoutSessionId: 'sessao-erase-addr',
        tenantId: 'demo-tenant',
        source: 'demo',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'CONFIRMADO',
        simulated: true,
        deliveryType: 'express',
        addressJson: JSON.stringify({
          cep: '01310-100',
          logradouro: 'Av. Paulista',
          numero: '1000',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          estado: 'SP'
        }),
        paymentMethod: 'stripe',
        paymentStatus: 'PAID_STRIPE',
        subtotalCents: 1000,
        discountCents: 0,
        shippingCents: 0,
        totalCents: 1000,
        itemsJson: '[]',
        quoteHash: 'hash-erase',
        confirmedAt: new Date()
      }
    });
    await db.stripeAttempt.create({
      data: {
        paymentIntentId: 'pi_erase_email',
        sessionId: 'sessao-erase-addr',
        tenantId: 'demo-tenant',
        email: 'comprador@example.invalid',
        amountMinor: 1000,
        currency: 'brl',
        quoteHash: 'hash-erase',
        status: 'succeeded'
      }
    });
    await db.checkoutSession.create({
      data: {
        id: 'sessao-erase-addr',
        conversationId,
        tenantId: 'demo-tenant',
        protocol: 'ucp',
        surface: 'boopay_sandbox',
        status: 'completed',
        deliveryType: 'express',
        cep: '01310-100',
        addressJson: JSON.stringify({ logradouro: 'Av. Paulista' }),
        paymentMethod: 'stripe',
        paymentToken: 'stripe:pi_erase_email',
        subtotalCents: 1000,
        discountCents: 0,
        shippingCents: 0,
        taxCents: 0,
        totalCents: 1000,
        quoteHash: 'hash-erase',
        itemsJson: '[]',
        orderId: 'BOO-ERASE-ADDR',
        confirmedAt: new Date()
      }
    });

    const consent = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conversationId}/consent`,
      payload: { profiling: true, analytics: true, marketing: false }
    });
    assert.equal(consent.statusCode, 200);

    const erased = await app.inject({
      method: 'POST',
      url: `/api/profile/${conversationId}/erase`,
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(erased.statusCode, 200);
    assert.equal(erased.json().status, 'erased');

    const order = await db.chatOrder.findUniqueOrThrow({ where: { id: 'BOO-ERASE-ADDR' } });
    assert.equal(order.addressJson, '{}');
    const attempt = await db.stripeAttempt.findUniqueOrThrow({
      where: { paymentIntentId: 'pi_erase_email' }
    });
    assert.equal(attempt.email, '');
  } finally {
    await app.close();
    await dispose();
  }
});
