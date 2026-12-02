import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteWooDelivery } from '../src/commerce/woo-delivery';

test('WooCommerce quote uses a dedicated cart and returns the selected shipping totals', async t => {
  const base = 'https://shop.example.invalid';
  const previous = process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS;
  process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS = base;
  t.after(() => {
    if (previous === undefined) delete process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS;
    else process.env.BOOPAY_WOO_NATIVE_QUOTE_URLS = previous;
  });

  const calls: { path: string; token: string | null; body: unknown }[] = [];
  const transport: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, base);
    assert.equal(options?.redirect, 'error');
    const selectedExpress = url.pathname.endsWith('/select-shipping-rate');
    const shipping = selectedExpress || url.pathname.endsWith('/update-customer');
    const empty = options?.method === 'GET';
    calls.push({ path: url.pathname.split('/').at(-1)!, token: new Headers(options?.headers).get('Cart-Token'),
      body: options?.body ? JSON.parse(String(options.body)) : null });
    return Response.json({
      needs_shipping: true, items: empty ? [] : [{ id: 42, quantity: 2 }],
      shipping_rates: shipping ? [{ package_id: 0, shipping_rates: [
        { rate_id: 'padrao', name: 'Entrega padrão', price: '320', taxes: '80', selected: !selectedExpress },
        { rate_id: 'expressa', name: 'Entrega expressa', price: '500', taxes: '100', selected: selectedExpress }
      ] }] : [],
      totals: { currency_code: 'BRL', currency_minor_unit: 2, total_items: '2000',
        total_shipping: selectedExpress ? '500' : '320', total_shipping_tax: selectedExpress ? '100' : '80',
        total_price: selectedExpress ? '2600' : '2400' }
    }, { headers: empty ? { 'Cart-Token': 'cart-fixture' } : {} });
  };
  const result = await quoteWooDelivery(base, [{ id: 42, quantity: 2 }], {
    postcode: '01001-000', state: 'SP', city: 'São Paulo'
  }, transport);
  assert.deepEqual(result, { cartToken: 'cart-fixture', bankTransferAvailable: false, needsShipping: true, currency: 'BRL', subtotalCents: 2000, shippingCents: 400,
    totalCents: 2400, shippingMethods: ['Entrega padrão'], packages: [{ packageId: 0, options: [
      { rateId: 'padrao', name: 'Entrega padrão', selected: true, shippingCents: 400 },
      { rateId: 'expressa', name: 'Entrega expressa', selected: false, shippingCents: 600 }
    ] }] });
  assert.deepEqual(calls.map(call => [call.path, call.token]), [
    ['cart', null], ['add-item', 'cart-fixture'], ['update-customer', 'cart-fixture']
  ]);
  assert.deepEqual(calls[1].body, { id: 42, quantity: 2 });
  assert.deepEqual((calls[2].body as { shipping_address: unknown }).shipping_address, {
    country: 'BR', state: 'SP', city: 'São Paulo', postcode: '01001000'
  });
  const address = { postcode: '01001000', state: 'SP' as const, city: 'São Paulo' };
  const express = await quoteWooDelivery(base, [{ id: 42, quantity: 2 }], {
    ...address, selections: [{ packageId: 0, rateId: 'expressa' }]
  }, transport);
  assert.equal(express.totalCents, 2600);
  assert.equal(express.shippingCents, 600);
  assert.deepEqual(calls.at(-1), { path: 'select-shipping-rate', token: 'cart-fixture',
    body: { package_id: 0, rate_id: 'expressa' } });
  await assert.rejects(quoteWooDelivery(base, [{ id: 42, quantity: 2 }], {
    ...address, selections: [{ packageId: 0, rateId: 'retirada-inexistente' }]
  }, transport), /store_shipping_options_changed/);
  assert.equal(calls.at(-1)?.path, 'update-customer');
  await assert.rejects(quoteWooDelivery('https://other.example.invalid', [{ id: 42, quantity: 2 }], {
    postcode: '01001000', state: 'SP', city: 'São Paulo'
  }, transport), /native_shipping_unavailable/);
});
