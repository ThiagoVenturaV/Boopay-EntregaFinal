import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import {
  ShopifyCatalogConnector,
  normalizeShopifyProduct,
  normalizeShopifyProductDelete,
  verifyShopifyWebhook,
  chunkShopifyCatalog
} from '../src/connectors/shopify/catalog';
import { catalogItemSchema, syncCatalogSchema } from '../src/http/catalog-contract';

const db = new PrismaClient();

test('Shopify catalog - normalização de produto simples', () => {
  const raw = {
    id: 101,
    title: 'Camiseta Básica Boopay',
    body_html: '<p>Algodão orgânico 100%</p>',
    variants: [
      {
        id: 10101,
        price: '89.90',
        sku: 'CAM-BOO-01',
        inventory_quantity: 15
      }
    ],
    images: [{ src: 'https://cdn.shopify.com/files/cam.jpg' }]
  };

  const item = normalizeShopifyProduct(raw, 10);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Produto simples deve validar no catalogItemSchema');
  assert.equal(item.action, 'upsert');
  assert.equal(item.source_id, 101);
  if (item.action === 'upsert') {
    assert.equal(item.type, 'simple');
    assert.equal(item.price, '89.90');
    assert.equal(item.stock, 15);
    assert.equal(item.in_stock, true);
    assert.equal(item.variations.length, 0);
  }
});

test('Shopify catalog - normalização de produto variável com atributos', () => {
  const raw = {
    id: 202,
    title: 'Tênis Esportivo Pro',
    variants: [
      {
        id: 20201,
        price: '349.90',
        sku: 'TENIS-40-AZUL',
        inventory_quantity: 8,
        option1: '40',
        option2: 'Azul'
      },
      {
        id: 20202,
        price: '349.90',
        sku: 'TENIS-41-PRETO',
        inventory_quantity: 4,
        option1: '41',
        option2: 'Preto'
      }
    ],
    images: [{ src: 'https://cdn.shopify.com/files/tenis.jpg' }]
  };

  const item = normalizeShopifyProduct(raw, 20);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Produto variável deve validar no catalogItemSchema');
  assert.equal(item.action, 'upsert');
  if (item.action === 'upsert') {
    assert.equal(item.type, 'variable');
    assert.equal(item.stock, 12);
    assert.equal(item.variations.length, 2);
    assert.equal(item.variations[0].attributes.option1, '40');
    assert.equal(item.variations[0].attributes.option2, 'Azul');
  }
});

test('Shopify catalog - exclusão de produto', () => {
  const item = normalizeShopifyProductDelete(101, 15);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Item de delete deve validar no catalogItemSchema');
  assert.equal(item.action, 'delete');
  assert.equal(item.source_id, 101);
});

test('Shopify catalog - chunking respeita limite de 50 e schema de sincronização', () => {
  const items = Array.from({ length: 105 }, (_, i) =>
    normalizeShopifyProduct({
      id: 1000 + i,
      title: `Produto ${i}`,
      variants: [{ id: 5000 + i, price: '49.90', inventory_quantity: 5 }]
    })
  );

  const batches = chunkShopifyCatalog(1, items, 50);
  assert.equal(batches.length, 3);
  assert.equal(batches[0].items.length, 50);
  assert.equal(batches[1].items.length, 50);
  assert.equal(batches[2].items.length, 5);

  for (const batch of batches) {
    const parsed = syncCatalogSchema.safeParse(batch);
    assert.ok(parsed.success, 'Cada batch deve respeitar syncCatalogSchema');
  }
});

test('Shopify catalog - validação de assinatura HMAC e webhook', () => {
  const secret = 'shpss_secret_1234567890';
  const body = JSON.stringify({ id: 999, title: 'Item Webhook' });
  const validHmac = createHmac('sha256', secret).update(body).digest('base64');

  assert.equal(verifyShopifyWebhook(body, validHmac, secret), true);
  assert.equal(verifyShopifyWebhook(body, 'invalid_hmac', secret), false);

  const connector = new ShopifyCatalogConnector(db, {
    shopDomain: 'loja-teste.myshopify.com',
    accessToken: 'shpat_test_token',
    webhookSecret: secret
  });

  // Webhook de produto atualizado
  const resUpdate = connector.handleWebhook({
    topic: 'products/update',
    rawBody: body,
    hmacHeader: validHmac
  });
  assert.equal(resUpdate.action, 'upsert');
  assert.equal(resUpdate.item?.source_id, 999);

  // Webhook de produto deletado
  const resDelete = connector.handleWebhook({
    topic: 'products/delete',
    rawBody: JSON.stringify({ id: 999 }),
    hmacHeader: createHmac('sha256', secret).update(JSON.stringify({ id: 999 })).digest('base64')
  });
  assert.equal(resDelete.action, 'delete');
  assert.equal(resDelete.item?.source_id, 999);

  // Rejeição de HMAC adulterado
  assert.throws(
    () =>
      connector.handleWebhook({
        topic: 'products/update',
        rawBody: body,
        hmacHeader: 'wrong_hmac'
      }),
    /invalid_shopify_hmac/
  );
});
