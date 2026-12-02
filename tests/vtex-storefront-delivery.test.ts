import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { readVtexBuyerVault } from '../src/commerce/vtex-buyer-vault';
import { checkoutProtocolVersions } from '../src/commerce/protocol-version';
import { protocolDeliveryRequest } from '../src/commerce/protocol-delivery-input';
import { syncVtexOrderFeeds } from '../src/connectors/vtex/order-feed';
import { createMigratedTestDb } from './helpers/test-database';

test('VTEX quotes delivery for the buyer session and revalidates each SKU, seller and selected rate', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const origin = 'https://checkoutvtex.vtexcommercestable.com.br';
  let fault = '';
  let calls = 0;
  let cartCalls = 0;
  const profileSteps: string[] = [];
  const paymentSteps: string[] = [];
  let omsCalls = 0;
  let omsStatus = 'payment-pending';
  let omsChangedAt = '2026-11-24T00:01:00Z';
  let omsFault = '';
  let omsPackages: unknown[] | undefined;
  let feedEvents: { handle: string; orderId: string; currentChange?: string }[] = [];
  const feedCommits: string[][] = [];
  let persistedByFeed = '';
  let lastAddress: object | null = null;
  let buyer: object | null = null;
  const cartId = '0123456789abcdef0123456789abcdef';
  const cartPath = '/api/checkout/pub/orderForm';
  const manualPayment = { paymentSystem: '17', value: 27600, referenceValue: 27600, installments: 1 };
  const vtexTransport: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    const authenticated = headers.has('x-vtex-api-apptoken');
    const transactionId = 'a'.repeat(32);
    if (authenticated) {
      assert.equal(headers.get('x-vtex-api-appkey'), 'checkout-key');
      assert.equal(headers.get('x-vtex-api-apptoken'), 'checkout-token');
    }
    if (url.origin === 'https://checkoutvtex.vtexvault.com') {
      assert.ok(authenticated);
      assert.equal(url.pathname, '/api/payments/transactions/' + transactionId + '/payments');
      assert.equal(url.searchParams.get('orderId'), 'order-test-0001');
      assert.equal(headers.has('cookie'), false);
      assert.deepEqual(JSON.parse(String(init?.body)), [{ ...manualPayment, currencyCode: 'BRL',
        installmentsInterestRate: 0, installmentsValue: 27600, fields: {},
        transaction: { id: transactionId, merchantName: 'checkoutvtex' } }]);
      paymentSteps.push('send');
      return new Response(null, { status: 201 });
    }
    assert.equal(url.origin, origin);
    if (url.pathname === '/api/orders/feed') {
      assert.ok(authenticated);
      if (init?.method === 'GET') {
        assert.equal(url.searchParams.get('maxlot'), '10');
        return Response.json(feedEvents);
      }
      assert.equal(init?.method, 'POST');
      const { handles } = JSON.parse(String(init.body));
      if (handles.includes('invoice-event')) {
        assert.equal((await db.storefrontOrder.findUniqueOrThrow({ where: { id: persistedByFeed } })).state, 'invoiced');
      }
      feedCommits.push(handles);
      return new Response(null, { status: 200 });
    }
    if (url.pathname === '/api/oms/pvt/orders/order-group/order-test-0001') {
      assert.ok(authenticated);
      assert.equal(init?.method, 'GET');
      assert.equal(headers.has('cookie'), false);
      omsCalls++;
      if (omsFault === 'throttled') return new Response(null, { status: 429 });
      return Response.json([{
        orderId: 'order-test-0001-01', orderGroup: omsFault === 'wrong-group' ? 'another-group' : 'order-test-0001',
        salesChannel: '8', merchantName: 'checkoutvtex', status: omsStatus, lastChange: omsChangedAt,
        ...(omsPackages && { packageAttachment: { packages: omsPackages } }),
        clientProfileData: { email: 'nunca-exposto@example.invalid' }
      }]);
    }
    if (url.pathname === '/api/checkout/pub/gatewayCallback/order-test-0001') {
      assert.ok(authenticated);
      assert.ok(headers.get('cookie')?.includes('confirmed-token'));
      paymentSteps.push('process');
      return new Response(null, { status: 204 });
    }
    if (url.pathname.startsWith(cartPath) && !url.pathname.startsWith(cartPath + 's/')) {
      cartCalls++;
      const base = { orderFormId: cartId, salesChannel: '8', value: 0,
        storePreferencesData: { currencyCode: 'BRL' }, clientProfileData: null, items: [] };
      const cookie = new Headers(init?.headers).get('cookie');
      if (url.pathname === cartPath) {
        assert.equal(url.search, '?forceNewCart=true&sc=8');
        assert.equal(init?.method, 'GET');
        assert.equal(cookie, null);
        const headers = new Headers();
        headers.append('Set-Cookie', 'checkout.vtex.com=__ofid=' + cartId + '; Secure');
        headers.append('Set-Cookie', 'CheckoutOrderFormOwnership=first-token; HttpOnly');
        headers.append('Set-Cookie', 'other-cookie=never-returned');
        return Response.json(fault === 'cart_profile' ? { ...base, clientProfileData: { email: 'hidden@example.invalid' } } : base, { headers });
      }
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const populated = { ...base, value: 25000, items: [
        { id: '21', quantity: 2, seller: 'seller-vtex', availability: 'available', sellingPrice: 10000 },
        { id: '22', quantity: 1, seller: fault === 'cart_seller' ? 'wrong' : 'seller-vtex', availability: 'available', sellingPrice: 5000 }
      ] };
      if (fault === 'cart_reordered') populated.items.reverse();
      if (url.pathname.endsWith('/items')) {
        assert.equal(url.pathname, cartPath + '/' + cartId + '/items');
        assert.equal(url.search, '?sc=8');
        assert.equal(cookie, 'checkout.vtex.com=__ofid=' + cartId + '; CheckoutOrderFormOwnership=first-token');
        assert.deepEqual(body, { orderItems: [{ id: '21', quantity: 2, seller: 'seller-vtex' }, { id: '22', quantity: 1, seller: 'seller-vtex' }] });
        return Response.json(populated, { headers: { 'Set-Cookie': 'CheckoutOrderFormOwnership=rotated-token; HttpOnly' } });
      }
      const logisticsInfo = [
          { itemIndex: 0, selectedSla: fault === 'cart_reordered' ? 'padrao' : 'expressa', selectedDeliveryChannel: 'delivery' },
          { itemIndex: 1, selectedSla: fault === 'cart_reordered' ? 'expressa' : 'padrao', selectedDeliveryChannel: 'delivery' }
      ];
      const anonymous = { ...populated, value: fault === 'cart_total' ? 27601 : 27600,
        orderFormId: fault === 'cart_id' ? 'b'.repeat(32) : cartId,
        totals: [{ id: 'Items', value: 25000 }, { id: 'Shipping', value: 2600 }],
        shippingData: {
          selectedAddresses: [{ postalCode: '01001-000', country: 'BRA' }],
          logisticsInfo: [
            { itemIndex: fault === 'cart_reordered' ? 1 : 0, selectedSla: 'expressa', selectedDeliveryChannel: 'delivery',
              slas: [{ id: 'expressa', deliveryChannel: 'delivery', price: fault === 'cart_sla' ? 1499 : 1500, tax: 200 }] },
            { itemIndex: fault === 'cart_reordered' ? 0 : 1, selectedSla: 'padrao', selectedDeliveryChannel: 'delivery',
              slas: [{ id: 'padrao', deliveryChannel: 'delivery', price: 900 }] }
          ]
        }
      };
      const cart = cartPath + '/' + cartId;
      const ownerCookie = 'checkout.vtex.com=__ofid=' + cartId + '; CheckoutOrderFormOwnership=';
      if (authenticated) {
        assert.equal(cookie, ownerCookie + 'confirmed-token');
        const paymentData = { updateStatus: 'updated',
          paymentSystems: [{ id: 17, groupName: fault === 'wrong_payment' ? 'creditCardPaymentGroup' : 'promissoryPaymentGroup' }],
          installmentOptions: [{ paymentSystem: '17', value: 27600,
            installments: [{ count: 1, interestRate: 0, value: 27600, total: 27600 }] }],
          payments: [] as object[]
        };
        const snapshot = { ...anonymous, clientProfileData: buyer, paymentData,
          shippingData: { ...anonymous.shippingData, selectedAddresses: [lastAddress] } };
        if (url.pathname === cart) {
          paymentSteps.push('read');
          return Response.json(snapshot);
        }
        if (url.pathname === cart + '/attachments/paymentData') {
          assert.deepEqual(body, { payments: [manualPayment] });
          paymentSteps.push('select');
          return Response.json({ ...snapshot, paymentData: { ...paymentData, payments: body.payments } });
        }
        assert.equal(url.pathname, cart + '/transaction');
        assert.deepEqual(body, { referenceId: cartId, value: 27600, referenceValue: 27600, interestValue: 0,
          savePersonalData: false, optinNewsLetter: false });
        paymentSteps.push('place');
        return Response.json({ orderFormId: cartId, orderGroup: 'order-test-0001',
          merchantTransactions: [{ transactionId, merchantName: 'checkoutvtex', payments: [manualPayment] }] });
      }
      if (url.pathname === cart) {
        assert.equal(init?.method, 'GET');
        assert.equal(cookie, ownerCookie + 'rotated-token');
        profileSteps.push('read');
        return Response.json(anonymous);
      }
      if (url.pathname === cart + '/profile') {
        assert.equal(init?.method, 'PATCH');
        assert.equal(cookie, ownerCookie + 'rotated-token');
        assert.deepEqual(body, { ignoreProfileData: true });
        profileSteps.push('guest');
        return Response.json({ ...anonymous, ignoreProfileData: true, clientProfileData: { email: null, isCorporate: false } });
      }
      if (url.pathname === cart + '/attachments/clientProfileData') {
        assert.equal(cookie, ownerCookie + 'shipping-token');
        assert.equal(body.document, '12345678909');
        assert.equal(body.email, 'comprador@example.invalid');
        assert.ok(lastAddress);
        buyer = body;
        profileSteps.push('profile');
        return Response.json({ ...anonymous, ignoreProfileData: true, clientProfileData: body,
          shippingData: { ...anonymous.shippingData, selectedAddresses: [lastAddress] } },
        { headers: { 'Set-Cookie': 'CheckoutOrderFormOwnership=confirmed-token' } });
      }
      assert.equal(url.pathname, cart + '/attachments/shippingData');
      assert.equal(cookie, ownerCookie + 'rotated-token');
      assert.deepEqual(body.logisticsInfo, logisticsInfo);
      if (body.selectedAddresses[0].addressType === 'residential') {
        const [selected] = body.selectedAddresses;
        assert.equal(selected.postalCode, '01001000');
        assert.equal(selected.isDisposable, true);
        assert.equal(selected.receiverName, 'Ana Teste');
        assert.equal(selected.street, 'Rua Modelo');
        lastAddress = selected;
        profileSteps.push('address');
        return Response.json({ ...anonymous, value: fault === 'final_price' ? 27601 : 27600,
          shippingData: { ...anonymous.shippingData, selectedAddresses: [selected] } },
        { headers: { 'Set-Cookie': 'CheckoutOrderFormOwnership=shipping-token' } });
      }
      assert.deepEqual(body.selectedAddresses, [{ postalCode: '01001000', country: 'BRA', addressType: 'search' }]);
      return Response.json(anonymous);
    }
    if (url.pathname.endsWith('/saleschannel/8')) {
      return Response.json({ Id: 8, CountryCode: 'BRA', CurrencyCode: fault === 'currency' ? 'USD' : 'BRL', IsActive: true });
    }
    assert.equal(url.pathname, '/api/checkout/pub/orderForms/simulation');
    assert.equal(url.searchParams.get('sc'), '8');
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body, {
      items: [{ id: '21', quantity: 2, seller: 'seller-vtex' }, { id: '22', quantity: 1, seller: 'seller-vtex' }],
      postalCode: '01001000', country: 'BRA'
    });
    const speed = { id: 'expressa', name: 'Entrega expressa', price: 1500, tax: 200, deliveryChannel: 'delivery', shippingEstimate: '1bd' };
    const standard = { id: 'padrao', name: 'Entrega padrão', price: 900, deliveryChannel: 'delivery', shippingEstimate: '3bd' };
    const pickup = { id: 'retirada', name: 'Retirada', price: 0, deliveryChannel: 'pickup-in-point' };
    const scheduled = { ...standard, id: 'agendada', availableDeliveryWindows: [{ startDateUtc: '2026-11-23T12:00:00Z' }] };
    return Response.json({
      items: [
        { id: '22', requestIndex: 1, seller: 'seller-vtex', quantity: 1, availability: 'available',
          priceDefinition: { total: 5000 } },
        { id: '21', requestIndex: 0, seller: fault === 'seller' ? 'another-seller' : 'seller-vtex', quantity: 2,
          availability: fault === 'stock' ? 'withoutStock' : 'available', sellingPrice: 1,
          priceDefinition: { total: fault === 'price' ? 20001 : 20000 } }
      ],
      logisticsInfo: [
        { itemIndex: 1, slas: [standard] },
        { itemIndex: 0, slas: fault === 'rate' ? [standard, pickup] : [standard, speed, pickup, scheduled] }
      ]
    });
  };
  let clockOffset = 0;
  const { app, credentials } = buildApp({ db, credentialKey: '3'.repeat(64), adminToken: 'a'.repeat(40), vtexTransport,
    groqTransport: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, 'qwen/qwen3.8-27b');
      const input = JSON.parse(body.messages[1].content);
      const specific = input.message === 'Como está meu pedido [referência de pedido]?';
      assert.deepEqual(input, { message: specific ? 'Como está meu pedido [referência de pedido]?' : 'Como está meu pedido?', offers: [], sellers: [] });
      return Response.json({ model: body.model, choices: [{ message: { tool_calls: [
        { function: { name: specific ? 'order_status' : 'orders', arguments: '{}' } }
      ] } }] });
    },
    now: () => new Date(Date.now() + clockOffset) });
  const previousGroqKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'test-fixture-unused';
  const previousAccounts = process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS;
  const previousProfileAccounts = process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS;
  const previousPaymentSystems = process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS;
  const previousOms = process.env.BOOPAY_VTEX_OMS_ACCOUNTS;
  const previousFeed = process.env.BOOPAY_VTEX_FEED_ACCOUNTS;
  delete process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS;
  delete process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS;
  delete process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS;
  delete process.env.BOOPAY_VTEX_OMS_ACCOUNTS;
  delete process.env.BOOPAY_VTEX_FEED_ACCOUNTS;
  try {
    const merchant = await db.merchant.create({ data: {
      tenantId: 'vtex-tenant', nome: 'Loja VTEX', razao_social: 'Loja VTEX', email: 'vtex@example.invalid',
      consumer_key: 'vtex-test', consumer_secretHash: 'fixture'
    } });
    const integration = await db.integration.create({ data: {
      merchantId: merchant.id, tenantId: 'vtex-tenant', platform: 'vtex', storeUrl: origin,
      tokenHash: hashToken('fixture'), encryptedSecret: ''
    } });
    await db.vtexConnection.create({ data: {
      integrationId: integration.id, account: 'checkoutvtex', salesChannel: 8, seller: 'seller-vtex',
      encryptedKeys: credentials.sealVtexKeys(integration.id, JSON.stringify({ appKey: 'checkout-key', appToken: 'checkout-token' }))
    } });
    const offer = await db.catalogItem.create({ data: {
      integrationId: integration.id, sourceId: 1, revision: 1, storefrontCurrency: 'BRL',
      snapshot: JSON.stringify({ type: 'variable', name: 'Cafeteira', variations: [
        { source_id: 21, sku: 'CAF-PRETA', price: '100.00', stock: null, in_stock: true },
        { source_id: 22, sku: 'CAF-AZUL', price: '50.00', stock: null, in_stock: true }
      ] })
    } });
    const quote = () => app.inject({ method: 'POST', url: '/api/storefront/quotes', payload: { lines: [
      { offerId: offer.id, variantId: 21, revision: '1', quantity: 2 },
      { offerId: offer.id, variantId: 22, revision: '1', quantity: 1 }
    ] } });
    const secondIntegration = await db.integration.create({ data: {
      merchantId: merchant.id, tenantId: 'vtex-tenant', storeUrl: 'https://woo.example.invalid',
      tokenHash: hashToken('woo-fixture'), encryptedSecret: ''
    } });
    await db.catalogItem.create({ data: {
      integrationId: secondIntegration.id, sourceId: 1, revision: 1, storefrontCurrency: 'BRL',
      snapshot: JSON.stringify({ type: 'simple', name: 'Filtro', sku: 'FILTRO-1', price: '10.00', in_stock: true })
    } });
    const discovery = (await app.inject('/api/storefront/offers')).json().items;
    assert.equal(new Set(discovery.map((row: { merchantId: number }) => row.merchantId)).size, 1);
    assert.equal(new Set(discovery.map((row: { checkoutGroup: string }) => row.checkoutGroup)).size, 2);
    assert.equal(discovery.some((row: object) => 'integrationId' in row), false);
    const opened = await quote();
    assert.equal(opened.statusCode, 201, opened.body);
    assert.equal(opened.json().deliveryQuoteAvailable, true);
    assert.equal(opened.json().deliveryQuoteMode, 'postcode');
    assert.equal(opened.json().subtotalCents, 25000);
    assert.equal(opened.json().externalCheckoutAvailable, false);
    const url = '/api/storefront/quotes/' + opened.json().quoteId + '/delivery';
    const cookie = String(opened.headers['set-cookie']).split(';')[0];
    const otherCookie = String((await quote()).headers['set-cookie']).split(';')[0];
    const privacy = await app.inject({ method: 'POST', url, payload: { postcode: '01001000' } });
    assert.equal(privacy.statusCode, 404);
    const send = (payload: object = {}, session = cookie) => app.inject({
      method: 'POST', url, headers: { cookie: session }, payload: { postcode: '01001-000', ...payload }
    });
    assert.equal((await send({}, otherCookie)).statusCode, 404);
    assert.equal(calls, 0);

    await db.integration.update({ where: { id: integration.id }, data: { externalCheckoutEnabled: true } });
    const handoff = (id: string, session: string) => app.inject({
      method: 'POST', url: '/api/storefront/quotes/' + id + '/external-checkout', headers: { cookie: session }
    });
    assert.equal((await handoff(opened.json().quoteId, cookie)).json().error, 'external_checkout_unavailable');
    const eligible = await quote();
    const eligibleId = eligible.json().quoteId;
    const eligibleCookie = String(eligible.headers['set-cookie']).split(';')[0];
    assert.equal(eligible.json().externalCheckoutAvailable, true);
    assert.equal((await handoff(eligibleId, otherCookie)).statusCode, 404);
    for (const response of await Promise.all([handoff(eligibleId, eligibleCookie), handoff(eligibleId, eligibleCookie)])) {
      assert.equal(response.statusCode, 200, response.body);
      const destination = new URL(response.json().url);
      assert.equal(destination.origin, 'https://checkoutvtex.myvtex.com');
      assert.equal(destination.pathname, '/checkout/cart/add');
      assert.deepEqual([...destination.searchParams.entries()], [
        ['sku', '21'], ['qty', '2'], ['seller', 'seller-vtex'], ['sc', '8'],
        ['sku', '22'], ['qty', '1'], ['seller', 'seller-vtex'], ['sc', '8'], ['redirect', 'true']
      ]);
    }
    assert.equal(await db.storefrontQuote.count({ where: { integrationId: integration.id, externalHandoffAt: { not: null } } }), 1);
    await db.integration.update({ where: { id: integration.id }, data: { externalCheckoutEnabled: false } });
    assert.equal((await handoff(eligibleId, eligibleCookie)).json().error, 'external_checkout_unavailable');

    const estimates = await send();
    assert.equal(estimates.statusCode, 200, estimates.body);
    assert.equal(estimates.headers['cache-control'], 'no-store');
    assert.equal(estimates.json().deliveryReviewId, null);
    assert.equal(estimates.json().shippingCents, null);
    assert.deepEqual(estimates.json().packages[0].options.map((option: { rateId: string }) => option.rateId), ['padrao', 'expressa']);
    assert.equal(estimates.json().packages[0].label, 'Cafeteira · CAF-PRETA');
    const selections = [{ packageId: 0, rateId: 'expressa' }, { packageId: 1, rateId: 'padrao' }];
    assert.equal((await send({ selections: selections.slice(0, 1) })).json().error, 'store_shipping_options_changed');
    for (const [name, error] of Object.entries({
      rate: 'store_shipping_options_changed', price: 'offer_revision_changed',
      stock: 'store_shipping_unavailable', seller: 'store_cart_changed', currency: 'native_shipping_unavailable'
    })) {
      fault = name;
      assert.equal((await send({ selections })).json().error, error);
    }
    assert.equal(await db.storefrontDeliveryReview.count(), 0);
    fault = '';
    const confirmed = (await send({ selections })).json();
    assert.equal(confirmed.shippingCents, 2600);
    assert.equal(confirmed.totalCents, 27600);
    assert.equal(confirmed.nativeOrderAvailable, false);
    const review = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: confirmed.deliveryReviewId } });
    assert.equal(review.cartContext.includes('01001000'), false);
    assert.deepEqual(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)), {
      provider: 'vtex', postcode: '01001000', selections
    });
    const read = (session: string) => app.inject({ url: url + '/' + review.id, headers: { cookie: session } });
    assert.equal((await read(otherCookie)).statusCode, 404);
    const owned = await read(cookie);
    assert.equal(owned.json().totalCents, 27600);
    assert.equal(owned.body.includes('01001000'), false);
    assert.equal(cartCalls, 0);

    const previousUcp = process.env.BOOPAY_UCP_CATALOG_STORES;
    const ucpHost = 'checkout.example.invalid';
    const platformUrl = 'https://agent.example.invalid/ucp';
    const checkoutKey = 'x'.repeat(43);
    const platform = {
      url: platformUrl, bearerSha256: hashToken('other-catalog-key'), checkoutApiKeySha256: hashToken(checkoutKey),
      validUntil: new Date(Date.now() + 120_000).toISOString(),
      profile: { ucp: { version: '2026-04-08', services: {}, payment_handlers: {}, capabilities: {
        'dev.ucp.shopping.checkout': [{ version: '2026-04-08' }],
        'dev.ucp.shopping.fulfillment': [{ version: '2026-04-08', config: { supports_multi_group: true } }]
      } } }
    };
    process.env.BOOPAY_UCP_CATALOG_STORES = JSON.stringify([{ origin: 'https://' + ucpHost, merchantId: merchant.id,
      checkout: { termsUrl: 'https://' + ucpHost + '/terms', privacyUrl: 'https://' + ucpHost + '/privacy' },
      platforms: [platform] }]);
    const { app: external } = buildApp({ db, credentialKey: '3'.repeat(64), adminToken: 'a'.repeat(40), vtexTransport });
    try {
      const base = '/ucp/checkout-sessions';
      const headers = { host: ucpHost, 'x-api-key': checkoutKey, 'ucp-agent': 'profile="' + platformUrl + '"' };
      const line_items = [21, 22].map((variant, index) => ({ item: { id: offer.id + ':' + variant + ':1' }, quantity: 2 - index }));
      const draft = await external.inject({ method: 'POST', url: base, headers: { ...headers, 'idempotency-key': 'new-cart' }, payload: { line_items } });
      assert.equal(draft.statusCode, 201, draft.body);
      const draftId: string = draft.json().id;
      const checkoutUrl = base + '/' + draftId;
      const put = (method: object, key: string, cart = line_items) => external.inject({ method: 'PUT', url: checkoutUrl,
        headers: { ...headers, 'idempotency-key': key }, payload: { line_items: cart, fulfillment: { methods: [method] } } });
      const destination = { type: 'shipping', destinations: [{ address_country: 'BR', postal_code: '01001-000' }] };
      const providerBeforePrivateData = calls;
      const privateAddress = await put({
        ...destination, destinations: [{ ...destination.destinations[0], street_address: 'Rua privada' }]
      }, 'unnecessary-private-data');
      assert.equal(privateAddress.statusCode, 400);
      assert.equal(calls, providerBeforePrivateData);
      const badCart = await put(destination, 'wrong-cart', [{ ...line_items[0], quantity: 1 }, line_items[1]]);
      assert.equal(badCart.statusCode, 409, badCart.body);
      const shipping = await put(destination, 'get-rates');
      assert.equal(shipping.statusCode, 200, shipping.body);
      assert.equal(shipping.body.includes('01001000') || shipping.body.includes('01001-000'), false);
      assert.deepEqual(shipping.json().totals, [{ type: 'subtotal', amount: 25000 }]);
      const groups = shipping.json().fulfillment.methods[0].groups;
      assert.deepEqual(groups.map(group => [group.id, group.line_item_ids, group.options.map(option => option.id)]), [
        ['0', ['li_1'], ['padrao', 'expressa']], ['1', ['li_2'], ['padrao']]
      ]);
      assert.deepEqual((await external.inject({ url: checkoutUrl, headers })).json(), shipping.json());
      const selection = { id: 'shipping', type: 'shipping', selected_destination_id: 'destination', groups: [
        { id: '0', selected_option_id: 'expressa' }, { id: '1', selected_option_id: 'padrao' }
      ] };
      assert.equal((await put({ ...selection, groups: selection.groups.slice(0, 1) }, 'partial')).statusCode, 409);
      const approved = await put(selection, 'choose-rates');
      assert.equal(approved.statusCode, 200, approved.body);
      assert.equal(approved.json().status, 'incomplete');
      assert.deepEqual(approved.json().totals, [
        { type: 'subtotal', amount: 25000 }, { type: 'fulfillment', amount: 2600 }, { type: 'total', amount: 27600 }
      ]);
      const beforeRetry = calls;
      assert.deepEqual((await put(selection, 'choose-rates')).json(), approved.json());
      assert.equal(calls, beforeRetry);
      assert.equal((await put(destination, 'choose-rates')).statusCode, 409);
      const persisted = await db.storefrontQuote.findUniqueOrThrow({ where: { id: draftId } });
      assert.ok(persisted.ucpDeliveryState);
      assert.equal(persisted.ucpDeliveryState.includes('01001000'), false);
      assert.deepEqual((await external.inject({ url: checkoutUrl, headers })).json(), approved.json());
      const removed = await external.inject({ method: 'POST', url: checkoutUrl + '/cancel', headers, payload: {} });
      assert.equal(removed.json().status, 'canceled');
      assert.equal((await db.storefrontQuote.findUniqueOrThrow({ where: { id: draftId } })).ucpDeliveryState, null);
      assert.deepEqual((await put(selection, 'choose-rates')).json(), approved.json());
      assert.equal((await put(selection, 'after-cancel')).statusCode, 409);
    } finally {
      if (previousUcp === undefined) delete process.env.BOOPAY_UCP_CATALOG_STORES;
      else process.env.BOOPAY_UCP_CATALOG_STORES = previousUcp;
      await external.close();
    }
    process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS = 'checkoutvtex';
    for (const [name, error] of Object.entries({
      cart_profile: 'store_checkout_unavailable', cart_seller: 'store_cart_changed', cart_id: 'store_cart_changed',
      cart_total: 'offer_revision_changed', cart_sla: 'store_shipping_options_changed'
    })) {
      fault = name;
      assert.equal((await send({ selections })).json().error, error);
    }
    assert.equal(await db.storefrontDeliveryReview.count({ where: { quoteId: opened.json().quoteId } }), 1);
    fault = 'cart_reordered';
    const prepared = await send({ selections });
    assert.equal(prepared.statusCode, 200, prepared.body);
    assert.equal(prepared.json().nativeOrderAvailable, false);
    for (const secret of [cartId, 'rotated-token', 'first-token']) assert.equal(prepared.body.includes(secret), false);
    const stored = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: prepared.json().deliveryReviewId } });
    assert.equal(stored.cartContext.includes('rotated-token'), false);
    assert.deepEqual(JSON.parse(credentials.openDeliveryReview(stored.id, stored.cartContext)).cart, {
      account: 'checkoutvtex', salesChannel: 8, seller: 'seller-vtex',
      orderFormId: cartId, cookies: { 'checkout.vtex.com': '__ofid=' + cartId, CheckoutOrderFormOwnership: 'rotated-token' },
      lines: [
        { id: 21, quantity: 2, unitPriceCents: 10000, rateId: 'expressa', shippingCents: 1700 },
        { id: 22, quantity: 1, unitPriceCents: 5000, rateId: 'padrao', shippingCents: 900 }
      ]
    });
    const beforeVault = calls;
    const quoteId = opened.json().quoteId;
    const ownerHash = hashToken(cookie.slice(cookie.indexOf('=') + 1));
    const payload = {
      provider: 'vtex', reviewId: stored.id, expectedTotalCents: 27600,
      firstName: 'Ana', lastName: 'Teste', email: 'comprador@example.invalid', phone: '(11) 99999-0000', cpf: '123.456.789-09',
      address: { street: 'Rua Modelo', number: '120', neighborhood: 'Centro', city: 'São Paulo', state: 'SP' }
    };
    const vaultUrl = '/api/storefront/quotes/' + quoteId + '/vault';
    const saveVault = (patch = {}, session = cookie) =>
      app.inject({ method: 'POST', url: vaultUrl, headers: { cookie: session }, payload: { ...payload, ...patch } });
    assert.equal((await saveVault({}, otherCookie)).statusCode, 404);
    assert.equal((await saveVault({ reviewId: review.id })).json().error, 'native_order_unavailable');
    assert.equal((await saveVault({ cpf: '111.111.111-11' })).statusCode, 400);
    assert.equal((await saveVault({ cpf: '123.456.789-00' })).statusCode, 400);
    assert.equal((await saveVault({ expectedTotalCents: 1 })).json().error, 'offer_revision_changed');
    const savedVault = await saveVault();
    assert.equal(savedVault.statusCode, 200, savedVault.body);
    assert.equal(savedVault.headers['cache-control'], 'no-store');
    for (const secret of [payload.email, payload.cpf, '12345678909', payload.address.street, cartId, 'rotated-token']) {
      assert.equal(savedVault.body.includes(secret), false);
    }
    const sealed = { reviewId: stored.id, expectedTotalCents: 27600, vaultToken: savedVault.json().vaultToken };
    const openedVault = await readVtexBuyerVault(credentials, quoteId, ownerHash, sealed);
    assert.equal(openedVault.cart.orderFormId, cartId);
    assert.deepEqual(openedVault.clientProfileData, { firstName: 'Ana', lastName: 'Teste', email: payload.email,
      documentType: 'cpf', document: '12345678909', phone: '+5511999990000', isCorporate: false });
    assert.deepEqual(openedVault.address, { ...payload.address, complement: '', addressType: 'residential',
      postalCode: '01001000', country: 'BRA', receiverName: 'Ana Teste', isDisposable: true });
    await assert.rejects(readVtexBuyerVault(credentials, quoteId, 'other-owner', sealed), /vault_unavailable/);
    await assert.rejects(readVtexBuyerVault(credentials, (await quote()).json().quoteId, ownerHash, sealed), /vault_unavailable/);
    await assert.rejects(readVtexBuyerVault(credentials, quoteId, ownerHash, { ...sealed, reviewId: review.id }), /vault_expired_or_changed/);
    await assert.rejects(readVtexBuyerVault(credentials, quoteId, ownerHash, { ...sealed, expectedTotalCents: 1 }), /vault_expired_or_changed/);
    assert.equal((await app.inject({ method: 'POST', url: '/api/storefront/quotes/' + quoteId + '/order',
      headers: { cookie }, payload: { ...sealed, confirmation: true } })).statusCode, 404);
    clockOffset = 5 * 60_000 + 100;
    await assert.rejects(readVtexBuyerVault(credentials, quoteId, ownerHash, sealed), /vault_expired_or_changed/);
    clockOffset = 0;
    assert.equal(calls, beforeVault);
    const prepareUrl = '/api/storefront/quotes/' + quoteId + '/vtex/prepare';
    const attach = (input = sealed, session = cookie, confirmation = true) =>
      app.inject({ method: 'POST', url: prepareUrl, headers: { cookie: session }, payload: { ...input, confirmation } });
    assert.equal((await attach()).json().error, 'native_order_unavailable');
    process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS = 'checkoutvtex';
    assert.equal((await attach(sealed, cookie, false)).statusCode, 400);
    assert.equal((await attach(sealed, otherCookie)).statusCode, 404);
    assert.equal(calls, beforeVault);
    const attached = await attach();
    assert.equal(attached.statusCode, 200, attached.body);
    assert.deepEqual(attached.json(), { status: 'checkout_prepared' });
    assert.equal(attached.headers['cache-control'], 'no-store');
    assert.deepEqual(profileSteps, ['read', 'guest', 'address', 'profile']);
    assert.equal(await db.storefrontOrder.count(), 0);
    const finalReview = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: stored.id } });
    const final = JSON.parse(credentials.openDeliveryReview(stored.id, finalReview.vtexCheckoutContext!));
    assert.equal(final.state, 'ready');
    assert.equal(final.cart.cookies.CheckoutOrderFormOwnership, 'confirmed-token');
    assert.equal(JSON.stringify(final).includes(payload.email), false);
    assert.equal(JSON.stringify(final).includes(payload.address.street), false);
    assert.equal((await attach()).statusCode, 200);
    assert.equal(profileSteps.length, 4);

    fault = '';
    const second = (await send({ selections })).json();
    const newVault = await saveVault({ reviewId: second.deliveryReviewId });
    const newSeal = { ...sealed, reviewId: second.deliveryReviewId, vaultToken: newVault.json().vaultToken };
    fault = 'final_price';
    assert.equal((await attach(newSeal)).json().error, 'offer_revision_changed');
    assert.deepEqual(profileSteps.slice(4), ['read', 'guest', 'address']);
    assert.equal((await attach(newSeal)).json().error, 'store_checkout_review_required');
    fault = 'wrong_payment';
    const orderEndpoint = '/api/storefront/quotes/' + quoteId + '/vtex/order';
    const confirmOrder = (session = cookie, confirmation = true) => app.inject({ method: 'POST', url: orderEndpoint,
      headers: { cookie: session }, payload: { ...sealed, confirmation } });
    assert.equal((await confirmOrder()).json().error, 'native_payment_unavailable');
    process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS = 'checkoutvtex:17';
    assert.equal((await confirmOrder(otherCookie)).statusCode, 404);
    assert.equal((await confirmOrder(cookie, false)).statusCode, 400);
    assert.equal((await confirmOrder()).json().error, 'native_payment_unavailable');
    assert.deepEqual(paymentSteps, ['read']);
    assert.equal(await db.storefrontOrder.count(), 0);
    fault = '';
    const confirmedOrder = await confirmOrder();
    assert.equal(confirmedOrder.statusCode, 200, confirmedOrder.body);
    assert.equal(confirmedOrder.json().state, 'awaiting_store_payment');
    assert.equal(confirmedOrder.json().paid, false);
    assert.equal(confirmedOrder.json().storeOrderName, 'order-test-0001');
    assert.deepEqual((await confirmOrder()).json(), confirmedOrder.json());
    assert.deepEqual(paymentSteps, ['read', 'read', 'select', 'place', 'send', 'process']);
    const statusUrl = '/api/storefront/orders/' + confirmedOrder.json().id;
    assert.equal((await app.inject({ url: statusUrl, headers: { cookie: otherCookie } })).statusCode, 404);
    assert.deepEqual((await app.inject({ url: statusUrl, headers: { cookie } })).json(), confirmedOrder.json());
    assert.equal(omsCalls, 0);
    process.env.BOOPAY_VTEX_OMS_ACCOUNTS = 'checkoutvtex';
    const readOrder = (session = cookie) => app.inject({ url: statusUrl, headers: { cookie: session } });
    assert.equal((await readOrder(otherCookie)).statusCode, 404);
    assert.equal(omsCalls, 0);
    omsStatus = 'payment-approved';
    const history = await app.inject({ url: '/api/storefront/orders', headers: { cookie } });
    assert.equal(history.json().items[0].state, 'processing');
    assert.equal(history.json().items[0].paid, true);
    assert.equal(history.body.includes('nunca-exposto'), false);
    omsStatus = 'payment-pending';
    omsChangedAt = '2026-11-24T00:00:00Z';
    assert.equal((await readOrder()).json().paid, true);
    omsStatus = 'canceled';
    omsChangedAt = '2026-11-24T00:02:00Z';
    for (const fault of ['throttled', 'wrong-group']) {
      omsFault = fault;
      const stale = (await readOrder()).json();
      assert.equal(stale.statusStale, true);
      assert.equal(stale.state, 'processing');
    }
    omsFault = '';
    process.env.BOOPAY_VTEX_FEED_ACCOUNTS = 'checkoutvtex';
    persistedByFeed = confirmedOrder.json().id;
    const invoiceEvent = { handle: 'invoice-event', orderId: 'order-test-0001-01', currentChange: '2026-11-24T00:03:00Z' };
    feedEvents = [invoiceEvent, { handle: 'unrelated', orderId: 'another-order-01' }];
    omsStatus = 'invoiced';
    assert.deepEqual(await syncVtexOrderFeeds(credentials, vtexTransport), { queues: 1, read: 2, committed: 1, deferred: 1, failures: 0 });
    assert.deepEqual(feedCommits, [['unrelated']]);
    assert.equal((await db.storefrontOrder.findUniqueOrThrow({ where: { id: persistedByFeed } })).state, 'processing');
    omsChangedAt = invoiceEvent.currentChange;
    const packageInfo = { type: 'Output', courier: 'Transportadora VTEX', trackingNumber: 'BRVTEXTESTE',
      trackingUrl: 'https://example.invalid/privado', invoiceNumber: 'nota-privada' };
    omsPackages = [
      { ...packageInfo, courierStatus: { finished: false, data: [{ description: 'movimento interno da transportadora' }] } },
      { type: 'Input', trackingNumber: 'devolucao-privada' }
    ];
    feedEvents = [invoiceEvent];
    assert.deepEqual(await syncVtexOrderFeeds(credentials, vtexTransport), { queues: 1, read: 1, committed: 1, deferred: 0, failures: 0 });
    assert.deepEqual(feedCommits, [['unrelated'], ['invoice-event']]);
    assert.equal((await syncVtexOrderFeeds(credentials, vtexTransport)).committed, 1);
    const trackingInfo = [{ number: 'BRVTEXTESTE', company: 'Transportadora VTEX' }];
    assert.deepEqual((await db.storefrontOrder.findUniqueOrThrow({ where: { id: persistedByFeed } })).deliveryTracking,
      [{ status: 'IN_TRANSIT', codes: trackingInfo }]);
    const shipped = await readOrder();
    assert.equal(shipped.json().state, 'invoiced');
    assert.equal(shipped.json().paid, true);
    assert.deepEqual(shipped.json().deliveryTracking, [{ status: 'IN_TRANSIT', codes: trackingInfo }]);
    for (const hidden of ['privado', 'movimento interno', 'devolucao-privada']) assert.ok(!shipped.body.includes(hidden));
    const finalOmsCalls = omsCalls;
    omsPackages = [{ ...packageInfo, courierStatus: { finished: true } }];
    assert.deepEqual((await readOrder()).json().deliveryTracking, [{ status: 'DELIVERED', codes: trackingInfo }]);
    assert.equal(omsCalls, finalOmsCalls + 1);
    omsChangedAt = '2026-11-24T00:01:00Z';
    omsPackages = [{ ...packageInfo, courierStatus: { finished: false, data: [{}] } }];
    assert.deepEqual((await readOrder()).json().deliveryTracking, [{ status: 'DELIVERED', codes: trackingInfo }]);
    omsFault = 'throttled';
    const cachedTracking = (await readOrder()).json();
    assert.equal(cachedTracking.statusStale, true);
    assert.deepEqual(cachedTracking.deliveryTracking, [{ status: 'DELIVERED', codes: trackingInfo }]);
    omsFault = '';
    delete process.env.BOOPAY_VTEX_OMS_ACCOUNTS;
    for (const protocol of ['acp', 'ucp'] as const) {
      const prefix = '/api/storefront/protocols/' + protocol;
      const versions = { 'api-version': checkoutProtocolVersions[protocol] };
      const items = [21, 22].map((variant, index) => ({ id: offer.id + ':' + variant + ':1', quantity: 2 - index }));
      const created = await app.inject({ method: 'POST', url: prefix + '/checkout', headers: versions,
        payload: protocol === 'acp' ? { items } : { line_items: items.map(({ id, quantity }) => ({ item: { id }, quantity })) } });
      assert.equal(created.statusCode, 201, created.body);
      const quoteId = created.json().quoteId;
      const headers = { ...versions, cookie: String(created.headers['set-cookie']).split(';')[0] };
      const path = prefix + '/checkout/' + quoteId;
      assert.equal((await app.inject({ url: path, headers: { ...headers, cookie: otherCookie } })).statusCode, 404);
      const readQuote = await app.inject({ url: path, headers });
      assert.equal(readQuote.statusCode, 200, readQuote.body);
      assert.equal(readQuote.json().protocol, protocol);
      const delivery = await app.inject({ method: protocol === 'acp' ? 'POST' : 'PUT', url: path, headers,
        payload: protocolDeliveryRequest(protocol, { postcode: '01001000' }, selections) });
      assert.equal(delivery.statusCode, 200, delivery.body);
      const data = { ...payload, reviewId: delivery.json().deliveryReviewId };
      const legacy = '/api/storefront/quotes/' + quoteId;
      assert.equal((await app.inject({ method: 'POST', url: legacy + '/vault', payload: data, headers })).statusCode, 404);
      const vault = await app.inject({ method: 'POST', url: path + '/vault', payload: data, headers });
      assert.equal(vault.statusCode, 200, vault.body);
      assert.deepEqual(Object.keys(vault.json()), ['vaultToken']);
      const complete = { provider: 'vtex', confirmation: true, reviewId: data.reviewId,
        expectedTotalCents: data.expectedTotalCents, vaultToken: vault.json().vaultToken };
      const call = (payload: object, requestHeaders = headers) =>
        app.inject({ method: 'POST', url: path + '/complete', headers: requestHeaders, payload });
      assert.equal((await call({ ...complete, confirmation: false })).statusCode, 400);
      assert.equal((await call(complete, { ...headers, cookie: otherCookie })).statusCode, 404);
      assert.equal((await app.inject({ method: 'POST', url: legacy + '/vtex/order', payload: complete, headers })).statusCode, 404);
      const start = paymentSteps.length;
      const order = await call(complete);
      assert.equal(order.statusCode, 200, order.body);
      assert.equal(order.json().state, 'awaiting_store_payment');
      assert.equal(order.json().paid, false);
      assert.deepEqual((await call(complete)).json(), order.json());
      assert.deepEqual(paymentSteps.slice(start), ['read', 'select', 'place', 'send', 'process']);
      const status = prefix + '/orders/' + order.json().id;
      const cancellation = await app.inject({ method: 'POST', url: path + '/cancel', headers });
      assert.equal(cancellation.statusCode, 409);
      assert.equal(cancellation.json().error, 'checkout_already_submitted');
      assert.equal((await app.inject({ url: status, headers: { ...headers, cookie: otherCookie } })).statusCode, 404);
      assert.deepEqual((await app.inject({ url: status, headers })).json(), order.json());
      const history = (cookie: string) => app.inject({ method: 'POST', url: '/api/storefront/chat/turn', headers: { cookie },
        payload: { message: 'Como está meu pedido?', offers: [], bags: [] } });
      const ownerHistory = await history(headers.cookie);
      assert.equal(ownerHistory.statusCode, 200, ownerHistory.body);
      assert.equal(ownerHistory.json().orders[0]?.id, order.json().id);
      const otherHistory = await history(otherCookie);
      assert.equal(otherHistory.statusCode, 200, otherHistory.body);
      assert.ok(!otherHistory.json().orders.some((entry: { id: string }) => entry.id === order.json().id));
      const specific = (cookie: string, orderId: string) => app.inject({
        method: 'POST', url: '/api/storefront/chat/turn', headers: { cookie },
        payload: { message: 'Como está meu pedido ' + orderId + '?', offers: [], bags: [] }
      });
      const ownerStatus = await specific(headers.cookie, order.json().id);
      assert.equal(ownerStatus.statusCode, 200, ownerStatus.body);
      assert.deepEqual(ownerStatus.json().orders, [{ ...order.json(), seller: 'Loja VTEX' }]);
      const outsiderStatus = await specific(otherCookie, order.json().id);
      const unknownStatus = await specific(headers.cookie, '65a696fa-0cae-492b-a905-5b42eb489fbc');
      assert.equal(outsiderStatus.statusCode, 200);
      assert.equal(unknownStatus.statusCode, 200);
      assert.deepEqual(outsiderStatus.json(), unknownStatus.json());
      assert.deepEqual(unknownStatus.json().orders, []);
    }
    await db.integration.update({ where: { id: integration.id }, data: { revokedAt: new Date() } });
    assert.equal((await send()).json().error, 'native_shipping_unavailable');
    await assert.rejects(readVtexBuyerVault(credentials, quoteId, ownerHash, sealed), /native_order_unavailable/);
  } finally {
    if (previousGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousGroqKey;
    if (previousAccounts === undefined) delete process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS;
    else process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS = previousAccounts;
    if (previousProfileAccounts === undefined) delete process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS;
    else process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS = previousProfileAccounts;
    if (previousPaymentSystems === undefined) delete process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS;
    else process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS = previousPaymentSystems;
    if (previousOms === undefined) delete process.env.BOOPAY_VTEX_OMS_ACCOUNTS;
    else process.env.BOOPAY_VTEX_OMS_ACCOUNTS = previousOms;
    if (previousFeed === undefined) delete process.env.BOOPAY_VTEX_FEED_ACCOUNTS;
    else process.env.BOOPAY_VTEX_FEED_ACCOUNTS = previousFeed;
    await app.close();
    await dispose();
  }
});
