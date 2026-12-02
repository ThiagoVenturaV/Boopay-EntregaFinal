import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import {
  VtexCatalogConnector,
  normalizeVtexProduct,
  normalizeVtexProductDelete,
  verifyVtexAuthHeaders,
  chunkVtexCatalog
} from '../src/connectors/vtex/catalog';
import { catalogItemSchema, syncCatalogSchema } from '../src/http/catalog-contract';

const db = new PrismaClient();

test('VTEX catalog - normalização de produto simples com 1 SKU', () => {
  const raw = {
    productId: 501,
    productName: 'Mochila Urbana VTEX',
    brand: 'VTEX Gear',
    items: [
      {
        itemId: 50101,
        name: 'Mochila Urbana Preta',
        referenceId: [{ Key: 'RefId', Value: 'MOC-VTEX-01' }],
        sellers: [
          {
            sellerId: '1',
            commertialOffer: {
              Price: 289.9,
              ListPrice: 320.0,
              AvailableQuantity: 14
            }
          }
        ],
        images: [{ imageUrl: 'https://vteximg.com/files/mochila.jpg' }]
      }
    ]
  };

  const item = normalizeVtexProduct(raw, 5);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Produto VTEX simples deve respeitar catalogItemSchema');
  assert.equal(item.action, 'upsert');
  assert.equal(item.source_id, 501);
  if (item.action === 'upsert') {
    assert.equal(item.type, 'simple');
    assert.equal(item.price, '289.90');
    assert.equal(item.stock, 14);
    assert.equal(item.in_stock, true);
    assert.equal(item.variations.length, 0);
  }
});

test('VTEX catalog - normalização de produto variável multi-SKU', () => {
  const raw = {
    productId: 602,
    productName: 'Camisa Polo Tech VTEX',
    brand: 'VTEX Apparel',
    items: [
      {
        itemId: 60201,
        name: 'Tamanho M - Azul',
        referenceId: [{ Key: 'RefId', Value: 'POLO-M-AZUL' }],
        sellers: [
          {
            sellerId: '1',
            commertialOffer: {
              Price: 119.9,
              AvailableQuantity: 7
            }
          }
        ],
        images: [{ imageUrl: 'https://vteximg.com/files/polo-azul.jpg' }]
      },
      {
        itemId: 60202,
        name: 'Tamanho G - Preto',
        referenceId: [{ Key: 'RefId', Value: 'POLO-G-PRETO' }],
        sellers: [
          {
            sellerId: '1',
            commertialOffer: {
              Price: 129.9,
              AvailableQuantity: 5
            }
          }
        ],
        images: [{ imageUrl: 'https://vteximg.com/files/polo-preto.jpg' }]
      }
    ]
  };

  const item = normalizeVtexProduct(raw, 8);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Produto VTEX multi-SKU deve respeitar catalogItemSchema');
  assert.equal(item.action, 'upsert');
  if (item.action === 'upsert') {
    assert.equal(item.type, 'variable');
    assert.equal(item.stock, 12);
    assert.equal(item.variations.length, 2);
    assert.equal(item.variations[0].source_id, 60201);
    assert.equal(item.variations[0].attributes.sku_name, 'Tamanho M - Azul');
    assert.equal(item.variations[1].source_id, 60202);
  }
});

test('VTEX catalog - item de deleção de produto', () => {
  const item = normalizeVtexProductDelete(501, 10);
  const parsed = catalogItemSchema.safeParse(item);
  assert.ok(parsed.success, 'Deleção VTEX deve respeitar catalogItemSchema');
  assert.equal(item.action, 'delete');
  assert.equal(item.source_id, 501);
});

test('VTEX catalog - chunking de catálogo para lotes de até 50 itens', () => {
  const items = Array.from({ length: 80 }, (_, i) =>
    normalizeVtexProduct({
      productId: 7000 + i,
      productName: `Item VTEX ${i}`,
      items: [
        {
          itemId: 9000 + i,
          name: `SKU ${i}`,
          sellers: [{ sellerId: '1', commertialOffer: { Price: 99.0, AvailableQuantity: 10 } }]
        }
      ]
    })
  );

  const chunks = chunkVtexCatalog(1, items, 50);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].items.length, 50);
  assert.equal(chunks[1].items.length, 30);

  for (const chunk of chunks) {
    const parsed = syncCatalogSchema.safeParse(chunk);
    assert.ok(parsed.success, 'Cada lote gerado deve satisfazer syncCatalogSchema');
  }
});

test('VTEX catalog - autenticação e processamento de Broadcaster notification', () => {
  const headers = {
    'x-vtex-api-appkey': 'vtexappkey-test',
    'x-vtex-api-apptoken': 'vtexapptoken-secret'
  };

  assert.equal(
    verifyVtexAuthHeaders(headers, {
      appKey: 'vtexappkey-test',
      appToken: 'vtexapptoken-secret'
    }),
    true
  );
  assert.equal(
    verifyVtexAuthHeaders(headers, {
      appKey: 'vtexappkey-test',
      appToken: 'wrong_token'
    }),
    false
  );

  const connector = new VtexCatalogConnector(db, {
    accountName: 'lojademo',
    appKey: 'vtexappkey-test',
    appToken: 'vtexapptoken-secret'
  });

  // Notificação de SKU ativo atualizado
  const notifUpsert = connector.handleBroadcasterNotification(
    {
      IdSku: 50101,
      An: 'lojademo',
      IsActive: true,
      StockModified: true
    },
    headers
  );
  assert.equal(notifUpsert.action, 'upsert_sku');
  assert.equal(notifUpsert.skuId, 50101);

  // Notificação de SKU inativado
  const notifDeactivate = connector.handleBroadcasterNotification(
    {
      IdSku: 50101,
      An: 'lojademo',
      IsActive: false
    },
    headers
  );
  assert.equal(notifDeactivate.action, 'deactivate_sku');

  // Notificação de outra loja ignorada
  const notifOther = connector.handleBroadcasterNotification(
    {
      IdSku: 50101,
      An: 'outraloja',
      IsActive: true
    },
    headers
  );
  assert.equal(notifOther.action, 'ignored');

  // Rejeição por headers inválidos
  assert.throws(
    () =>
      connector.handleBroadcasterNotification(
        { IdSku: 50101, An: 'lojademo' },
        { 'x-vtex-api-appkey': 'wrong' }
      ),
    /invalid_vtex_credentials/
  );
});
