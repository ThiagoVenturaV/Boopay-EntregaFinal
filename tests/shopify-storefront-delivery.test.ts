import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createMigratedTestDb } from './helpers/test-database';

test('Shopify keeps the delivery cart private and accepts only current rates for the buyer and destination', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const shop = 'shipping-boopay.myshopify.com';
  const variant = 'gid://shopify/ProductVariant/1234567891234';
  const group = 'gid://shopify/CartDeliveryGroup/abc';
  const cartId = 'gid://shopify/Cart/abcd?key=private-shopify-key';
  const address = { city: 'São Paulo', provinceCode: 'SP', zip: '01001000', countryCode: 'BR' };
  const standard = { handle: 'shopify-standard-handle', title: 'Entrega padrão', deliveryMethodType: 'SHIPPING',
    estimatedCost: { amount: '12.70', currencyCode: 'BRL' } };
  let calls = 0;
  let fault = '';
  let draftCreates = 0;
  let draftCompletions = 0;
  let draftReference = '';
  let adminFault = '';
  let providerOrder: object | null = null;
  const draftId = 'gid://shopify/DraftOrder/12345678901234';
  const finished = { id: 'gid://shopify/Order/9876543210987', name: '#1021', displayFinancialStatus: 'PENDING',
    displayFulfillmentStatus: 'UNFULFILLED', cancelledAt: null };
  const adminTransport: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('X-Shopify-Access-Token'), 'private-admin-token');
    assert.equal(init?.redirect, 'error');
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes('paymentTermsTemplates')) return Response.json({ data: { paymentTermsTemplates: [
      { id: 'gid://shopify/PaymentTermsTemplate/1', paymentTermsType: 'RECEIPT' }
    ] } });
    if (query.includes('draftOrderCreate')) {
      draftCreates++;
      assert.equal(variables.input.visibleToCustomer, false);
      assert.deepEqual(variables.input.lineItems, [{ variantId: variant, quantity: 2 }]);
      assert.equal(variables.input.email, 'comprador@example.invalid');
      assert.equal(variables.input.shippingAddress.zip, '01001000');
      assert.equal(variables.input.shippingLine.priceWithCurrency.amount, '12.70');
      assert.equal(variables.input.paymentTerms.paymentTermsTemplateId, 'gid://shopify/PaymentTermsTemplate/1');
      draftReference = variables.input.tags[0];
      return Response.json({ data: { draftOrderCreate: { userErrors: [], draftOrder: { id: draftId } } } });
    }
    assert.deepEqual(variables, { id: draftId });
    if (query.includes('BoopayVerifyDraft')) {
      const moneyBag = (amount: string) => ({ presentmentMoney: { amount, currencyCode: 'BRL' } });
      return Response.json({ data: { draftOrder: {
        id: draftId, status: 'OPEN', tags: [draftReference],
        paymentTerms: { paymentTermsType: 'RECEIPT' }, totalPriceSet: moneyBag(adminFault === 'total' ? '97.50' : '95.70'),
        totalLineItemsPriceSet: moneyBag('80.00'), totalShippingPriceSet: moneyBag('12.70'),
        lineItems: { pageInfo: { hasNextPage: false }, nodes: [
          { variant: { id: variant }, quantity: 2, originalUnitPriceSet: moneyBag('40.00') }
        ] }
      } } });
    }
    if (query.includes('draftOrderComplete')) {
      draftCompletions++;
      assert.equal(query.includes('paymentPending'), false);
      providerOrder = finished;
      if (adminFault === 'response_lost') return new Response(null, { status: 504 });
      return Response.json({ data: { draftOrderComplete: { userErrors: [], draftOrder: { id: draftId, order: providerOrder } } } });
    }
    assert.match(query, /BoopayDraftStatus/);
    assert.match(query, /fulfillments\(first: 20\).*trackingInfo\(first: 10\)/);
    if (adminFault === 'status_unavailable') return new Response(null, { status: 503 });
    return Response.json({ data: { draftOrder: { id: draftId, order: providerOrder } } });
  };
  const shopifyTransport: typeof fetch = async (input, init) => {
    if (input === 'https://' + shop + '/admin/api/2026-10/graphql.json') return adminTransport(input, init);
    calls++;
    assert.equal(input, 'https://' + shop + '/api/2026-10/graphql.json');
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    assert.equal(headers.has('Authorization'), false);
    assert.equal(headers.has('X-Shopify-Access-Token'), false);
    assert.equal(headers.has('X-Shopify-Storefront-Access-Token'), false);

    const { query, variables } = JSON.parse(String(init?.body));
    const selecting = query.includes('cartSelectedDeliveryOptionsUpdate');
    const operation = selecting ? 'cartSelectedDeliveryOptionsUpdate' : 'cartCreate';
    assert.deepEqual(variables, selecting ? {
      cartId, options: [{ deliveryGroupId: group, deliveryOptionHandle: standard.handle }]
    } : { input: {
      lines: [{ merchandiseId: variant, quantity: 2 }], buyerIdentity: { countryCode: 'BR' },
      delivery: { addresses: [{ address: { deliveryAddress: address }, selected: true,
        oneTimeUse: true, validationStrategy: 'COUNTRY_CODE_ONLY' }] }
    } });
    const money = (amount: string) => ({ amount, currencyCode: fault === 'currency' ? 'USD' : 'BRL' });
    return Response.json({ data: { [operation]: {
      userErrors: [], warnings: fault === 'warning' ? [{ code: 'MERCHANDISE_NOT_ENOUGH_STOCK' }] : [],
      cart: {
        id: fault === 'cart' ? cartId + '-different' : cartId,
        lines: { pageInfo: { hasNextPage: false }, nodes: [{
          quantity: fault === 'quantity' ? 1 : 2,
          merchandise: { id: variant, requiresShipping: true },
          cost: { amountPerQuantity: money(fault === 'price' ? '41' : '40.00') }
        }] },
        deliveryGroups: { pageInfo: { hasNextPage: false },
          nodes: [{
            id: group,
            cartLines: { pageInfo: { hasNextPage: false }, nodes: [{ merchandise: { id: variant } }] },
            deliveryOptions: [{ ...standard, handle: 'pickup', deliveryMethodType: 'PICK_UP' }, standard],
            selectedDeliveryOption: selecting && fault !== 'rate' ? standard : null
          }]
        },
        cost: { subtotalAmount: money('80.00'), totalAmount: money(selecting ? '95.70' : '80.00') }
      }
    } } });
  };

  const { app, credentials, tenantAccess } = buildApp({ db, credentialKey: '8'.repeat(64), adminToken: 'a'.repeat(40), shopifyTransport });
  const savedAllowlist = process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS;
  delete process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS;
  try {
    const merchant = await db.merchant.create({ data: {
      tenantId: 'shopify-tenant', nome: 'Loja Shopify', razao_social: 'Loja Shopify', email: 'shopify@example.invalid',
      consumer_key: 'shopify-fixture', consumer_secretHash: 'fixture'
    } });
    const integration = await db.integration.create({ data: {
      merchantId: merchant.id, tenantId: 'shopify-tenant', platform: 'shopify', storeUrl: 'https://' + shop,
      tokenHash: hashToken('shopify-fixture'), encryptedSecret: ''
    } });
    await db.shopifyConnection.create({ data: {
      integrationId: integration.id, shop, tokenBundle: 'private-admin-credential',
      accessExpiresAt: new Date(), refreshExpiresAt: new Date()
    } });
    const identity = await db.shopifyCatalogIdentity.create({ data: { shop, remoteId: variant } });
    const offer = await db.catalogItem.create({ data: {
      integrationId: integration.id, sourceId: 500, revision: 1, storefrontCurrency: 'BRL',
      snapshot: JSON.stringify({ type: 'variable', name: 'Cafeteira', variations: [
        { source_id: identity.id, sku: 'CAF-SHOPIFY', price: '40.00', stock: null, in_stock: true }
      ] })
    } });

    const openQuote = () => app.inject({ method: 'POST', url: '/api/storefront/quotes', payload: { lines: [
      { offerId: offer.id, variantId: identity.id, revision: '1', quantity: 2 }
    ] } });
    const opened = await openQuote();
    assert.equal(opened.statusCode, 201, opened.body);
    assert.equal(opened.json().deliveryQuoteMode, 'address');
    const quoteId = opened.json().quoteId;
    const url = '/api/storefront/quotes/' + quoteId + '/delivery';
    const cookieFrom = (result: Awaited<typeof opened>) => String(result.headers['set-cookie']).split(';')[0];
    const cookie = cookieFrom(opened);
    const otherCookie = cookieFrom(await openQuote());
    const send = (payload: object = {}, session = cookie) => app.inject({
      method: 'POST', url, headers: { cookie: session },
      payload: { postcode: '01001-000', city: 'São Paulo', state: 'SP', ...payload }
    });
    assert.equal((await send({}, otherCookie)).statusCode, 404);
    assert.equal(calls, 0);

    const estimate = await send();
    assert.equal(estimate.statusCode, 200, estimate.body);
    assert.equal(estimate.headers['cache-control'], 'no-store');
    assert.equal(estimate.body.includes('private-shopify-key'), false);
    assert.equal(estimate.body.includes(standard.handle), false);
    const initial = estimate.json();
    assert.equal(initial.deliveryReviewId, null);
    assert.equal(initial.totalCents, null);
    assert.deepEqual(initial.packages[0].options.map((option: { name: string }) => option.name), ['Entrega padrão']);
    assert.deepEqual(initial.packages[0].lineIndexes, [0]);
    const firstChoice = { deliveryDraftId: initial.deliveryDraftId,
      selections: [{ packageId: 0, rateId: initial.packages[0].options[0].rateId }] };
    assert.equal((await send({ ...firstChoice, city: 'Santos' })).json().error, 'store_shipping_options_changed');
    assert.equal((await send({ ...firstChoice, selections: [{ packageId: 0, rateId: standard.handle }] })).statusCode, 409);
    assert.equal(calls, 1);

    const current = (await send()).json();
    assert.notEqual(current.deliveryDraftId, initial.deliveryDraftId);
    assert.equal((await send(firstChoice)).statusCode, 409);
    assert.equal(calls, 2);
    const selection = { ...firstChoice, deliveryDraftId: current.deliveryDraftId };
    for (const [name, error] of Object.entries({
      cart: 'store_cart_changed', quantity: 'store_cart_changed', price: 'offer_revision_changed',
      rate: 'store_shipping_options_changed', currency: 'store_quote_unavailable', warning: 'store_quote_unavailable'
    })) {
      fault = name;
      assert.equal((await send(selection)).json().error, error);
    }
    assert.equal(await db.storefrontDeliveryReview.count(), 0);
    fault = '';
    const reviewed = await send(selection);
    assert.equal(reviewed.statusCode, 200, reviewed.body);
    const confirmed = reviewed.json();
    assert.equal(confirmed.shippingCents, 1270);
    assert.equal(confirmed.totalCents, 9570);
    assert.equal(confirmed.nativeOrderAvailable, false);
    const stored = await db.storefrontQuote.findUniqueOrThrow({ where: { id: quoteId } });
    assert.equal(stored.shopifyDeliveryDraft?.includes('private-shopify-key'), false);
    assert.equal(JSON.parse(credentials.openShopifyDeliveryDraft(quoteId, stored.shopifyDeliveryDraft!)).cartId, cartId);
    const review = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: confirmed.deliveryReviewId } });
    assert.equal(review.cartContext.includes('private-shopify-key'), false);
    assert.equal(JSON.parse(credentials.openDeliveryReview(review.id, review.cartContext)).cartId, cartId);
    assert.equal((await app.inject({ url: url + '/' + review.id, headers: { cookie: otherCookie } })).statusCode, 404);
    const owned = await app.inject({ url: url + '/' + review.id, headers: { cookie } });
    assert.equal(owned.json().totalCents, 9570);
    assert.equal(owned.body.includes('private-shopify-key'), false);

    const writer = await tenantAccess.provision({ display_name: 'Lojista Shopify', grants: [{ merchant_id: merchant.id, role: 'writer' }] });
    const merchantHeaders = { authorization: 'Bearer ' + writer.token };
    const settings = '/v1/operator/stores/' + merchant.id + '/external-checkout';
    const toggle = (enabled: boolean) => app.inject({ method: 'PUT', url: settings, headers: merchantHeaders,
      payload: { enabled, integration_id: integration.id } });
    const handoff = (id: string, cookie: string) => app.inject({ method: 'POST',
      url: '/api/storefront/quotes/' + id + '/external-checkout', headers: { cookie } });
    assert.equal((await handoff(quoteId, cookie)).statusCode, 409);
    assert.equal((await toggle(true)).statusCode, 204);
    assert.equal((await toggle(true)).statusCode, 204);
    assert.equal((await handoff(quoteId, cookie)).statusCode, 409);
    const eligible = await openQuote();
    assert.equal(eligible.json().externalCheckoutAvailable, true);
    const eligibleId = eligible.json().quoteId;
    assert.equal((await handoff(eligibleId, otherCookie)).statusCode, 404);
    const expected = { url: 'https://' + shop + '/cart/1234567891234:2' };
    assert.deepEqual((await handoff(eligibleId, cookieFrom(eligible))).json(), expected);
    assert.deepEqual((await handoff(eligibleId, cookieFrom(eligible))).json(), expected);
    const metrics = await app.inject({ url: settings + '/metrics', headers: merchantHeaders });
    assert.deepEqual(metrics.json(), { windowDays: 30, eligibleQuotes: 1, handoffs: 1 });
    assert.equal((await toggle(false)).statusCode, 204);
    assert.equal((await handoff(eligibleId, cookieFrom(eligible))).statusCode, 409);
    assert.equal(await db.portalAudit.count({ where: { merchantId: merchant.id } }), 2);

    process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS = shop;
    assert.equal((await send(selection)).json().nativeOrderAvailable, false);
    await db.shopifyConnection.update({ where: { shop }, data: {
      tokenBundle: credentials.sealShopifyTokens(integration.id, JSON.stringify({
        accessToken: 'private-admin-token', refreshToken: 'private-refresh-token'
      })),
      accessExpiresAt: new Date(Date.now() + 3600_000),
      grantedScopes: ['read_orders', 'write_draft_orders', 'read_payment_terms']
    } });
    async function beginOrder() {
      const opened = await openQuote();
      const cookie = cookieFrom(opened);
      const path = '/api/storefront/quotes/' + opened.json().quoteId;
      const deliver = (extra: object) => app.inject({ method: 'POST', url: path + '/delivery', headers: { cookie }, payload: {
        postcode: '01001-000', city: 'São Paulo', state: 'SP', ...extra
      } });
      const initial = (await deliver({})).json();
      const delivery = (await deliver({ deliveryDraftId: initial.deliveryDraftId,
        selections: [{ packageId: 0, rateId: initial.packages[0].options[0].rateId }] })).json();
      assert.equal(delivery.nativeOrderAvailable, true);
      assert.equal(delivery.nativePaymentMode, 'store_payment');
      const reviewId = delivery.deliveryReviewId;
      const payload = { reviewId, expectedTotalCents: 9570, firstName: 'Ana', lastName: 'Teste', phone: '11999999999',
        email: 'comprador@example.invalid', address: 'Rua Teste 120' };
      const save = (cookie: string) => app.inject({ method: 'POST', url: path + '/vault', headers: { cookie }, payload });
      assert.equal((await save(otherCookie)).statusCode, 404);
      const vault = await save(cookie);
      assert.equal(vault.statusCode, 200, vault.body);
      const submit = (session = cookie) => app.inject({ method: 'POST', url: path + '/order', headers: { cookie: session }, payload: {
        vaultToken: vault.json().vaultToken, reviewId, expectedTotalCents: 9570, confirmation: true
      } });
      assert.equal((await submit(otherCookie)).statusCode, 404);
      return { quoteId: opened.json().quoteId as string, cookie, submit };
    }
    adminFault = 'total';
    const changed = await beginOrder();
    assert.equal((await changed.submit()).json().error, 'offer_revision_changed');
    assert.equal(draftCreates, 1);
    assert.equal(draftCompletions, 0);

    adminFault = 'response_lost';
    const recoverable = await beginOrder();
    const pending = await recoverable.submit();
    assert.equal(pending.statusCode, 200, pending.body);
    assert.equal(pending.json().state, 'reconciliation_required');
    const orderUrl = '/api/storefront/orders/' + pending.json().id;
    assert.equal((await app.inject({ url: orderUrl, headers: { cookie: otherCookie } })).statusCode, 404);
    assert.equal((await recoverable.submit()).json().id, pending.json().id);
    assert.equal(draftCreates, 2);
    assert.equal(draftCompletions, 1);
    const status = () => app.inject({ url: orderUrl, headers: { cookie: recoverable.cookie } });
    const updated = await status();
    assert.equal(updated.json().storeOrderName, '#1021');
    assert.equal(updated.json().state, 'awaiting_store_payment');
    assert.equal(updated.json().paid, false);
    assert.equal(updated.body.includes(draftId), false);
    const trackingInfo = [{ number: 'BR123TESTE', company: 'Transportadora de teste', url: 'https://example.invalid/private' }];
    providerOrder = { ...finished, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', fulfillments: [
      { displayStatus: 'IN_TRANSIT', requiresShipping: true, trackingInfo },
      { displayStatus: 'OUT_FOR_DELIVERY', requiresShipping: true, trackingInfo: [{ number: 'BR456TESTE', company: null }] },
      { displayStatus: 'CANCELED', requiresShipping: true, trackingInfo },
      { displayStatus: 'FULFILLED', requiresShipping: false, trackingInfo }
    ] };
    const paid = await status();
    assert.equal(paid.json().state, 'completed');
    assert.equal(paid.json().paid, true);
    const tracking = [
      { status: 'IN_TRANSIT', codes: [{ number: 'BR123TESTE', company: 'Transportadora de teste' }] },
      { status: 'OUT_FOR_DELIVERY', codes: [{ number: 'BR456TESTE', company: null }] }
    ];
    assert.deepEqual(paid.json().deliveryTracking, tracking);
    adminFault = 'status_unavailable';
    const stale = await status();
    assert.equal(stale.statusCode, 200, stale.body);
    assert.equal(stale.json().statusStale, true);
    assert.deepEqual(stale.json().deliveryTracking, tracking);
    const history = await app.inject({ url: '/api/storefront/orders', headers: { cookie: recoverable.cookie } });
    assert.deepEqual(history.json().items[0].deliveryTracking, tracking);

    adminFault = '';
    assert.equal((await toggle(true)).statusCode, 204);
    const regular = await beginOrder();
    assert.equal((await regular.submit()).json().state, 'awaiting_store_payment');
    assert.equal(draftCompletions, 2);
    assert.equal((await handoff(regular.quoteId, regular.cookie)).json().error, 'native_order_already_requested');
    const redirected = await beginOrder();
    assert.equal((await handoff(redirected.quoteId, redirected.cookie)).statusCode, 200);
    assert.equal((await redirected.submit()).json().error, 'checkout_already_sent_to_store');
    assert.equal(draftCompletions, 2);
    await db.integration.update({ where: { id: integration.id }, data: { revokedAt: new Date() } });
    assert.equal((await send()).json().error, 'native_shipping_unavailable');
  } finally {
    if (savedAllowlist === undefined) delete process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS;
    else process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS = savedAllowlist;
    await app.close();
    await dispose();
  }
});
