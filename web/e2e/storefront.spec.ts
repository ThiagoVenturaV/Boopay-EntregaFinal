import { expect, test } from '@playwright/test';

test('compra de um vendedor e acompanha a entrega na mesma conversa', async ({ page, request, isMobile }) => {
  await page.goto('/app');
  async function send(message: string) {
    await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill(message);
    await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  }
  await send('Estou procurando por E2E-CAF-21');
  const green = page.getByRole('article').filter({ has: page.getByText('Casa Verde', { exact: true }) });
  const blue = page.getByRole('article').filter({ has: page.getByText('Casa Azul', { exact: true }) });
  await expect(green.getByText(/129,00/)).toBeVisible();
  await expect(blue.getByText(/149,00/)).toBeVisible();
  const filtered = page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message.startsWith('Só as disponíveis'));
  await send('Só as disponíveis de até R$ 140, da mais barata para a mais cara.');
  expect(await (await filtered).json()).toMatchObject({ intent: { kind: 'search', maxPriceCents: 14000, inStockOnly: true },
    found: { items: [{ seller: 'Casa Verde', priceCents: 12900 }], hasMore: false } });
  await expect(blue).toHaveCount(0);
  await send('Estou procurando por E2E-CAF-21');
  await expect(blue.getByText(/149,00/)).toBeVisible();

  await send('Qual é a garantia?');
  await expect(page.getByText(/Diga de qual oferta/)).toBeVisible();
  await send('Pode perguntar E2E-CAF-21 da Casa Azul: qual é a garantia?');
  await expect(page.getByText(/Consulte a garantia com a Casa Azul/)).toBeVisible();
  const playbook = page.waitForResponse(response => response.url().endsWith('/sales-answer') &&
    response.request().postDataJSON().topic === 'warranty');
  await send('Pode perguntar E2E-CAF-21 da Casa Azul: e se parar de funcionar?');
  expect(await (await playbook).json()).toMatchObject({ seller: 'Casa Azul', answer: 'Consulte a garantia com a Casa Azul.' });
  await expect(page.getByText(/Consulte a garantia com a Casa Azul/)).toBeVisible();
  await expect(page.getByText(/Garantia de 12 meses na Casa Verde/)).toHaveCount(0);
  await send('Pode perguntar E2E-CAF-21 da Casa Verde: qual é a garantia?');
  await expect(page.getByText(/Garantia de 12 meses na Casa Verde/)).toBeVisible();

  await send('Coloque duas unidades dessa oferta');
  await send('Pode colocar E2E-CAF-21 da Casa Azul na sacola?');
  const bag = page.getByRole('region', { name: 'Sacola da Casa Verde' });
  const otherBag = page.getByRole('region', { name: 'Sacola da Casa Azul' });
  await expect(otherBag.getByText('Cafeteira da bancada · E2E-CAF-21')).toBeVisible();
  await expect(bag.getByText(/2 unidades/)).toBeVisible();
  await send('Pode tirar E2E-CAF-21 da Casa Azul da sacola?');
  await expect(otherBag).toHaveCount(0);
  const protocol = isMobile ? 'ucp' : 'acp';
  const opened = page.waitForResponse(response =>
    response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message.includes('conferir a sacola'));
  await send('Pode conferir a sacola da Casa Verde' + (isMobile ? ' pelo UCP?' : '?'));
  const quote = await opened;
  expect(quote.status()).toBe(200);
  const turn = await quote.json();
  expect(turn).toMatchObject({
    intent: { kind: protocol + '_create_checkout' }, provider: 'groq:qwen/qwen3.8-27b',
    checkoutResult: { status: 'opened', quote: { protocol, protocolVersion: isMobile ? '2026-04-08' : '2026-04-17' } }
  });
  const { quoteId } = turn.checkoutResult.quote;
  const paymentResponse = () => page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message === 'Quais são as formas de pagamento?');
  const beforePayment = paymentResponse();
  await send('Quais são as formas de pagamento?');
  expect(await (await beforePayment).json()).toMatchObject({ paymentOptions: { status: 'needs_delivery', external: false } });
  await send('Quanto fica o frete?');
  await expect(page.getByText('Qual é o CEP de entrega?')).toBeVisible();
  const adapterPath = '/api/storefront/protocols/' + protocol + '/checkout/' + quoteId;
  const headers = { 'API-Version': isMobile ? '2026-04-08' : '2026-04-17' };
  expect((await request.get(adapterPath, { headers })).status()).toBe(404);
  const read = await page.context().request.get(adapterPath, { headers });
  expect(read.ok()).toBe(true);
  expect(await read.json()).toMatchObject({ quoteId, protocol, seller: 'Casa Verde' });
  const method = isMobile ? 'PUT' : 'POST';
  const deliveryResponse = () => page.waitForResponse(response =>
    response.url().endsWith(adapterPath) && response.request().method() === method);
  const estimated = deliveryResponse();
  await send('CEP 01001-000');
  expect((await estimated).ok()).toBe(true);
  await expect(bag.getByRole('option', { name: /3 dias úteis/ })).toHaveCount(1);
  const saved = deliveryResponse();
  await send('Quero usar o frete opção 1');
  const confirmed = await saved;
  expect(confirmed.ok()).toBe(true);
  const { deliveryReviewId } = await confirmed.json();
  const payload = confirmed.request().postDataJSON();
  expect(payload.checkout).toMatchObject(isMobile
    ? { fulfillment: { methods: [{ groups: [{ id: '0', selected_option_id: 'normal' }] }] } }
    : { selected_fulfillment_options: [{ shipping: { option_id: '0:normal' } }] });
  await expect(bag.getByText(/Frete.*9,00.*Total estimado.*267,00/)).toBeVisible();
  const afterPayment = paymentResponse();
  await send('Quais são as formas de pagamento?');
  const payment = await afterPayment;
  expect(await payment.json()).toMatchObject({ intent: { kind: 'checkout_payment_options' },
    paymentOptions: { status: 'reviewed', external: false, paymentMode: 'vtex_manual' } });
  await expect(page.getByText(/Esta revisão permite confirmar o pedido por nota promissória/)).toBeVisible();
  const inaccessiblePayment = await request.post('/api/storefront/chat/turn', { data: payment.request().postDataJSON() });
  expect(await inaccessiblePayment.json()).toMatchObject({ paymentOptions: { status: 'missing' } });

  const summaryResponse = page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message === 'Quanto ficou com o frete?');
  await send('Quanto ficou com o frete?');
  const summary = await summaryResponse;
  expect(summary.request().postDataJSON().checkoutReference).toEqual({ protocol, quoteId, reviewId: deliveryReviewId });
  expect(await summary.json()).toMatchObject({ intent: { kind: 'checkout_summary' },
    checkoutSummary: { seller: 'Casa Verde', subtotalCents: 25800, shippingCents: 900, totalCents: 26700 } });
  await expect(page.getByText(/Total da revisão de.*267,00/)).toBeVisible();
  const summaryPayload = summary.request().postDataJSON();
  const outsider = await request.post('/api/storefront/chat/turn', { data: summaryPayload });
  expect(await outsider.json()).toMatchObject({ checkoutSummary: null });
  const mismatched = await page.context().request.post('/api/storefront/chat/turn', {
    data: { ...summaryPayload, checkoutReference: { ...summaryPayload.checkoutReference, protocol: isMobile ? 'acp' : 'ucp' } }
  });
  expect(await mismatched.json()).toMatchObject({ checkoutSummary: null });

  const reviewPath = '/api/storefront/quotes/' + quoteId + '/delivery/' + deliveryReviewId;
  const owner = await page.context().request.get(reviewPath);
  expect(owner.ok()).toBe(true);
  const review = await owner.json();
  expect(review).toMatchObject({ deliveryReviewId, shippingCents: 900, totalCents: 26700 });
  expect(review).not.toHaveProperty('cart');
  expect(review).not.toHaveProperty('orderFormId');
  expect((await request.get(reviewPath)).status()).toBe(404);
  expect((await request.fetch(adapterPath, { method, data: payload, headers })).status()).toBe(404);
  expect((await page.context().request.fetch(adapterPath, { method, data: payload,
    headers: { 'API-Version': '2026-01-01' } })).status()).toBe(400);
  const otherProtocol = isMobile ? 'acp' : 'ucp';
  const wrongProtocol = await page.context().request.fetch('/api/storefront/protocols/' + otherProtocol + '/checkout/' + quoteId, {
    method: isMobile ? 'POST' : 'PUT',
    headers: { 'API-Version': isMobile ? '2026-04-17' : '2026-04-08' },
    data: { checkout: isMobile ? { fulfillment_details: { address: { country: 'BR', postal_code: '01001000' } } }
      : { fulfillment: { methods: [{ type: 'shipping', selected_destination_id: 'destination',
        destinations: [{ id: 'destination', address_country: 'BR', postal_code: '01001000' }] }] } } }
  });
  expect(wrongProtocol.status()).toBe(404);
  const legacy = await page.context().request.post('/api/storefront/quotes/' + quoteId + '/delivery', {
    data: { postcode: '01001000' }
  });
  expect(legacy.status()).toBe(404);

  const history = page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message === 'Como está meu pedido?');
  await send('Como está meu pedido?');
  expect(await (await history).json()).toMatchObject({ intent: { kind: 'orders' }, orders: [] });
  await expect(page.getByRole('region', { name: 'Seus pedidos' })).toBeVisible();
  await send('Como está meu pedido 65a696fa-0cae-492b-a905-5b42eb489fbc?');
  await expect(page.getByText(/Não encontrei esse pedido nesta sessão/)).toBeVisible();

  for (const [name, value] of Object.entries({ Nome: 'Ana', Sobrenome: 'Teste', CPF: '123.456.789-09' })) {
    await bag.getByLabel(name, { exact: true }).fill(value);
  }
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  for (const [name, value] of Object.entries({ 'E-mail': 'comprador@example.invalid', Telefone: '11999999999' })) {
    await bag.getByLabel(name, { exact: true }).fill(value);
  }
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  for (const [name, value] of Object.entries({
    Rua: 'Rua Modelo', Número: '120', Bairro: 'Centro', Cidade: 'São Paulo', UF: 'SP'
  })) await bag.getByLabel(name, { exact: true }).fill(value);
  const vault = page.waitForResponse(response => response.url().endsWith(adapterPath + '/vault'));
  await bag.getByRole('button', { name: 'Guardar dados no cofre' }).click();
  const sealed = await vault;
  expect(sealed.ok()).toBe(true);
  expect(Object.keys(await sealed.json())).toEqual(['vaultToken']);
  await expect(bag.getByText(/Dados protegidos/)).toBeVisible();
  const complete = page.waitForResponse(response => response.url().endsWith(adapterPath + '/complete'));
  await send('Confirmo o pedido');
  const submitted = await complete;
  expect(submitted.ok()).toBe(true);
  const order = await submitted.json();
  expect(order).toMatchObject({ state: 'awaiting_store_payment', paid: false });
  const completionPayload = submitted.request().postDataJSON();
  expect(completionPayload).toEqual({ confirmation: true, provider: 'vtex', reviewId: deliveryReviewId, expectedTotalCents: 26700,
    vaultToken: (await sealed.json()).vaultToken });
  await expect(bag.getByText('Pagamento pendente na loja.')).toBeVisible();
  const retry = await page.context().request.post(adapterPath + '/complete', { headers, data: completionPayload });
  expect(await retry.json()).toEqual(order);
  const orderPath = '/api/storefront/protocols/' + protocol + '/orders/' + order.id;
  expect((await request.get(orderPath, { headers })).status()).toBe(404);
  expect((await page.context().request.post(adapterPath + '/cancel', { headers })).status()).toBe(409);

  await send('Como está meu pedido ' + order.id + '?');
  const orderHistory = page.getByRole('region', { name: 'Seus pedidos' });
  await expect(orderHistory.getByText('Pagamento confirmado pela loja.')).toBeVisible();
  await expect(orderHistory.getByText('Entrega 1 · Entregue')).toBeVisible();
  await expect(orderHistory.getByText(/Código de rastreio E2E-RASTREIO/)).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);

  const reopened = page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message.includes('conferir a sacola'));
  await send('Pode conferir a sacola da Casa Verde' + (isMobile ? ' pelo UCP?' : '?'));
  const cancelQuoteId = (await (await reopened).json()).checkoutResult.quote.quoteId;
  const cancelPath = '/api/storefront/protocols/' + protocol + '/checkout/' + cancelQuoteId;
  const canceled = page.waitForResponse(response => response.url().endsWith('/api/storefront/chat/turn') &&
    response.request().postDataJSON().message === 'Cancele a revisão da sacola.');
  expect((await request.post(cancelPath + '/cancel', { headers })).status()).toBe(404);
  await send('Cancele a revisão da sacola.');
  expect(await (await canceled).json()).toMatchObject({ intent: { kind: 'checkout_cancel' }, checkoutCancellation: 'canceled' });
  await expect(page.getByText('Revisão cancelada. Os produtos continuam na sua sacola.')).toBeVisible();
  await expect(bag.getByText(/2 unidades/)).toBeVisible();
  const canceledQuote = await page.context().request.get(cancelPath, { headers });
  const canceledView = await canceledQuote.json();
  expect(canceledView).toMatchObject({ quoteId: cancelQuoteId, status: 'canceled' });
  expect(await (await page.context().request.post(cancelPath + '/cancel', { headers })).json()).toEqual(canceledView);
  expect((await page.context().request.fetch(cancelPath, { method, data: payload, headers })).status()).toBe(404);
  expect((await page.context().request.post(cancelPath + '/complete', { headers, data: {} })).status()).toBe(404);
});
