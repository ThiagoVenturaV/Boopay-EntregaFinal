import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('duas conclusões da mesma sessão criam um único pedido', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '6'.repeat(64), adminToken: 'f'.repeat(40) });
  try {
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    const added = await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'um-pedido-add', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    assert.equal(added.statusCode, 200);
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId, protocol: 'ucp', surface: 'boopay_sandbox' }
    });
    const session = opened.json();
    const delivery = await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/delivery`,
      payload: { deliveryType: 'pickup', cep: '01310-100' }
    });
    assert.equal(delivery.statusCode, 200);
    const payment = await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/payment`,
      payload: { paymentMethod: 'pix_sandbox' }
    });
    assert.equal(payment.statusCode, 200);
    const quoteHash = payment.json().quoteHash as string;
    const complete = () => app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash, termsVersion: 'v1.0-sandbox-2026' }
    });
    const [first, second] = await Promise.all([complete(), complete()]);
    const orders = await db.chatOrder.findMany({ where: { checkoutSessionId: session.id } });
    assert.equal(orders.length, 1);
    for (const response of [first, second]) {
      if (response.statusCode === 200) assert.equal(response.json().order.id, orders[0].id);
      else {
        assert.equal(response.statusCode, 400);
        assert.equal(response.json().error, 'checkout_already_completing');
      }
    }
    assert.equal([first, second].some(response => response.statusCode === 200), true);
    const again = await complete();
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().order.id, orders[0].id);
    assert.equal(await db.chatOrder.count({ where: { checkoutSessionId: session.id } }), 1);
  } finally {
    await app.close();
    await dispose();
  }
});

test('busca do catálogo sincronizado não vaza o item de outra loja', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '7'.repeat(64), adminToken: 'a'.repeat(40) });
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
    const storeA = await merchant('loja-a', 'loja-a');
    const storeB = await merchant('loja-b', 'loja-b');
    const integration = async (merchantId: number, tenantId: string) => db.integration.create({
      data: {
        tenantId,
        merchantId,
        storeUrl: `https://${tenantId}.example`,
        tokenHash: tenantId.padEnd(64, '0'),
        encryptedSecret: 'unused'
      }
    });
    const integrationA = await integration(storeA.id, 'loja-a');
    const integrationB = await integration(storeB.id, 'loja-b');
    const item = (integrationId: string, sourceId: number, name: string) => db.catalogItem.create({
      data: {
        integrationId,
        sourceId,
        revision: 1,
        snapshot: JSON.stringify({ name, price: '10.00', sku: name, in_stock: true, stock: 2 })
      }
    });
    await item(integrationA.id, 1, 'TENANT_A_SECRET_SKU');
    await item(integrationB.id, 1, 'TENANT_B_SECRET_SKU');
    const conversationA = await db.conversation.create({ data: { tenantId: 'loja-a', storeSource: 'shopify' } });
    const conversationB = await db.conversation.create({ data: { tenantId: 'loja-b', storeSource: 'vtex' } });

    const names = (body: { items: Array<{ name: string }> }) => body.items.map(item => item.name);
    const anonymous = await app.inject({ method: 'GET', url: '/api/catalog/products?source=shopify&q=TENANT_A_SECRET_SKU' });
    assert.equal(anonymous.statusCode, 200);
    assert.equal(names(anonymous.json()).includes('TENANT_A_SECRET_SKU'), false);
    assert.equal(names(anonymous.json()).includes('TENANT_B_SECRET_SKU'), false);

    const own = await app.inject({
      method: 'GET',
      url: `/api/catalog/products?source=shopify&q=TENANT_A_SECRET_SKU&conversationId=${encodeURIComponent(conversationA.id)}`
    });
    assert.equal(own.statusCode, 200);
    assert.equal(names(own.json()).includes('TENANT_A_SECRET_SKU'), true);
    assert.equal(names(own.json()).includes('TENANT_B_SECRET_SKU'), false);

    const other = await app.inject({
      method: 'GET',
      url: `/api/catalog/products?source=demo&q=TENANT_B_SECRET_SKU&conversationId=${encodeURIComponent(conversationA.id)}`
    });
    assert.equal(names(other.json()).includes('TENANT_B_SECRET_SKU'), false);

    const vtex = await app.inject({
      method: 'GET',
      url: `/api/catalog/products?source=vtex&q=TENANT_B_SECRET_SKU&conversationId=${encodeURIComponent(conversationB.id)}`
    });
    assert.equal(names(vtex.json()).includes('TENANT_B_SECRET_SKU'), true);
    assert.equal(names(vtex.json()).includes('TENANT_A_SECRET_SKU'), false);
  } finally {
    await app.close();
    await dispose();
  }
});
