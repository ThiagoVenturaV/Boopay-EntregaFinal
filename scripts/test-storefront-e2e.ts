import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createMigratedTestDb, stopTestCluster } from '../tests/helpers/test-database';
import { parseChatMessage } from '../web/app/app/chat-message';

function runFrontend(script: string, args: string[], apiUrl: string) {
  return new Promise<void>((done, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: resolve('web'), stdio: 'inherit',
      env: { ...process.env, BOOPAY_API_URL: apiUrl, NEXT_TELEMETRY_DISABLED: '1' }
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) done();
      else reject(new Error(script + ' encerrou com ' + (code ?? signal)));
    });
  });
}

const managedAccount = 'boopay-e2e';
const providerOrigin = 'https://' + managedAccount + '.vtexcommercestable.com.br';
const cartPath = '/api/checkout/pub/orderForm';
const preparedCarts = new Set<string>();
const cartProfiles = new Map<string, { address?: object; profile?: object }>();
const placedOrders = new Map<string, { transactionId: string; processed: boolean }>();
const paymentLine = { paymentSystem: '17', value: 26700, referenceValue: 26700, installments: 1 };
const deliverySla = { id: 'normal', name: 'Entrega padrão', price: 900, deliveryChannel: 'delivery', shippingEstimate: '3bd' };
const vtexTransport: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  const authenticated = headers.has('X-VTEX-API-AppToken');
  const body = init?.body && JSON.parse(String(init.body));
  if (authenticated) {
    assert.equal(headers.get('X-VTEX-API-AppKey'), 'e2e-app-key');
    assert.equal(headers.get('X-VTEX-API-AppToken'), 'e2e-app-token');
  }
  if (url.origin === 'https://' + managedAccount + '.vtexvault.com') {
    const group = url.searchParams.get('orderId');
    const order = group && placedOrders.get(group);
    assert.ok(order && authenticated);
    assert.equal(url.pathname, '/api/payments/transactions/' + order.transactionId + '/payments');
    assert.equal(init?.method, 'POST');
    assert.equal(headers.has('Cookie'), false);
    assert.deepEqual(body[0].fields, {});
    assert.equal(body[0].value, 26700);
    return new Response(null, { status: 201 });
  }
  if (url.origin !== providerOrigin) return new Response(null, { status: 404 });
  const gateway = '/api/checkout/pub/gatewayCallback/';
  const omsGroup = '/api/oms/pvt/orders/order-group/';
  if (url.pathname.startsWith(gateway) || url.pathname.startsWith(omsGroup)) {
    const callback = url.pathname.startsWith(gateway);
    const group = url.pathname.slice((callback ? gateway : omsGroup).length);
    const order = placedOrders.get(group);
    assert.ok(order && authenticated);
    if (callback) {
      assert.equal(init?.method, 'POST');
      assert.ok(headers.get('Cookie')?.endsWith(group.slice(3)));
      order.processed = true;
      return new Response(null, { status: 204 });
    }
    assert.equal(init?.method, 'GET');
    assert.equal(headers.has('Cookie'), false);
    assert.equal(order.processed, true);
    return Response.json([{ orderId: group + '-01', orderGroup: group, salesChannel: '7', merchantName: managedAccount,
      status: 'invoiced', lastChange: new Date().toISOString(), packageAttachment: { packages: [{
        type: 'Output', courier: 'Transportadora de teste',
        trackingNumber: process.env.BOOPAY_CAPTURE_JOURNEY ? 'BR123456789BR' : 'E2E-RASTREIO',
        courierStatus: { finished: true }
      }] }
    }]);
  }
  if (url.pathname === '/api/catalog_system/pub/saleschannel/7') {
    return Response.json({ Id: 7, CountryCode: 'BRA', CurrencyCode: 'BRL', IsActive: true });
  }
  const base = { salesChannel: '7', storePreferencesData: { currencyCode: 'BRL' }, clientProfileData: null };
  if (url.pathname === cartPath && url.searchParams.get('forceNewCart') === 'true' && url.searchParams.get('sc') === '7') {
    const orderFormId = randomBytes(16).toString('hex');
    return Response.json({ ...base, orderFormId, items: [], value: 0 }, {
      headers: { 'Set-Cookie': 'CheckoutOrderFormOwnership=fixture-' + orderFormId + '; Secure; HttpOnly' }
    });
  }
  if (url.pathname.startsWith(cartPath + '/')) {
    const [orderFormId, operation] = url.pathname.slice(cartPath.length + 1).split(/\/(.+)/);
    const cookie = headers.get('Cookie');
    if (cookie !== 'CheckoutOrderFormOwnership=fixture-' + orderFormId) {
      return new Response(null, { status: 403 });
    }
    const populated = { ...base, orderFormId,
      items: [{ id: '21', seller: 'fixture', quantity: 2, availability: 'available', sellingPrice: 12900 }] };
    if (operation === 'items' && url.searchParams.get('sc') === '7') {
      return Response.json({ ...populated, value: 25800 });
    }
    const checkout = cartProfiles.get(orderFormId) ?? {};
    const snapshot = { ...populated, value: 26700, totals: [{ id: 'Shipping', value: 900 }],
      clientProfileData: checkout.profile ?? null, shippingData: {
        selectedAddresses: [checkout.address ?? { postalCode: '01001000', country: 'BRA' }],
        logisticsInfo: [{ itemIndex: 0, selectedSla: 'normal', selectedDeliveryChannel: 'delivery', slas: [deliverySla] }]
      }
    };
    if (operation === 'attachments/shippingData') {
      const { selectedAddresses, logisticsInfo } = body;
      if (selectedAddresses[0]?.postalCode !== '01001000' || logisticsInfo[0]?.selectedSla !== 'normal') {
        return new Response(null, { status: 422 });
      }
      preparedCarts.add(orderFormId);
      checkout.address = selectedAddresses[0];
      cartProfiles.set(orderFormId, checkout);
      return Response.json({ ...snapshot, shippingData: { ...snapshot.shippingData, selectedAddresses } });
    }
    if (operation === 'profile') {
      assert.deepEqual(body, { ignoreProfileData: true });
      assert.equal(init?.method, 'PATCH');
      return Response.json({ ...snapshot, ignoreProfileData: true });
    }
    if (operation === 'attachments/clientProfileData') {
      assert.equal(body.email, 'comprador@example.invalid');
      assert.equal(body.document, '12345678909');
      checkout.profile = body;
      cartProfiles.set(orderFormId, checkout);
      return Response.json({ ...snapshot, clientProfileData: body, ignoreProfileData: true });
    }
    if (!operation || operation === 'attachments/paymentData') {
      const payments = operation ? body.payments : [];
      if (operation) assert.deepEqual(payments, [paymentLine]);
      if (authenticated) assert.ok(checkout.profile);
      return Response.json({ ...snapshot, paymentData: { updateStatus: 'updated', payments,
        paymentSystems: [{ id: 17, groupName: 'promissoryPaymentGroup' }],
        installmentOptions: [{ paymentSystem: '17', value: 26700,
          installments: [{ count: 1, interestRate: 0, value: 26700, total: 26700 }] }]
      } });
    }
    if (operation === 'transaction') {
      assert.ok(authenticated && checkout.profile);
      assert.deepEqual(body, { referenceId: orderFormId, value: 26700, referenceValue: 26700, interestValue: 0,
        savePersonalData: false, optinNewsLetter: false });
      const group = 'BP-' + orderFormId;
      assert.ok(!placedOrders.has(group), 'Checkout enviou a compra duas vezes');
      const transactionId = randomBytes(16).toString('hex');
      placedOrders.set(group, { transactionId, processed: false });
      return Response.json({ orderFormId, orderGroup: group,
        merchantTransactions: [{ transactionId, merchantName: managedAccount, payments: [paymentLine] }] });
    }
  }
  if (url.pathname !== '/api/checkout/pub/orderForms/simulation' || url.searchParams.get('sc') !== '7') {
    return new Response(null, { status: 404 });
  }
  const { items, postalCode } = body;
  const item = items[0];
  if (items.length !== 1 || item.id !== '21' || item.quantity !== 2 || item.seller !== 'fixture' || postalCode !== '01001000') {
    return new Response(null, { status: 422 });
  }
  return Response.json({
    items: [{ id: '21', requestIndex: 0, seller: 'fixture', quantity: 2, availability: 'available',
      priceDefinition: { total: 25800 } }],
    logisticsInfo: [{ itemIndex: 0, slas: [deliverySla] }]
  });
};

async function main() {
  process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS = managedAccount;
  process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS = managedAccount;
  process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS = managedAccount + ':17';
  process.env.BOOPAY_VTEX_OMS_ACCOUNTS = managedAccount;
  if (process.env.BOOPAY_CAPTURE_JOURNEY) process.env.BOOPAY_STOREFRONT_IMAGE_ORIGINS = 'https://assets.example.invalid';
  process.env.GROQ_API_KEY = 'test-fixture-unused';
  const { db, dispose } = await createMigratedTestDb();
  const { app, credentials } = buildApp({
    db, credentialKey: randomBytes(32).toString('hex'), adminToken: randomBytes(32).toString('hex'), vtexTransport,
    groqTransport: async (url, options) => {
      if (String(url) !== 'https://api.groq.com/openai/v1/chat/completions') throw new Error('Origem inesperada');
      const { model, messages, tools } = JSON.parse(String(options?.body));
      if (!tools) {
        const content = process.env.BOOPAY_CAPTURE_JOURNEY ? 'Encontrei esta cafeteira em duas lojas.' : 'Confira as ofertas no catálogo.';
        return Response.json({ model, choices: [{ message: { content } }] });
      }
      const context = JSON.parse(messages[1].content) as { message: string; lastSearch?: { query: string }; bags?: unknown };
      if ('bags' in context || 'checkoutReference' in context) throw new Error('Sacola ou referência privada chegou ao provedor');
      const { message } = context;
      if (message === 'Só as disponíveis de até R$ 140, da mais barata para a mais cara.') {
        if (context.lastSearch?.query !== 'E2E-CAF-21') throw new Error('Busca anterior ausente no refinamento');
        return Response.json({ model, choices: [{ message: { tool_calls: [{
          function: { name: 'search', arguments: JSON.stringify({
            query: context.lastSearch.query, maxPriceCents: 14000, inStockOnly: true, sort: 'lowest_price'
          }) }
        }] } }] });
      }
      const usesUcp = / pelo UCP\?$/i.test(message);
      const { kind, ...args } = parseChatMessage(message.replace(/ pelo UCP\?$/i, '?'));
      const toolArgs = kind === 'question' && message.includes('parar de funcionar')
        ? { ...args, topic: 'warranty' } : args;
      const asksTotal = message === 'Quanto ficou com o frete?';
      const asksOrder = message === 'Como está meu pedido [referência de pedido]?';
      const asksPayment = message === 'Quais são as formas de pagamento?';
      const cancelsCheckout = message === 'Cancele a revisão da sacola.';
      const toolName = asksTotal ? 'checkout_summary' : asksOrder ? 'order_status' : asksPayment ? 'checkout_payment_options'
        : cancelsCheckout ? 'checkout_cancel'
        : kind === 'review' ? usesUcp ? 'ucp_create_checkout' : 'acp_create_checkout' : kind;
      if (!tools.some((tool: { function: { name: string } }) => tool.function.name === toolName)) {
        throw new Error('Ferramenta ausente na requisição de teste');
      }
      return Response.json({ model, choices: [{ message: {
        tool_calls: [{ function: { name: toolName, arguments: JSON.stringify(asksTotal || asksOrder || asksPayment || cancelsCheckout ? {} : toolArgs) } }]
      } }] });
    }
  });
  try {
    for (const fixture of [
      { id: 'one', name: 'Casa Verde', vtex: true, price: '129.00', answer: 'Garantia de 12 meses na Casa Verde.' },
      { id: 'two', name: 'Casa Azul', vtex: false, price: '149.00', answer: 'Consulte a garantia com a Casa Azul.' }
    ]) {
      const tenantId = 'e2e-' + fixture.id;
      const merchant = await db.merchant.create({ data: {
        tenantId, nome: fixture.name, razao_social: fixture.name, email: fixture.id + '@example.invalid',
        consumer_key: fixture.id, consumer_secretHash: 'fixture'
      } });
      const integration = await db.integration.create({ data: {
        merchantId: merchant.id, tenantId, platform: fixture.vtex ? 'vtex' : 'woocommerce',
        storeUrl: fixture.vtex ? providerOrigin : 'https://casa-azul.example.invalid',
        tokenHash: hashToken(fixture.id), encryptedSecret: ''
      } });
      if (fixture.vtex) {
        await db.vtexConnection.create({ data: {
          account: managedAccount, integrationId: integration.id, salesChannel: 7, seller: 'fixture',
          encryptedKeys: credentials.sealVtexKeys(integration.id, JSON.stringify({ appKey: 'e2e-app-key', appToken: 'e2e-app-token' }))
        } });
      }
      await db.catalogItem.create({ data: {
        integrationId: integration.id, sourceId: 21, revision: 1, storefrontCurrency: 'BRL',
        snapshot: JSON.stringify({ type: 'simple', name: 'Cafeteira da bancada', price: fixture.price, stock: 10, in_stock: true,
          ...(process.env.BOOPAY_CAPTURE_JOURNEY ? { sku: 'CAF-BANCADA', images: ['https://assets.example.invalid/coffee-kit.png'] }
            : { sku: 'E2E-CAF-21' }) })
      } });
      await db.salesPlaybook.create({ data: {
        merchantId: merchant.id, updatedBy: 'fixture', draft: { training: 'Treinamento interno', rules: [] },
        published: { version: 1, rules: [{ keywords: ['garantia'], answer: fixture.answer }] }
      } });
    }
    const apiUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    await runFrontend('node_modules/next/dist/bin/next', ['build'], apiUrl);
    await runFrontend('node_modules/@playwright/test/cli.js', ['test', '--config', 'playwright.e2e.config.ts'], apiUrl);
    const reviews = await db.storefrontDeliveryReview.findMany({ select: { id: true, cartContext: true } });
    const persisted = reviews.map(review => JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)).cart);
    if (preparedCarts.size !== 2 || persisted.length !== 2 ||
        persisted.some(cart => !preparedCarts.has(cart?.orderFormId))) {
      throw new Error('Cada jornada deve gravar seu próprio carrinho VTEX validado.');
    }
    const orders = await db.storefrontOrder.findMany({ select: { vtexOrderGroup: true, state: true, storePaid: true, quote: {
      select: { buyerSessionHash: true, checkoutProtocol: true }
    } } });
    assert.equal(orders.length, 2);
    assert.equal(placedOrders.size, 2);
    assert.deepEqual(new Set(orders.map(order => order.quote.checkoutProtocol)), new Set(['acp', 'ucp']));
    assert.equal(new Set(orders.map(order => order.quote.buyerSessionHash)).size, 2);
    assert.ok(orders.every(order => order.state === 'invoiced' && order.storePaid && order.vtexOrderGroup &&
      placedOrders.get(order.vtexOrderGroup)?.processed));
  } finally {
    await app.close();
    await dispose();
  }
}

void main().finally(stopTestCluster).catch(error => { console.error(error); process.exitCode = 1; });
