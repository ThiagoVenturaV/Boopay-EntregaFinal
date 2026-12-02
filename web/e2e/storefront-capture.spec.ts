import { resolve } from 'node:path';
import { devices, expect, test } from '@playwright/test';

test('grava a jornada completa na conversa', async ({ browser, baseURL, isMobile }) => {
  test.setTimeout(75_000);
  const viewport = isMobile ? { width: 450, height: 720 } : { width: 1280, height: 720 };
  const device = devices[isMobile ? 'iPhone 13' : 'Desktop Chrome'];
  const destination = resolve('../.test-artifacts/storefront-e2e/captures');
  const context = await browser.newContext({
    ...device, baseURL, viewport, screen: viewport, deviceScaleFactor: 1, locale: 'pt-BR',
    colorScheme: 'dark', recordVideo: { dir: destination, size: viewport }
  });
  const page = await context.newPage();
  await page.route('https://assets.example.invalid/coffee-kit.png', route =>
    route.fulfill({ path: resolve('public/products/coffee-kit.png'), contentType: 'image/png' }));
  const wait = (milliseconds: number) => page.waitForTimeout(milliseconds);
  const composer = page.getByRole('textbox', { name: 'Mensagem', exact: true });
  async function send(message: string) {
    await composer.pressSequentially(message, { delay: 12 });
    await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  }

  try {
    const app = await page.goto('/app');
    expect(await app?.headerValue('Content-Security-Policy')).toContain('https://assets.example.invalid');
    await expect(composer).toBeVisible();
    await wait(1200);
    await send('Estou procurando por uma cafeteira');
    await expect(page.getByText('Casa Verde', { exact: true }).first()).toBeVisible();
    const productPhoto = page.getByRole('img', { name: 'Cafeteira da bancada' }).first();
    await expect(productPhoto).toBeVisible();
    await expect.poll(() => productPhoto.evaluate((photo: HTMLImageElement) => photo.naturalWidth)).toBeGreaterThan(0);
    await wait(2800);
    await send('Pode perguntar Cafeteira da bancada da Casa Verde: qual é a garantia?');
    await expect(page.getByText(/Garantia de 12 meses na Casa Verde/)).toBeVisible();
    await wait(1800);
    await send('Coloque duas unidades dessa oferta');
    const bag = page.getByRole('region', { name: 'Sacola da Casa Verde' });
    await expect(bag.getByText(/2 unidades/)).toBeVisible();
    await wait(1800);
    await send('Pode conferir a sacola da Casa Verde' + (isMobile ? ' pelo UCP?' : '?'));
    await expect(bag.getByText(/Subtotal da Casa Verde/)).toBeVisible();
    await wait(1600);
    await send('CEP 01001-000');
    await expect(bag.getByRole('option', { name: /3 dias úteis/ })).toHaveCount(1);
    await wait(1700);
    await send('Quero usar o frete opção 1');
    await expect(bag.getByText(/Total estimado.*267,00/)).toBeVisible();
    await bag.getByText(/Total estimado.*267,00/).scrollIntoViewIfNeeded();
    await wait(2400);
    for (const [field, value] of Object.entries({ Nome: 'Ana', Sobrenome: 'Teste', CPF: '123.456.789-09' })) {
      await bag.getByLabel(field, { exact: true }).fill(value);
      await wait(100);
    }
    await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
    for (const [field, value] of Object.entries({ 'E-mail': 'comprador@example.invalid', Telefone: '11999999999' })) {
      await bag.getByLabel(field, { exact: true }).fill(value);
      await wait(100);
    }
    await bag.getByRole('button', { name: 'Continuar', exact: true }).click();
    for (const [field, value] of Object.entries({
      Rua: 'Rua Modelo', Número: '120', Bairro: 'Centro', Cidade: 'São Paulo', UF: 'SP'
    })) {
      await bag.getByLabel(field, { exact: true }).fill(value);
      await wait(100);
    }
    await bag.getByRole('button', { name: 'Guardar dados no cofre' }).click();
    await expect(bag.getByText(/Dados protegidos/)).toBeVisible();
    await wait(2100);
    await send('Confirmo o pedido');
    const receipt = bag.getByText('Pagamento pendente na loja.');
    await expect(receipt).toBeVisible();
    await expect(async () => {
      await receipt.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await expect(receipt).toBeInViewport({ timeout: 1000 });
    }).toPass({ timeout: 5000 });
    await wait(2900);
    const reference = await bag.getByText(/^Referência Boopay /).innerText();
    await send('Como está meu pedido ' + reference.replace('Referência Boopay ', '') + '?');
    const history = page.getByRole('region', { name: 'Seus pedidos' });
    await expect(history.getByText('Entrega 1 · Entregue')).toBeVisible();
    await history.getByText(/Código de rastreio BR123456789BR/).scrollIntoViewIfNeeded();
    await wait(4400);
    const video = page.video();
    await context.close();
    await video?.saveAs(resolve(destination, isMobile ? 'mobile.webm' : 'desktop.webm'));
    await video?.delete();
  } finally {
    await context.close();
  }
});
