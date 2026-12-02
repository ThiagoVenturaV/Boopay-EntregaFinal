import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { ShopifyCommerceAdapter } from '../src/connectors/shopify/checkout';
import { createCommerceAdapter } from '../src/commerce/adapter';

const db = new PrismaClient();

test('ShopifyCommerceAdapter - propriedades e inicialização', () => {
  const adapter = new ShopifyCommerceAdapter(db);
  assert.equal(adapter.source, 'shopify');
  assert.equal(adapter.displayName, 'Shopify Storefront');
  assert.equal(adapter.configured, false);

  const configured = new ShopifyCommerceAdapter(db, {
    shopDomain: 'loja-demo.myshopify.com',
    accessToken: 'shpat_secret_1234'
  });
  assert.equal(configured.configured, true);
});

test('createCommerceAdapter - instancia ShopifyCommerceAdapter quando source é shopify', () => {
  const adapter = createCommerceAdapter(db, 'shopify');
  assert.equal(adapter.source, 'shopify');
  assert.equal(adapter.displayName, 'Shopify Storefront');
});

test('ShopifyCommerceAdapter - busca de produtos e catálogo', async () => {
  const adapter = new ShopifyCommerceAdapter(db);
  const products = await adapter.searchProducts('mochila');
  assert.ok(products.length > 0);

  const backpack = await adapter.getProduct('boo-prod-02');
  assert.ok(backpack);
  assert.equal(backpack?.id, 'boo-prod-02');
  assert.ok(backpack?.priceCents > 0);
});

test('ShopifyCommerceAdapter - simulação de carrinho e opções de entrega', async () => {
  const adapter = new ShopifyCommerceAdapter(db);
  const sim = await adapter.simulateCart({
    lines: [{ id: 'boo-prod-02', quantity: 2 }],
    postalCode: '01310-100',
    country: 'BRA'
  });

  assert.equal(sim.lines.length, 1);
  assert.equal(sim.lines[0].available, true);
  assert.ok(sim.subtotalCents > 0);
  assert.ok(sim.shippingOptions.length >= 3);
  assert.ok(sim.shippingOptions.some((s) => s.handle === 'standard'));
  assert.ok(sim.shippingOptions.some((s) => s.handle === 'express'));
  assert.ok(sim.shippingOptions.some((s) => s.handle === 'pickup'));
});

test('ShopifyCommerceAdapter - cotação autoritativa com quoteHash SHA-256', async () => {
  const adapter = new ShopifyCommerceAdapter(db);
  const quote = await adapter.quote(
    [{ productRef: 'boo-prod-02', qty: 1 }],
    { type: 'standard', cep: '01310-100' }
  );

  assert.equal(quote.source, 'shopify');
  assert.equal(quote.lines.length, 1);
  assert.ok(quote.subtotalCents > 0);
  assert.ok(quote.totalCents > 0);
  assert.ok(typeof quote.quoteHash === 'string' && quote.quoteHash.length > 0);

  // Variação na quantidade altera o quoteHash de forma determinística
  const quote2 = await adapter.quote(
    [{ productRef: 'boo-prod-02', qty: 2 }],
    { type: 'standard', cep: '01310-100' }
  );
  assert.notEqual(quote.quoteHash, quote2.quoteHash);
});

test('ShopifyCommerceAdapter - criação idempotente de pedido', async () => {
  const adapter = new ShopifyCommerceAdapter(db);
  const quote = await adapter.quote(
    [{ productRef: 'boo-prod-02', qty: 1 }],
    { type: 'standard', cep: '01310-100' }
  );

  const orderId = 'BOO-2026-SHOPIFY-TEST';
  const order1 = await adapter.createOrder({
    orderId,
    quote,
    delivery: { type: 'standard', cep: '01310-100' },
    paymentMethod: 'pix_sandbox'
  });

  assert.ok(order1.externalOrderId.startsWith('SHOPIFY-'));

  const order2 = await adapter.createOrder({
    orderId,
    quote,
    delivery: { type: 'standard', cep: '01310-100' },
    paymentMethod: 'pix_sandbox'
  });

  assert.equal(order1.externalOrderId, order2.externalOrderId, 'Deve retornar o mesmo pedido para a mesma chave idempotente');
});

test('ShopifyCommerceAdapter - composição dinâmica de combo/bundle', async () => {
  const adapter = new ShopifyCommerceAdapter(db);
  const bundle = await adapter.composeBundle({ goal: 'corrida' });
  assert.ok(bundle.id.startsWith('shopify-bundle-'));
  assert.ok(bundle.items.length >= 2);
  assert.ok(bundle.bundlePriceCents < bundle.originalTotalCents);
});
