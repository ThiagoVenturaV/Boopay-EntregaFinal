import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { parseChatMessage } from '../app/app/chat-message';

const password = 'senha-sintetica-local';
const operatorEmail = 'operador@boopay.local';
const offers = [
  { id: 'offer-a', offerId: '841d4b49-0025-4de0-b244-2d2d4b2a77d1', name: 'Tênis da Loja A', brand: 'Loja A' },
  { id: 'offer-b', offerId: 'c06e1178-974d-4f4e-a033-23cb9bcb7cc0', name: 'Tênis da Loja B', brand: 'Loja B' }
].map(offer => ({
  ...offer, sku: 'SKU-COMPARTILHADO', category: 'Corrida', priceCents: 10000,
  stock: 3, inStock: true, imageUrl: '/products/pulse-runner.png',
  description: 'Oferta de teste', highlights: [], attributes: {}, geoScore: 95, geoSignals: [],
  whyRecommended: 'Catálogo da loja', source: 'woocommerce'
}));

async function signIn(page: Page) {
  await page.getByLabel('E-mail').fill(operatorEmail);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enviar mensagem' })).toBeVisible();
}

test.beforeEach(async ({ page, baseURL }) => {
  const runtimeErrors: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    return route.continue();
  });
  await page.route('**/api/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/storefront/chat/turn') {
      const { message } = route.request().postDataJSON() as { message: string };
      const parsed = parseChatMessage(message);
      const intent = parsed.kind === 'review' ? { ...parsed, kind: 'acp_create_checkout' } : parsed;
      return route.fulfill({ json: { intent, provider: 'fixture' } });
    }
    if (pathname === '/api/auth/demo/login') {
      if (route.request().postDataJSON().password !== password) {
        return route.fulfill({ status: 401, json: { error: 'invalid_demo_credentials' } });
      }
      return route.fulfill({ json: {
        token: 'A'.repeat(43), email: operatorEmail, display_name: 'Operador QA', operator_id: 'operator-qa'
      } });
    }
    if (pathname === '/api/conversations') {
      return route.fulfill({ json: { conversationId: 'conversa-qa', cart: null } });
    }
    if (pathname === '/api/chat/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: [
        ['token', { texto: 'Encontrei duas ofertas.' }],
        ['ui', { tipo: 'product_list', dados: { items: offers } }],
        ['done', { conversationId: 'conversa-qa', provider: 'fixture', latencyMs: 5 }]
      ].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('') });
    }
    const offer = offers.find(item => pathname === `/api/offers/${item.offerId}/sales-answer`);
    if (offer) return route.fulfill({ json: {
      seller: offer.brand, answer: `Orientação publicada da ${offer.brand}`, playbookVersion: 2
    } });
    if (pathname === '/api/buyers/session' && route.request().method() === 'GET') {
      return route.fulfill({ status: 401, json: { error: 'invalid_buyer_account_session' } });
    }
    if (pathname === '/api/storefront/payments/methods' && route.request().method() === 'GET') {
      return route.fulfill({ json: { stripeEnabled: false, methods: ['pix', 'card', 'apple_pay', 'google_pay', 'bacs'] } });
    }
    if (pathname.startsWith('/api/cep/') && route.request().method() === 'GET') {
      return route.fulfill({ status: 404, json: { error: 'cep_not_mocked' } });
    }
    throw new Error(`Chamada à API sem fixture: ${route.request().method()} ${pathname}`);
  });
  await page.route('**/api/portal/shops/stores/*/orders*', route => route.fulfill({ json: { items: [] } }));
  // Verifica também exceções que não alterariam o DOM coberto pelo cenário.
  test.info().annotations.push({ type: 'fixture', description: 'API local simulada com dados sintéticos' });
  errorBuffers.set(page, runtimeErrors);
});

const errorBuffers = new WeakMap<Page, string[]>();
test.afterEach(({ page }) => {
  expect(errorBuffers.get(page), 'Exceções JavaScript da página').toEqual([]);
});

test('landing apresenta planos, alterna renovação e abre o app', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Entre no Boopay' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mensal' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Anual' }).click();
  await expect(page.getByRole('button', { name: 'Anual' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/\/ano · take rate/).first()).toBeVisible();
  const appLinks = page.getByRole('link', { name: 'Abrir o app' });
  await expect(appLinks.first()).toBeVisible();
  const hrefs = await appLinks.evaluateAll(els => els.map(el => el.getAttribute('href')));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs).toEqual(hrefs.map(() => '/app'));
  await expect(page.locator('a[href="/demo"], a[href^="/demo?"]')).toHaveCount(0);
  const documentWidth = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth, viewport: window.innerWidth
  }));
  expect(documentWidth.content).toBeLessThanOrEqual(documentWidth.viewport + 1);
  await page.locator('.bp-hero-actions').getByRole('link', { name: 'Abrir o app' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'O que você procura?' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Experimentar demo' })).toHaveCount(0);
  await expect(page.locator('a[href^="/demo/lojas"]')).toHaveCount(0);
  await page.goto('/demo/app');
  await expect(page).toHaveURL(/\/demo\/app$/);
  await expect(page.getByRole('heading', { name: 'Entrar', exact: true })).toBeVisible();
  await expect(page.getByLabel('E-mail')).toHaveValue('');
  await expect(page.getByLabel('Senha')).toHaveValue('');
  await page.goto('/demo');
  await expect(page).toHaveURL(/\/demo\/app$/);
});

test('cobrança envia o plano e período escolhidos e permite tentar novamente', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/api/billing/checkout', async route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: 'billing_unavailable' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Anual' }).click();
  const plans = page.locator('.bp-gate-card');
  const unlock = plans.getByRole('button', { name: 'Desbloquear', exact: true }).nth(1);
  await unlock.click();
  await expect(page.locator('#entrar').getByRole('alert')).toHaveText('Não abriu o Checkout. Tente de novo.');
  await expect(unlock).toBeEnabled();
  expect(requests).toEqual([{ plan: 'escala', period: 'anual', successPath: '/app?billing=success', cancelPath: '/#entrar' }]);
});

test('login permite recuperar de credenciais inválidas', async ({ page }) => {
  await page.goto('/demo/app');
  await expect(page).toHaveURL(/\/demo\/app$/);
  await page.getByLabel('E-mail').fill(operatorEmail);
  await page.getByLabel('Senha').fill('senha-incorreta-qa');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('E-mail ou senha inválidos.');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Entrar', exact: true })).toHaveCount(0);
});

test('o formulário de login passa pelas regras WCAG A e AA automatizadas', async ({ page }) => {
  await page.goto('/demo/app');
  await expect(page).toHaveURL(/\/demo\/app$/);
  await expect(page.getByRole('heading', { name: 'Entrar', exact: true })).toBeVisible();
  await expect(page.getByLabel('E-mail')).toHaveValue('');
  await expect(page.getByLabel('Senha')).toHaveValue('');
  const result = await new AxeBuilder({ page }).include('form')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))).toEqual([]);
});

test('checkout demo usa cartão de teste e revela Pix no mesmo chat', async ({ page }) => {
  const lines = [{ name: 'Tênis de teste', productRef: 'boo-prod-01', qty: 1, priceCents: 10000,
    imageUrl: '/products/pulse-runner.png' }];
  const cart = { conversationId: 'conversa-qa', lines, itemCount: 1, totalCents: 10000, subtotalCents: 10000,
    discountCents: 0, shippingCents: 0, quoteHash: 'cotacao-qa' };
  const session = { ...cart, id: 'checkout-qa', paymentMethod: 'pix_sandbox', deliveryType: 'standard' };
  const paymentPath = '**/api/demo/checkout/checkout-qa/';
  await page.route('**/api/conversations', route => route.fulfill({ json: { conversationId: cart.conversationId, cart } }));
  await page.route('**/api/cart?*', route => route.fulfill({ json: { ...cart, lines: [], itemCount: 0 } }));
  await page.route('**/api/checkout/sessions', route => route.fulfill({ json: session }));
  await page.route('**/api/checkout/sessions/checkout-qa/delivery', route => route.fulfill({ json: session }));
  await page.route('**/api/checkout/sessions/checkout-qa/payment', route => {
    expect(route.request().postDataJSON().paymentMethod).toBe('pix_sandbox');
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: session });
  });
  await page.route('**/api/checkout/sessions/checkout-qa/complete', route => {
    expect(route.request().postDataJSON()).toMatchObject({ explicitConfirmation: true, quoteHash: session.quoteHash });
    return route.fulfill({ json: { session, order: { id: 'BOO-PEDIDO-QA', totalCents: 10000, status: 'CONFIRMADO',
      steps: [], simulated: true, paymentStatus: 'PAID_SANDBOX' } } });
  });
  await page.route(paymentPath + 'payment-options', route => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: { cards: [{ brand: 'visa', last4: '4242' }], stripeSetupEnabled: true } });
  });
  await page.route(paymentPath + 'card-setup', route => route.fulfill({ json: { url: 'https://checkout.stripe.com/c/pay/cs_test_QA' } }));
  await page.goto('/demo/app');
  await signIn(page);
  await page.getByRole('button', { name: /Revisar e pagar/ }).first().click();
  const checkout = page.getByRole('region', { name: 'Checkout na conversa' });
  await expect(checkout).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await checkout.getByRole('button', { name: /Continuar para Pagamento/ }).click();
  await expect(checkout.getByRole('radio', { name: /VISA final 4242/ })).toBeChecked();
  await checkout.getByRole('button', { name: 'Cadastrar cartão de teste' }).click();
  await expect(checkout.getByRole('link', { name: 'Abrir cadastro na Stripe' })).toHaveAttribute('href', /^https:\/\/checkout\.stripe\.com\//);
  await checkout.getByRole('radio', { name: /Pix/ }).check();
  await expect(checkout.getByRole('button', { name: 'Ir para revisão' })).toBeDisabled();
  await checkout.getByRole('button', { name: 'Gerar Pix' }).click();
  await expect(checkout.getByRole('img', { name: 'QR Code Pix de demonstração' })).toBeVisible();
  await checkout.getByRole('button', { name: 'Ir para revisão' }).click();
  await checkout.getByRole('checkbox', { name: /Confirmação do Pedido/ }).check();
  await checkout.getByRole('button', { name: 'Confirmar sem cobrança' }).click();
  await expect(page.getByText(/registrado sem cobrança/)).toBeVisible();
});

test('painel e perfil mostram erro de acesso sem renderizar dados privados', async ({ page }) => {
  for (const scenario of [
    { path: '/dashboard', api: '/api/dashboard/sandbox', token: 'Token', submit: 'Ver painel',
      error: /Não foi possível carregar o painel/, privateSection: 'Receita' },
    { path: '/perfil', api: '/api/profile/conversa-qa', token: 'Token do operador', submit: 'Ver perfil',
      error: /Não foi possível ler o perfil/, privateSection: 'Identidade e consentimento' }
  ]) {
    await page.route(`**${scenario.api}`, route => route.fulfill({ status: 403, json: { error: 'store_not_authorized' } }));
    await page.goto(scenario.path);
    await page.getByLabel(scenario.token, { exact: true }).fill('token-sintetico');
    if (scenario.path === '/perfil') await page.getByLabel('Id da conversa').fill('conversa-qa');
    const request = page.waitForRequest(req => req.url().endsWith(scenario.api));
    await page.getByRole('button', { name: scenario.submit }).click();
    expect((await request).headers().authorization).toBe('Bearer token-sintetico');
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(scenario.error);
    await expect(page.getByRole('heading', { name: scenario.privateSection })).toHaveCount(0);
  }
});

test('mesmo SKU usa a orientação do vendedor da oferta selecionada', async ({ page }) => {
  await page.goto('/demo/app');
  await expect(page).toHaveURL(/\/demo\/app$/);
  await signIn(page);
  await page.getByLabel("Escreva sua mensagem").fill('Mostre os tênis das duas lojas');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  const dialog = page.getByRole('dialog');
  for (const offer of offers) {
    await page.getByRole('heading', { name: offer.name }).getByRole('button').click();
    await dialog.getByLabel('Pergunte à loja sobre este produto').fill('Serve para corrida?');
    const request = page.waitForRequest(req => req.url().endsWith(`/api/offers/${offer.offerId}/sales-answer`));
    await dialog.getByRole('button', { name: 'Perguntar', exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ question: 'Serve para corrida?' });
    await expect(dialog.getByRole('status')).toHaveText(`${offer.brand} · Orientação publicada da ${offer.brand}`);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`cards da jornada acompanham o tema ${colorScheme}`, async ({ page, isMobile }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/demo/app');
    await signIn(page);

    const responses = [
      { tipo: 'product_list', dados: { items: offers.map(offer => ({ ...offer, imageUrl: '/products/pulse-runner.png' })) }, selector: '.product-card', prompt: 'Quero ver os tênis disponíveis' },
      { tipo: 'kit_card', dados: { id: 'combo', badge: 'Combo', title: 'Kit de corrida', subtitle: 'Seleção da loja', discountPct: 10, bundlePriceCents: 9000, originalTotalCents: 10000, items: [] }, selector: '.kit-card', prompt: 'Tem algum combo?' },
      { tipo: 'checkout', dados: { id: 'cotacao', totalCents: 9000, shippingCents: 0, lines: [{ qty: 1 }] }, selector: '.checkout-agent-widget', prompt: 'Quero revisar o pagamento' },
      { tipo: 'order_tracking', dados: { id: 'BP-1024', externalOrderId: 'BR1024', status: 'Em transporte', totalCents: 9000, steps: [{ code: 'sent', current: true, label: 'Pedido enviado', description: 'A transportadora recebeu o pacote.' }] }, selector: '.order-tracking-widget', prompt: 'Onde está meu pedido?' }
    ];
    for (const { tipo, dados, selector, prompt } of responses) {
      await page.route('**/api/chat/stream', route => route.fulfill({
        contentType: 'text/event-stream',
        body: `event: ui\ndata: ${JSON.stringify({ tipo, dados })}\n\nevent: done\ndata: {"conversationId":"conversa-qa"}\n\n`
      }), { times: 1 });
      await page.getByLabel("Escreva sua mensagem").fill(prompt);
      await page.getByRole('button', { name: 'Enviar mensagem' }).click();
      const card = page.locator(selector).first();
      await expect(card).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await expect(card).toHaveCSS('background-color', colorScheme === 'dark' ? 'rgb(28, 33, 31)' : 'rgb(246, 248, 246)');
      await expect(card).toHaveCSS('background-image', 'none');
      if (isMobile) {
        const dock = await page.locator('.ht-lateral-launcher').boundingBox();
        const thread = await page.locator('.chat-scroll').boundingBox();
        expect(dock!.y + dock!.height).toBeLessThanOrEqual(thread!.y);
      } else {
        for (const selector of ['.msg-meta', '.assistant-meta > span', '.composer-note']) {
          await expect(page.locator(selector).first()).toHaveCSS('font-size', '14px');
        }
      }
      await page.screenshot({ path: info.outputPath(`${tipo}.png`), animations: 'disabled' });
      const result = await new AxeBuilder({ page }).include(selector).withRules(['color-contrast']).analyze();
      expect(result.violations.flatMap(v => v.nodes.map(n => n.failureSummary))).toEqual([]);
      expect(await card.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
    }
  });
}

test('chat e sacola cabem em celulares estreitos e em paisagem', async ({ page, isMobile }, info) => {
  test.skip(!isMobile, 'Exercita as dimensões e os controles por toque.');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/demo/app');
  await signIn(page);
  await page.getByLabel("Escreva sua mensagem").fill('Mostre os tênis');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  const avatar = page.locator('.agent-avatar img').first();
  await expect(avatar).toHaveAttribute('src', '/brand/boo-ghost.svg');
  expect(await avatar.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const selected = offers[1];
  await page.route('**/api/cart', route => route.fulfill({ json: {
    conversationId: 'conversa-qa', lines: [{ ...selected, productRef: selected.id, qty: 1 }],
    itemCount: 1, totalCents: selected.priceCents, subtotalCents: selected.priceCents,
    discountCents: 0, shippingCents: 0
  } }));
  for (const [width, height] of [[320, 568], [375, 667], [667, 375], [932, 430]]) {
    await page.setViewportSize({ width, height });
    const bag = page.getByRole('button', { name: /Abrir sua sacola/ });
    await bag.click();
    const dock = await page.locator('.ht-lateral-launcher').boundingBox();
    const dialog = await page.getByRole('dialog').boundingBox();
    expect(dock!.y + dock!.height).toBeLessThanOrEqual(dialog!.y);
    await page.getByRole('button', { name: 'Fechar', exact: true }).click();
    const composer = page.getByLabel("Escreva sua mensagem");
    await expect(composer).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const launcher = await page.locator('.ht-lateral-launcher').boundingBox();
    const header = await page.locator('.chat-header').boundingBox();
    expect(launcher!.y + launcher!.height).toBeLessThanOrEqual(header!.y + header!.height);
    await avatar.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`chat-${width}.png`), scale: 'css' });
    const offer = page.locator('.product-card').filter({ hasText: selected.name });
    await offer.locator('.product-price').scrollIntoViewIfNeeded();
    await expect(offer.locator('.product-price')).toBeInViewport();
    const request = page.waitForRequest(req => req.url().endsWith('/api/cart'));
    await offer.getByRole('button', { name: /Adicionar/ }).tap();
    expect((await request).postDataJSON()).toMatchObject({ action: 'add', productRef: selected.id });
    await expect(bag).toHaveAccessibleName(/1 ite/);
  }
});

test('cada card do onboarding abre uma recomendação na mesma conversa', async ({ page, isMobile }, info) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/demo/app');
  await signIn(page);
  const goals = page.locator('#onboard-goals');
  await expect(goals.getByRole('button')).toHaveCount(4);
  await expect(goals.getByRole('button').first()).toBeInViewport();
  await page.screenshot({ path: info.outputPath('onboarding.png'), scale: 'css' });
  const cards = [
    ['Corrida e academia', /corrida/], ['Viagem e trabalho', /viagem/],
    ['Home office', /home office/], ['Presentes', /presentes/]
  ] as const;

  for (const [index, [name, prompt]] of cards.entries()) {
    if (index > 0) {
      if (isMobile) {
        await page.getByRole('button', { name: 'Abrir navegação' }).click();
        await page.getByRole('button', { name: 'Ver sugestões de compra' }).click();
      } else {
        await page.getByRole('button', { name: 'Começar', exact: true }).click();
      }
    }
    const request = page.waitForRequest(req => req.url().endsWith('/api/chat/stream'));
    await goals.getByRole('button', { name, exact: true }).click();
    expect((await request).postDataJSON()).toMatchObject({
      conversationId: 'conversa-qa', message: expect.stringMatching(prompt)
    });
    await expect(goals).toBeHidden();
    await expect(page.locator('.msg-user')).toHaveCount(index + 1);
    await expect(page.getByRole('heading', { name: offers[0].name })).toHaveCount(index + 1);
  }
});

test('fechar sugestões preserva a mensagem e permite reabrir o onboarding', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/demo/app');
  await signIn(page);
  const composer = page.getByLabel('Escreva sua mensagem');
  await composer.fill('Estou procurando um presente');
  await page.getByRole('button', { name: 'Fechar sugestões de compra' }).click();
  await expect(page.locator('#onboard-goals')).toBeHidden();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Estou procurando um presente');
  await expect(page.locator('.msg-user')).toHaveCount(0);

  if (isMobile) {
    await page.getByRole('button', { name: 'Abrir navegação' }).click();
    await page.getByRole('button', { name: 'Ver sugestões de compra' }).click();
  } else {
    await page.getByRole('button', { name: 'Começar', exact: true }).click();
  }
  await expect(page.locator('#onboard-goals button')).toHaveCount(4);
  await expect(composer).toHaveValue('Estou procurando um presente');
});

test('laterais do app deixam sugestões e entrega acessíveis', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'Exercita as duas barras laterais do desktop.');
  await page.goto('/demo/app');
  await signIn(page);
  const rail = page.getByRole('complementary', { name: 'Navegação Boopay' });
  await expect(rail.getByRole('link', { name: 'Boopay, início' })).toHaveCSS('border-top-width', '0px');
  await expect(rail.getByText('Privacidade')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fechar sugestões de compra' }).click();
  await rail.getByRole('button', { name: 'Começar', exact: true }).click();
  const first = page.locator('#onboard-goals button').first();
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
  await page.getByRole('button', { name: 'Alternar painel da sacola' }).click();
  const cart = page.getByRole('complementary', { name: 'Sacola e entrega' });
  await expect(cart.getByRole('heading', { name: 'Sua sacola' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('laterais.png'), animations: 'disabled' });
  await cart.getByRole('button', { name: 'Informar CEP de entrega' }).click();
  await expect(page.getByRole('dialog').getByText('Privacidade', { exact: true })).toBeVisible();
});

test('chat de compra abre sugestões e retoma a conversa selecionada', async ({ page }, info) => {
  await page.route('**/api/storefront/offers?*', route => route.fulfill({ json: { hasMore: false, items: [] } }));
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'O que você procura?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Home office' })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.getByRole('region', { name: 'Mensagens da conversa' })).toHaveCSS(
      'background-color', colorScheme === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)'
    );
    const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
    await expect(composer).toBeInViewport();
    await expect(composer).toHaveCSS('border-top-width', '0px');
    await expect(composer).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.screenshot({ path: info.outputPath('chat-inicio-' + colorScheme + '.png'), scale: 'css' });
    const contrast = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
    expect(contrast.violations).toEqual([]);
  }
  await page.getByRole('button', { name: 'Fechar sugestões de compra' }).click();
  await expect(page.getByRole('button', { name: 'Home office' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver sugestões' }).click();
  await page.getByRole('button', { name: 'Home office' }).click();
  const results = page.getByRole('region', { name: 'Resultados da busca' });
  await expect(results.getByText('Poxa, não encontramos esse produto no catálogo no momento. Tente outro nome, categoria ou modelo parecido.')).toBeVisible();
  const history = page.getByRole('complementary', { name: 'Histórico de conversas' });
  if (info.project.name === 'mobile') await page.getByRole('button', { name: 'Conversas', exact: true }).click();
  await history.getByRole('button', { name: 'Nova conversa' }).click();
  await expect(page.getByRole('heading', { name: 'O que você procura?' })).toBeVisible();
  if (info.project.name === 'mobile') await page.getByRole('button', { name: 'Conversas', exact: true }).click();
  await history.getByRole('button', { name: 'teclado' }).click();
  await expect(results.getByText('teclado', { exact: true })).toBeVisible();
  const contrast = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(contrast.violations).toEqual([]);
});

test('chat de compra dita no campo e conversa por voz com o serviço do navegador', async ({ page }) => {
  await page.addInitScript(() => {
    class MockRecognition extends EventTarget {
      constructor() {
        super();
        Object.assign(window, { activeRecognition: this });
      }
      start() { Object.assign(this, { stopped: false }); (this as SpeechRecognitionMock).onstart?.(); }
      stop() { (this as SpeechRecognitionMock).onend?.(); }
      abort() { Object.assign(this, { stopped: true }); }
    }
    type SpeechRecognitionMock = MockRecognition & { onstart?: () => void; onend?: () => void };
    Object.defineProperty(window, 'SpeechRecognition', { value: MockRecognition });
    Object.defineProperty(SpeechSynthesis.prototype, 'speak', {
      value: (utterance: SpeechSynthesisUtterance) => {
        Object.assign(window, { spokenReply: utterance.text });
        utterance.onend?.(new Event('end') as SpeechSynthesisEvent);
      }
    });
  });
  let searchCalls = 0;
  await page.route('**/api/storefront/offers?*', route => {
    searchCalls += 1;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('cafeteira');
    return route.fulfill({ json: { hasMore: false, items: [] } });
  });
  const recognize = (text: string) => page.evaluate(transcript => {
    const service = window as Window & { activeRecognition?: {
      onresult: (event: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void;
      onend?: () => void;
    } };
    if (!service.activeRecognition) throw new Error('Microfone ainda não foi ativado');
    service.activeRecognition.onresult({ results: [{ isFinal: true, 0: { transcript } }] });
    service.activeRecognition.onend?.();
  }, text);

  await page.goto('/app');
  await page.getByRole('button', { name: 'Ditar mensagem' }).click();
  await recognize('cafeteira');
  const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
  await expect(composer).toHaveValue('cafeteira');
  expect(searchCalls).toBe(0);
  await composer.clear();
  await page.getByRole('button', { name: 'Ativar voz ao vivo' }).click();
  await recognize('cafeteira');
  await expect(page.getByText('Poxa, não encontramos esse produto no catálogo no momento. Tente outro nome, categoria ou modelo parecido.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as Window & { spokenReply?: string }).spokenReply))
    .toMatch('não encontramos esse produto');
  await page.getByRole('button', { name: 'Desativar voz ao vivo' }).click();
  await expect(page.getByRole('button', { name: 'Ativar voz ao vivo' })).toHaveAttribute('aria-pressed', 'false');
  expect(searchCalls).toBe(1);
});

for (const demo of [false, true]) test(demo
  ? 'demo rola uma conversa longa dentro da janela'
  : 'app rola uma conversa longa dentro da janela', async ({ page }, info) => {
  await page.route('**/api/storefront/offers?*', route => route.fulfill({ json: { hasMore: false, items: [] } }));
  await page.goto(demo ? '/demo/app' : '/app');
  if (demo) await signIn(page);
  const messages = demo ? page.getByRole('main', { name: 'Histórico da conversa' })
    : page.getByRole('region', { name: 'Mensagens da conversa' });
  const composer = page.getByRole('textbox', { name: demo ? 'Escreva sua mensagem' : 'Mensagem', exact: true });
  const send = page.getByRole('button', { name: 'Enviar mensagem' });
  await expect(composer).toBeInViewport();
  const initialRect = await composer.boundingBox();
  const initialHeight = await messages.evaluate(element => element.clientHeight);
  for (let index = 1; index <= 9; index++) {
    await composer.fill('Pesquisar cafeteira ' + index);
    await send.click();
    await expect(messages.getByText('Pesquisar cafeteira ' + index, { exact: true })).toBeAttached();
  }
  await expect.poll(() => messages.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
  await expect.poll(() => messages.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  if (!demo) await expect(messages.getByRole('status')).toHaveText('Poxa, não encontramos esse produto no catálogo no momento. Tente outro nome, categoria ou modelo parecido.');
  await messages.press('Home');
  await expect.poll(() => messages.evaluate(element => element.scrollTop)).toBeLessThanOrEqual(2);
  await expect(messages.getByText('Pesquisar cafeteira 1', { exact: true })).toBeInViewport();
  await messages.press('End');
  await expect.poll(() => messages.evaluate(element =>
    element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
  await expect(composer).toBeInViewport();
  expect(await composer.boundingBox()).toEqual(initialRect);
  expect(await messages.evaluate(element => element.clientHeight)).toBe(initialHeight);
  expect(await page.evaluate(() => {
    const root = document.scrollingElement!;
    return { scroll: root.scrollTop, extraHeight: root.scrollHeight - root.clientHeight };
  })).toEqual({ scroll: 0, extraHeight: 0 });
  await page.screenshot({ path: info.outputPath('conversa-longa.png'), scale: 'css' });
});

test('comprador pesquisa sem login e pergunta ao vendedor da oferta escolhida', async ({ page }, info) => {
  await page.route('**/api/storefront/offers?*', route => {
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('SKU-COMPARTILHADO');
    return route.fulfill({ json: { hasMore: false, items: offers.map(offer => ({
      ...offer, seller: offer.brand, variantId: null, revision: '1', merchantId: offer.id === 'offer-a' ? 1 : 2
    })) } });
  });
  const storedOffer = offers[1];
  const answerUrl = '/api/storefront/offers/' + storedOffer.offerId + '/sales-answer';
  await page.route('**' + answerUrl, route => route.fulfill({ json: {
    seller: storedOffer.brand, answer: 'Resposta do vendedor selecionado.'
  } }));
  await page.goto('/app');
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('SKU-COMPARTILHADO');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  for (const offer of offers) {
    await expect(page.getByRole('heading', { name: offer.name })).toBeVisible();
    await expect.poll(() => page.getByRole('img', { name: offer.name }).evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  }
  const messages = page.getByRole('region', { name: 'Mensagens da conversa' });
  const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await messages.evaluate(element => element.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath('chat-ofertas-' + colorScheme + '.png'), scale: 'css' });
    const composerPosition = await composer.boundingBox();
    await messages.evaluate(element => element.scrollTo(0, element.scrollHeight));
    await expect(composer).toBeInViewport();
    expect(await composer.boundingBox()).toEqual(composerPosition);
    const contrast = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
    expect(contrast.violations).toEqual([]);
  }
  await page.getByRole('button', { name: 'Perguntar à Loja B sobre ' + storedOffer.name }).click();
  await page.getByLabel('Pergunte à loja sobre este produto').fill('Tem em estoque?');
  const requested = page.waitForRequest(req => req.url().endsWith(answerUrl));
  await page.getByRole('button', { name: 'Perguntar', exact: true }).click();
  expect((await requested).postDataJSON()).toEqual({ question: 'Tem em estoque?' });
  await expect(page.getByText('Loja B · Resposta do vendedor selecionado.')).toBeVisible();
  await page.route('**/api/storefront/quotes', route => {
    expect(route.request().postDataJSON()).toEqual({
      lines: [{ offerId: storedOffer.offerId, variantId: null, revision: '1', quantity: 1 }]
    });
    return route.fulfill({ status: 201, json: {
      seller: storedOffer.brand, subtotalCents: 11900, quoteId: 'revisao-qa', externalCheckoutAvailable: true, deliveryQuoteAvailable: true
    } });
  });
  for (const offer of offers) {
    await page.getByRole('button', { name: 'Adicionar à sacola: ' + offer.name + ', ' + offer.brand }).click();
  }
  await page.getByRole('region', { name: 'Sacola da Loja B' }).getByRole('button', { name: 'Revisar sacola' }).click();
  await expect(page.getByText(/Subtotal da Loja B.*119,00/)).toBeVisible();
  await page.route('**/api/storefront/quotes/revisao-qa/delivery', route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ postcode: '01001-000', state: 'SP', city: 'São Paulo' });
    const express = Boolean(body.selections);
    if (express) expect(body.selections).toEqual([{ packageId: 0, rateId: 'expressa' }]);
    return route.fulfill({ json: {
      deliveryReviewId: express ? 'entrega-qa' : null,
      nativeOrderAvailable: express,
      shippingCents: express ? 2100 : 1400,
      totalCents: express ? 14000 : 13300,
      shippingMethods: [express ? 'Entrega expressa' : 'Entrega padrão'],
      packages: [{ packageId: 0, options: [
        { rateId: 'padrao', name: 'Entrega padrão', selected: !express, shippingCents: 1400 },
        { rateId: 'expressa', name: 'Entrega expressa', selected: express, shippingCents: 2100 }
      ] }]
    } });
  });
  const bag = page.getByRole('region', { name: 'Sacola da Loja B' });
  async function sendMessage(message: string) {
    await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill(message);
    await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  }
  await sendMessage('Meu CPF é 123.456.789-09');
  await expect(page.getByText('Use o cofre do pedido para informar dados pessoais.')).toBeVisible();
  await sendMessage('Cotar frete 01001-000, São Paulo, SP');
  await expect(bag.getByText(/Frete.*14,00.*Total estimado.*133,00/)).toBeVisible();
  await sendMessage('Escolher frete 2');
  await expect(bag.getByText(/Frete.*21,00.*Total estimado.*140,00/)).toBeVisible();
  await expect(bag.getByText('Entrega selecionada para esta revisão.')).toBeVisible();
  await page.route('**/api/storefront/quotes/revisao-qa/vault', route => {
    expect(route.request().postDataJSON()).toMatchObject({
      reviewId: 'entrega-qa', expectedTotalCents: 14000, email: 'ana@example.invalid'
    });
    return route.fulfill({ json: { vaultToken: 'opaque-fixture' } });
  });
  let submittedOrders = 0;
  await page.route('**/api/storefront/quotes/revisao-qa/order', route => {
    submittedOrders++;
    expect(route.request().postDataJSON()).toEqual({
      reviewId: 'entrega-qa', expectedTotalCents: 14000, confirmation: true, vaultToken: 'opaque-fixture'
    });
    return route.fulfill({ json: { id: 'pedido-qa', state: 'awaiting_bank_transfer', storeOrderId: 222, paid: false } });
  });
  await bag.getByLabel('Nome', { exact: true }).fill('Ana');
  await bag.getByLabel('Sobrenome').fill('Teste');
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  await bag.getByLabel('E-mail').fill('ana@example.invalid');
  await bag.getByLabel('Telefone').fill('11999999999');
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  await bag.getByLabel('Rua e número').fill('Rua do Teste 200');
  await bag.getByRole('button', { name: 'Guardar dados no cofre' }).click();
  await expect(bag.getByText(/Dados protegidos/)).toBeVisible();
  await sendMessage('Confirmo o pedido?');
  await expect(page.getByText(/Revise o total, preencha o cofre/)).toBeVisible();
  expect(submittedOrders).toBe(0);
  await sendMessage('Confirmo o pedido');
  await expect(bag.getByText('Confirmação da transferência pendente.')).toBeVisible();
  expect(submittedOrders).toBe(1);
  await page.route('**/api/storefront/orders/pedido-qa', route => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { id: 'pedido-qa', state: 'processing', storeOrderId: 222, paid: true } });
  });
  await bag.getByRole('button', { name: 'Atualizar status' }).click();
  await expect(bag.getByText('Pedido 222. Em processamento.')).toBeVisible();
  await expect(bag.getByText('Pagamento confirmado pela loja.')).toBeVisible();
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('catalogo-publico.png'), fullPage: true, scale: 'css' });
  const checkout = 'https://loja-b.example.invalid/checkout-link/?products=12%3A1';
  await page.route('**/api/storefront/quotes/revisao-qa/external-checkout', route => {
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ json: { url: checkout } });
  });
  await page.route(checkout, route => route.fulfill({ body: 'Checkout da Loja B' }));
  await page.getByRole('button', { name: 'Continuar no site da loja' }).click();
  await expect(page).toHaveURL(checkout);

});

for (const manual of [false, true]) test(manual ? 'comprador confirma nota promissória VTEX pelo cofre e pelo chat'
  : 'comprador cota frete VTEX por CEP e escolhe a tarifa na conversa', async ({ page, isMobile }, info) => {
  const item = {
    offerId: 'oferta-vtex-qa', merchantId: 7, checkoutGroup: 'vtex', seller: 'Loja VTEX', revision: '1', variantId: 21,
    name: 'Cafeteira', sku: 'CAF-PRETA', priceCents: 10000, inStock: true, attributes: { Cor: 'Preta' }
  };
  const other = { ...item, offerId: 'oferta-woo-qa', checkoutGroup: 'woo', name: 'Filtro', sku: 'FILTRO-1' };
  const protocol = isMobile ? 'ucp' : 'acp';
  const version = isMobile ? '2026-04-08' : '2026-04-17';
  const adapter = '/api/storefront/protocols/' + protocol;
  const path = adapter + '/checkout/vtex-qa';
  const quote = { seller: item.seller, subtotalCents: 10000, quoteId: 'vtex-qa',
    externalCheckoutAvailable: false, deliveryQuoteAvailable: true, deliveryQuoteMode: 'postcode' };
  const lines = [{ offerId: item.offerId, variantId: 21, revision: '1', quantity: 1 }];
  if (manual) await page.route('**/api/storefront/chat/turn', route => {
    const request = route.request().postDataJSON();
    if (request.message !== 'Pode conferir a sacola 1?') return route.fallback();
    expect(request.bags[0]).toEqual({ seller: item.seller, lines });
    return route.fulfill({ json: { intent: { kind: protocol + '_create_checkout', groupNumber: 1 }, provider: 'fixture',
      checkoutResult: { status: 'opened', index: 0, quote: { ...quote, protocol } } } });
  });
  await page.route('**/api/storefront/offers?*', route => route.fulfill({ json: { hasMore: false, items: [item, other] } }));
  if (!manual) await page.route('**/api/storefront/quotes', route => {
    expect(route.request().postDataJSON()).toEqual({ lines });
    return route.fulfill({ status: 201, json: quote });
  });
  await page.route(manual ? '**' + path : '**/api/storefront/quotes/vtex-qa/delivery', route => {
    const request = route.request().postDataJSON();
    let selections = request.selections;
    if (manual) {
      expect(route.request().headers()['api-version']).toBe(version);
      if (isMobile) {
        expect(request.checkout.fulfillment.methods[0].destinations[0].postal_code).toBe('01001-000');
        selections = request.checkout.fulfillment.methods[0].groups;
        if (selections) expect(selections).toEqual([{ id: '0', selected_option_id: 'padrao' }]);
      } else {
        expect(request.checkout.fulfillment_details.address.postal_code).toBe('01001-000');
        selections = request.checkout.selected_fulfillment_options;
        if (selections) expect(selections).toEqual([{ type: 'shipping', shipping: { option_id: '0:padrao' } }]);
      }
    } else {
      expect(request).toEqual({ postcode: '01001-000', ...(selections ? { selections } : {}) });
      if (selections) expect(selections).toEqual([{ packageId: 0, rateId: 'padrao' }]);
    }
    return route.fulfill({ json: {
      deliveryReviewId: selections ? 'entrega-qa' : null, nativeOrderAvailable: Boolean(selections && manual),
      ...(manual ? { nativePaymentMode: 'vtex_manual' } : {}),
      shippingCents: selections ? 900 : null, totalCents: selections ? 10900 : null,
      shippingMethods: selections ? ['Entrega padrão'] : [],
      packages: [{ packageId: 0, label: 'Cafeteira · CAF-PRETA', options: [
        { rateId: 'padrao', name: 'Entrega padrão', selected: Boolean(selections), shippingCents: 900, shippingEstimate: '3bd' }
      ] }]
    } });
  });
  await page.goto('/app');
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('CAF-PRETA');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await page.getByRole('button', { name: 'Adicionar à sacola: Cafeteira, Loja VTEX' }).click();
  await page.getByRole('button', { name: 'Adicionar à sacola: Filtro, Loja VTEX' }).click();
  const bag = page.getByRole('region', { name: 'Sacola da Loja VTEX · Sacola 1' });
  await expect(page.getByRole('region', { name: 'Sacola da Loja VTEX · Sacola 2' }).getByText(/Filtro/)).toBeVisible();
  if (manual) {
    await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('Pode conferir a sacola 1?');
    await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  } else {
    await bag.getByRole('button', { name: 'Revisar sacola' }).click();
  }
  await bag.getByLabel('CEP', { exact: true }).fill('01001-000');
  await expect(bag.getByLabel('Cidade')).toHaveCount(0);
  await expect(bag.getByLabel('Estado')).toHaveCount(0);
  await bag.getByRole('button', { name: 'Consultar frete' }).click();
  await expect(bag.getByRole('option', { name: /3 dias úteis/ })).toHaveCount(1);
  await bag.getByLabel('Cafeteira · CAF-PRETA').selectOption('padrao');
  await bag.getByRole('button', { name: 'Aplicar tarifas' }).click();
  await expect(bag.getByText(/Frete.*9,00.*Total estimado.*109,00/)).toBeVisible();
  await expect(bag.getByText('Entrega selecionada para esta revisão.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth));
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await bag.screenshot({ path: info.outputPath('frete-vtex.png') });
  if (!manual) return;
  const payload = { reviewId: 'entrega-qa', expectedTotalCents: 10900, vaultToken: 'token-opaco', confirmation: true };
  let writes = 0;
  await page.route('**' + path + '/vault', route => {
    expect(route.request().headers()['api-version']).toBe(version);
    expect(route.request().postDataJSON()).toMatchObject({ provider: 'vtex', cpf: '123.456.789-09',
      address: { street: 'Rua Modelo', number: '120', neighborhood: 'Centro', city: 'São Paulo', state: 'SP' } });
    return route.fulfill({ json: { vaultToken: payload.vaultToken } });
  });
  await page.route('**' + path + '/complete', route => {
    expect(route.request().headers()['api-version']).toBe(version);
    expect(route.request().postDataJSON()).toEqual({ ...payload, provider: 'vtex' });
    writes++;
    return route.fulfill({ json: {
      id: 'pedido-vtex-qa', state: 'awaiting_store_payment', paid: false, storeOrderId: null, storeOrderName: 'VTEX-1023'
    } });
  });
  for (const [name, value] of Object.entries({ Nome: 'Ana', Sobrenome: 'Teste', CPF: '123.456.789-09' })) {
    await bag.getByLabel(name, { exact: true }).fill(value);
  }
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  for (const [name, value] of Object.entries({ 'E-mail': 'ana@example.invalid', Telefone: '11999999999' })) {
    await bag.getByLabel(name, { exact: true }).fill(value);
  }
  await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
  for (const [name, value] of Object.entries({
    Rua: 'Rua Modelo', Número: '120', Bairro: 'Centro', Cidade: 'São Paulo', UF: 'SP'
  })) await bag.getByLabel(name, { exact: true }).fill(value);
  await bag.getByRole('button', { name: 'Guardar dados no cofre' }).click();
  await expect(bag.getByText(/por nota promissória/)).toBeVisible();
  const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
  await composer.fill('Confirmo o pedido');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await expect(bag.getByText('Pedido VTEX-1023. Recebido pela loja.')).toBeVisible();
  await expect(bag.getByText('Pagamento pendente na loja.')).toBeVisible();
  await expect(composer).toBeInViewport();
  expect(writes).toBe(1);
  let statusReads = 0;
  await page.route('**' + adapter + '/orders/pedido-vtex-qa', route => {
    expect(route.request().headers()['api-version']).toBe(version);
    statusReads++;
    return route.fulfill({ json: {
      id: 'pedido-vtex-qa', state: statusReads === 1 ? 'processing' : 'invoiced', paid: true,
      statusStale: statusReads === 1, storeOrderId: null, storeOrderName: 'VTEX-1023',
      ...(statusReads > 1 && { deliveryTracking: [{ status: 'DELIVERED', codes: [{ number: 'BRVTEXTESTE', company: 'Transportadora VTEX' }] }] })
    } });
  });
  await bag.getByRole('button', { name: 'Atualizar status' }).click();
  await expect(bag.getByText('Pagamento confirmado pela loja.')).toBeVisible();
  await expect(bag.getByText('A loja não respondeu agora. Exibindo a última atualização disponível.')).toBeVisible();
  await bag.getByRole('button', { name: 'Atualizar status' }).click();
  await expect(bag.getByText('Pedido VTEX-1023. Faturado pela loja.')).toBeVisible();
  const tracking = bag.getByRole('list', { name: 'Rastreamento de entrega' });
  await expect(tracking.getByText('Entrega 1 · Entregue')).toBeVisible();
  await expect(tracking.getByText('Transportadora VTEX · Código de rastreio BRVTEXTESTE')).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);
});

for (const nativeOrder of [false, true]) test(nativeOrder
  ? 'comprador confirma pedido Shopify com pagamento pendente no chat'
  : 'comprador aplica frete Shopify na conversa e pode continuar no site', async ({ page }, info) => {
  const item = {
    offerId: 'oferta-shopify-qa', merchantId: 9, checkoutGroup: 'shopify', seller: 'Loja Shopify',
    revision: '1', variantId: 32, name: 'Cafeteira', sku: 'CAF-SHOPIFY', priceCents: 8000, inStock: true, attributes: {}
  };
  const draftId = '94153742-ea74-493e-8ac8-cb12e0ddcdfe';
  let submissions = 0;
  await page.route('**/api/storefront/offers?*', route => route.fulfill({ json: { hasMore: false, items: [item] } }));
  await page.route('**/api/storefront/quotes', route => route.fulfill({ status: 201, json: {
    seller: item.seller, subtotalCents: 8000, quoteId: 'shopify-qa',
    externalCheckoutAvailable: true, deliveryQuoteAvailable: true, deliveryQuoteMode: 'address'
  } }));
  await page.route('**/api/storefront/quotes/shopify-qa/delivery', route => {
    submissions++;
    const applied = submissions === 2;
    expect(route.request().postDataJSON()).toEqual({ postcode: '01001-000', state: 'SP', city: 'São Paulo',
      ...(applied ? { deliveryDraftId: draftId, selections: [{ packageId: 0, rateId: 'taxa-padrao' }] } : {})
    });
    return route.fulfill({ json: {
      deliveryDraftId: draftId, deliveryReviewId: applied ? 'review-shopify-qa' : null,
      nativeOrderAvailable: applied && nativeOrder, ...(nativeOrder ? { nativePaymentMode: 'store_payment' } : {}),
      shippingCents: applied ? 1270 : null, totalCents: applied ? 9570 : null,
      shippingMethods: applied ? ['Entrega padrão'] : [],
      packages: [{ packageId: 0, options: [
        { rateId: 'taxa-padrao', name: 'Entrega padrão', selected: applied, shippingCents: 1270 }
      ] }]
    } });
  });
  await page.goto('/app');
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('CAF-SHOPIFY');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await page.getByRole('button', { name: 'Adicionar à sacola: Cafeteira, Loja Shopify' }).click();
  const bag = page.getByRole('region', { name: 'Sacola da Loja Shopify' });
  await bag.getByRole('button', { name: 'Revisar sacola' }).click();
  await bag.getByLabel('CEP', { exact: true }).fill('01001-000');
  await bag.getByLabel('Cidade').fill('São Paulo');
  await bag.getByLabel('Estado').selectOption('SP');
  await bag.getByRole('button', { name: 'Consultar frete' }).click();
  await bag.getByLabel('Entrega 1').selectOption('taxa-padrao');
  await bag.getByRole('button', { name: 'Aplicar tarifas' }).click();
  await expect(bag.getByText(/Frete.*12,70.*Total estimado.*95,70/)).toBeVisible();
  await expect(bag.getByText('Entrega selecionada para esta revisão.')).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);
  expect(submissions).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth));
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await bag.screenshot({ path: info.outputPath('frete-shopify.png') });
  if (nativeOrder) {
    const vaultToken = 'token-opaco';
    await page.route('**/api/storefront/quotes/shopify-qa/vault', route => route.fulfill({ json: { vaultToken } }));
    const submitted = page.waitForRequest(request => request.url().endsWith('/quotes/shopify-qa/order'));
    await page.route('**/api/storefront/quotes/shopify-qa/order', route => route.fulfill({ json: {
      id: 'pedido-shopify-qa', state: 'awaiting_store_payment', storeOrderName: '#1021', storeOrderId: null, paid: false
    } }));
    await bag.getByLabel('Nome', { exact: true }).fill('Ana');
    await bag.getByLabel('Sobrenome').fill('Teste');
    await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
    await bag.getByLabel('E-mail').fill('ana@example.invalid');
    await bag.getByLabel('Telefone').fill('11999999999');
    await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
    await bag.getByLabel('Rua e número').fill('Rua Teste, 120');
    await bag.getByRole('button', { name: 'Guardar dados no cofre' }).click();
    await expect(bag.getByText(/com pagamento pendente na loja/)).toBeVisible();
    const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
    await composer.fill('Confirmo o pedido');
    await page.getByRole('button', { name: 'Enviar mensagem' }).click();
    expect((await submitted).postDataJSON()).toEqual({ vaultToken, reviewId: 'review-shopify-qa',
      expectedTotalCents: 9570, confirmation: true });
    await expect(bag.getByText('Pedido #1021. Recebido pela loja.')).toBeVisible();
    await expect(bag.getByText('Pagamento pendente na loja.')).toBeVisible();
    await page.route('**/api/storefront/orders/pedido-shopify-qa', route => route.fulfill({ json: {
      id: 'pedido-shopify-qa', state: 'completed', storeOrderName: '#1021', storeOrderId: null, paid: true,
      deliveryTracking: [{ status: 'IN_TRANSIT', codes: [{ number: 'BR123TESTE', company: 'Transportadora de teste' }] }]
    } }));
    await bag.getByRole('button', { name: 'Atualizar status' }).click();
    await expect(bag.getByText('Pedido #1021. Finalizado pela loja.')).toBeVisible();
    const tracking = bag.getByRole('list', { name: 'Rastreamento de entrega' });
    await expect(tracking.getByText('Entrega 1 · Em trânsito')).toBeVisible();
    await expect(tracking.getByText('Transportadora de teste · Código de rastreio BR123TESTE')).toBeVisible();
    await expect(composer).toBeInViewport();
    await expect(page).toHaveURL(/\/app$/);
    return;
  }
  const checkout = 'https://shopify-qa.myshopify.com/cart/1234567891234:1';
  await page.route('**/api/storefront/quotes/shopify-qa/external-checkout', route => {
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ json: { url: checkout } });
  });
  await page.route(checkout, route => route.fulfill({ body: 'Checkout Shopify' }));
  await bag.getByRole('button', { name: 'Continuar no site da loja' }).click();
  await expect(page).toHaveURL(checkout);
});

test('comprador retoma a consulta ao pedido após recarregar o chat', async ({ page }) => {
  const orderId = '32d5c3fc-9e52-4721-b8db-ab8aeb316d17';
  let available = false;
  let requests = 0;
  await page.route('**/api/storefront/chat/turn', route => {
    const { message } = route.request().postDataJSON();
    const specific = message === 'Como está meu pedido ' + orderId + '?';
    if (!specific && parseChatMessage(message).kind !== 'orders') return route.fallback();
    requests += 1;
    return route.fulfill({ json: {
      intent: { kind: specific ? 'order_status' : 'orders' },
      orders: available ? [{ id: orderId, state: 'completed', storeOrderId: 222, paid: true, seller: 'Loja B' }] : []
    } });
  });
  await page.goto('/app');
  const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
  await expect(composer).toBeVisible();
  await expect(page.getByRole('button', { name: /Consultar.*pedidos/ })).toHaveCount(0);
  expect(requests).toBe(0);
  await composer.fill('Consultar meus pedidos');
  await composer.press('Enter');
  await expect(page.getByText('Nenhum pedido dos últimos sete dias nesta sessão.')).toBeVisible();
  available = true;
  await page.reload();
  await expect(page.getByRole('region', { name: 'Seus pedidos' })).toHaveCount(0);
  await composer.fill('Como está meu pedido ' + orderId + '?');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  const history = page.getByRole('list', { name: 'Pedidos recentes' });
  await expect(history.getByRole('heading', { name: 'Loja B' })).toBeVisible();
  await expect(history.getByText('Pedido 222. Finalizado pela loja.')).toBeVisible();
  await expect(history.getByText('Pagamento confirmado pela loja.')).toBeVisible();
  expect(requests).toBe(2);
});

test('demos de administração e lojista permitem experimentar sem chamar a API', async ({ page }, info) => {
  await page.route('**/api/portal/**', () => { throw new Error('A demo chamou o portal real.'); });
  await page.goto('/demo/admin');
  await expect(page.getByRole('heading', { name: 'Administração Boopay' })).toBeVisible();
  await page.getByLabel('Nome', { exact: true }).fill('Alex Nunes');
  await page.getByLabel('Identificador da conta no provedor').fill('alex-teste');
  await page.getByRole('button', { name: 'Salvar acesso' }).click();
  await expect(page.getByText('Alex Nunes · leitura')).toBeVisible();
  await page.getByRole('button', { name: 'Revogar acesso de Alex Nunes' }).click();
  await expect(page.getByText('Alex Nunes · leitura')).toHaveCount(0);

  await page.goto('/demo/shops');
  const guide = page.getByRole('region', { name: 'Primeiros passos da loja' });
  await expect(guide.getByText('Próxima etapa')).toHaveCount(1);
  await guide.getByRole('link', { name: 'Conectar a plataforma' }).click();
  await expect(page).toHaveURL(/#connection-title$/);
  await guide.getByRole('button', { name: 'Recolher guia' }).click();
  await expect(guide.getByRole('list')).toBeHidden();
  await guide.getByRole('button', { name: 'Abrir guia' }).click();
  await page.getByLabel('URL da sua loja').fill('https://loja.example');
  await page.getByRole('button', { name: 'Gerar código de conexão' }).click();
  await expect(page.getByText('BOOPAY-EXEMPLO')).toBeVisible();
  await page.getByRole('button', { name: 'Consultar sincronização' }).click();
  await expect(guide.getByText('Concluído', { exact: true })).toHaveCount(2);
  await expect(guide.getByRole('link', { name: 'Publicar a primeira oferta' })).toHaveAttribute('href', '#catalog-title');
  await page.getByRole('button', { name: 'Habilitar checkout externo' }).click();
  await expect(page.getByRole('button', { name: 'Desabilitar checkout externo' })).toBeVisible();
  await page.getByRole('button', { name: 'Publicar oferta em BRL' }).click();
  await expect(guide.getByText('Concluído', { exact: true })).toHaveCount(5);
  await expect(guide.getByRole('link', { name: 'Abrir vitrine' })).toHaveAttribute('href', '/app');
  await expect(guide.getByRole('listitem').filter({ hasText: 'Acompanhar o primeiro pedido' })).toContainText('Concluído');
  await expect(guide.getByRole('listitem').filter({ hasText: 'Verificar o primeiro pagamento' })).toContainText('Concluído');
  await expect(page.getByText(/Luminária Aurora.*Publicada/)).toBeVisible();
  await page.getByRole('button', { name: 'Adicionar resposta' }).click();
  await page.getByLabel('Palavras ou frases, separadas por vírgulas').fill('garantia, troca');
  await page.getByLabel('Resposta ao comprador').fill('Consulte as condições da loja.');
  await page.getByRole('button', { name: 'Salvar rascunho' }).click();
  await page.getByRole('button', { name: 'Publicar', exact: true }).click();
  await expect(page.getByText('Versão publicada 2')).toBeVisible();
  const contrast = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(contrast.violations).toEqual([]);
  const orders = page.getByRole('region', { name: 'Pedidos da loja' });
  await expect(orders.getByText('Pagamento confirmado pela loja')).toBeVisible();
  await expect(orders.getByText('Pendente de verificação')).toBeVisible();
  await orders.getByLabel('Referência Boopay').fill('22adc899-2709-4859-8425-a1b56be643b7');
  await orders.getByRole('button', { name: 'Buscar pedido' }).click();
  await expect(orders.getByRole('listitem')).toHaveCount(1);
  await expect(orders.getByText('Pedido encontrado')).toBeVisible();
  await orders.getByRole('button', { name: 'Ver pedidos recentes' }).click();
  await expect(orders.getByRole('listitem')).toHaveCount(2);
  await orders.screenshot({ path: info.outputPath('pedidos-lojista.png'), scale: 'css' });
  await guide.screenshot({ path: info.outputPath('guia-lojista.png'), scale: 'css' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('portal-lojista.png'), fullPage: true, scale: 'css' });
});

test('portais reais apresentam login próprio sem sessão', async ({ page }) => {
  await page.route('**/api/portal/*/session', route => route.fulfill({ status: 401, json: { error: 'portal_login_required' } }));
  for (const role of ['admin', 'shops']) {
    await page.goto('/' + role);
    await expect(page.getByRole('link', { name: 'Entrar com minha conta' }))
      .toHaveAttribute('href', '/api/portal/auth/' + role + '/start');
    await expect(page.getByRole('link', { name: 'Experimentar demo' })).toHaveAttribute('href', '/demo/' + role);
    await expect(page.getByText('Casa Horizonte')).toHaveCount(0);
  }
});

test('lojista autoriza a Shopify no domínio da própria loja', async ({ page }, info) => {
  const api = '**/api/portal/shops';
  const store = api + '/stores/9';
  await page.route(api + '/session', route => route.fulfill({ json: { name: 'Pessoa lojista' } }));
  await page.route(api + '/stores', route => route.fulfill({ json: { stores: [{ id: 9, name: 'Casa Horizonte', role: 'writer' }] } }));
  await page.route(store + '/health', route => route.fulfill({ json: {
    shopify_configured: true, catalog_count: 0, integrations: []
  } }));
  await page.route(store + '/catalog*', route => route.fulfill({ json: { items: [], total: 0, limit: 20 } }));
  await page.route(store + '/external-checkout/metrics', route => route.fulfill({ json: {
    windowDays: 30, eligibleQuotes: 0, handoffs: 0
  } }));
  await page.route(store + '/playbook', route => route.fulfill({ json: { revision: 0, draft: { training: '', rules: [] }, published: null } }));
  const authorize = 'https://casa-horizonte.myshopify.com/admin/oauth/authorize?state=qa';
  await page.route(store + '/shopify/authorize', route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ shop: 'casa-horizonte.myshopify.com' });
    return route.fulfill({ json: { url: authorize } });
  });
  await page.route(authorize, route => route.fulfill({ body: 'Autorizar aplicativo Boopay' }));
  await page.goto('/shops');
  const connection = page.getByRole('region', { name: 'Conexão Shopify' });
  await connection.getByLabel('Domínio da loja Shopify').fill('casa-horizonte.myshopify.com');
  await expect(connection.getByRole('button', { name: 'Autorizar na Shopify' })).toBeEnabled();
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await connection.screenshot({ path: info.outputPath('conexao-shopify.png') });
  await connection.getByRole('button', { name: 'Autorizar na Shopify' }).click();
  await expect(page).toHaveURL(authorize);
});

test('lojista retoma a carga Shopify e vê o catálogo sincronizado', async ({ page }, info) => {
  const api = '**/api/portal/shops';
  const store = api + '/stores/9';
  const integrationId = 'integracao-shopify-qa';
  let calls = 0;
  await page.route(api + '/session', route => route.fulfill({ json: { name: 'Pessoa lojista' } }));
  await page.route(api + '/stores', route => route.fulfill({ json: { stores: [{ id: 9, name: 'Casa Horizonte', role: 'writer' }] } }));
  await page.route(store + '/health', route => route.fulfill({ json: {
    shopify_configured: true, catalog_count: calls >= 3 ? 1 : 0,
    integrations: [{ integration_id: integrationId, store_url: 'https://casa.myshopify.com', revoked: false,
      platform: 'shopify', shopify_catalog: { lastSyncAt: calls >= 3 ? '2026-11-23T12:30:00Z' : null, reauthorizationRequired: false } }]
  } }));
  await page.route(store + '/catalog*', route => route.fulfill({ json: {
    items: calls >= 3 ? [{ offer_id: 'oferta-qa', revision: '1', name: 'Câmera Digital', price: '120.00', storefront_currency: null }] : [],
    total: calls >= 3 ? 1 : 0, limit: 20
  } }));
  await page.route(store + '/external-checkout/metrics', route => route.fulfill({ json: {
    windowDays: 30, eligibleQuotes: 0, handoffs: 0
  } }));
  await page.route(store + '/playbook', route => route.fulfill({ json: { revision: 0, draft: { training: '', rules: [] }, published: null } }));
  await page.route(store + '/shopify/sync', route => {
    expect(route.request().postDataJSON()).toEqual({ integrationId });
    calls++;
    if (calls === 2) return route.fulfill({ status: 429, json: { error: 'shopify_catalog_throttled' } });
    return route.fulfill({ json: { inProgress: calls === 1, processed: 1 } });
  });
  await page.goto('/shops');
  const sync = page.getByRole('button', { name: 'Sincronizar catálogo Shopify' });
  await sync.click();
  await expect(page.getByRole('alert').filter({ hasText: 'A Shopify limitou as consultas' })).toBeVisible();
  await expect(page.getByText('Câmera Digital')).toHaveCount(0);
  await sync.click();
  await expect(page.getByRole('status').filter({ hasText: 'Catálogo Shopify sincronizado.' })).toBeVisible();
  await expect(page.getByText(/Câmera Digital.*Fora da busca/)).toBeVisible();
  const connection = page.getByRole('region', { name: 'Conexão Shopify' });
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await connection.screenshot({ path: info.outputPath('catalogo-shopify.png') });
});

test('lojista conecta a VTEX com política e seller e sincroniza as ofertas', async ({ page }, info) => {
  const api = '**/api/portal/shops';
  const store = api + '/stores/9';
  let connected = false, synced = false;
  await page.route(api + '/session', route => route.fulfill({ json: { name: 'Pessoa lojista' } }));
  await page.route(api + '/stores', route => route.fulfill({ json: { stores: [{ id: 9, name: 'Casa Horizonte', role: 'writer' }] } }));
  await page.route(store + '/health', route => route.fulfill({ json: {
    catalog_count: synced ? 1 : 0, integrations: connected ? [{
      integration_id: 'vtex-qa', store_url: 'https://casa.vtexcommercestable.com.br', revoked: false, platform: 'vtex',
      vtex_catalog: { lastSyncAt: synced ? '2026-11-23T13:00:00Z' : null, salesChannel: 7, seller: 'seller-a' }
    }] : []
  } }));
  await page.route(store + '/catalog*', route => route.fulfill({ json: {
    items: synced ? [{ offer_id: 'produto-qa', revision: '1', name: 'Cafeteira', price: '120.00', storefront_currency: null }] : [],
    total: synced ? 1 : 0, limit: 20
  } }));
  await page.route(store + '/external-checkout/metrics', route => route.fulfill({ json: {
    windowDays: 30, eligibleQuotes: 0, handoffs: 0
  } }));
  await page.route(store + '/playbook', route => route.fulfill({ json: { revision: 0, draft: { training: '', rules: [] }, published: null } }));
  await page.route(store + '/vtex/connect', route => {
    expect(route.request().postDataJSON()).toEqual({
      account: 'casa', salesChannel: 7, seller: 'seller-a', appKey: 'qa-key', appToken: 'qa-token'
    });
    connected = true;
    return route.fulfill({ json: { integrationId: 'vtex-qa' } });
  });
  await page.route(store + '/vtex/sync', route => {
    expect(route.request().postDataJSON()).toEqual({ integrationId: 'vtex-qa' });
    const inProgress = !synced;
    synced = true;
    return route.fulfill({ json: { inProgress, page: inProgress ? 1 : 2 } });
  });
  await page.goto('/shops');
  const panel = page.getByRole('region', { name: 'Conexão VTEX' });
  await panel.getByRole('button', { name: 'Configurar conta VTEX' }).click();
  await panel.getByLabel('Nome da conta VTEX').fill('casa');
  await panel.getByLabel('Política comercial').fill('7');
  await panel.getByLabel('ID do seller').fill('seller-a');
  await panel.getByLabel('Chave de API VTEX').fill('qa-key');
  await panel.getByLabel('Token de API VTEX').fill('qa-token');
  await expect(panel.getByLabel('Token de API VTEX')).toHaveAttribute('type', 'password');
  await panel.getByRole('button', { name: 'Conectar VTEX', exact: true }).click();
  await expect(panel.getByText(/Política 7.*Seller seller-a/)).toBeVisible();
  await expect(panel.getByLabel('Token de API VTEX')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Sincronizar catálogo VTEX' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catálogo VTEX sincronizado.' })).toBeVisible();
  await expect(page.getByText(/Cafeteira.*Fora da busca/)).toBeVisible();
  const violations = await new AxeBuilder({ page }).include('main').withRules(['color-contrast']).analyze();
  expect(violations.violations).toEqual([]);
  await panel.screenshot({ path: info.outputPath('catalogo-vtex.png') });
});

test('acesso legado a /demo/lojas redireciona para o chat em /app', async ({ page }) => {
  await page.goto('/demo/lojas');
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'O que você procura?' })).toBeVisible();
});
