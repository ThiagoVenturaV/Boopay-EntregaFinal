import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const training = 'Manual privado de atendimento';
const question = 'Qual é a GARANTIA?';
const answer = 'Consulte a garantia desta loja.';

test('prévia isolada por loja e treinamento enviado só ao salvar', async ({ page }, testInfo) => {
  const stores = [{ id: 1, name: 'Casa Verde', role: 'writer' }, { id: 2, name: 'Casa Azul', role: 'writer' }];
  let writes = 0;
  let previews = 0;
  await page.route('**/api/portal/shops/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const [resource, id, action, detail] = path.split('/').slice(4);
    const name = id === '1' ? 'Casa Verde' : 'Casa Azul';
    if (resource === 'session') return route.fulfill({ json: { name: 'Lojista teste' } });
    if (!id) return route.fulfill({ json: { stores } });
    if (action === 'health') return route.fulfill({ json: { integrations: [], catalog_count: 1 } });
    if (action === 'catalog') return route.fulfill({ json: {
      total: 1, limit: 20, items: [{ offer_id: 'offer-' + id, name: 'Cafeteira da ' + name, price: '199.90', revision: '1' }]
    } });
    if (action === 'external-checkout') return route.fulfill({ json: { windowDays: 30, handoffs: 0, eligibleQuotes: 0 } });
    if (action === 'orders') return route.fulfill({ json: { items: [], total: 0, page: 1, limit: 10 } });
    if (action === 'playbook' && detail === 'preview') {
      previews++;
      expect(path).toBe('/api/portal/shops/stores/1/playbook/preview');
      expect(route.request().postDataJSON()).toEqual({ productId: 'offer-1', question, rules: [{ keywords: ['garantia'], answer }] });
      return route.fulfill({ json: { seller: name, answer } });
    }
    if (action === 'playbook' && route.request().method() === 'PUT') {
      writes++;
      expect(path).toBe('/api/portal/shops/stores/1/playbook');
      expect(route.request().postDataJSON()).toEqual({ revision: 0, training, rules: [{ keywords: ['garantia'], answer }] });
      return route.fulfill({ json: { revision: 1 } });
    }
    if (action === 'playbook') return route.fulfill({ json: {
      revision: id === '1' ? writes : 0,
      draft: id === '1' && writes ? { training, rules: [{ keywords: ['garantia'], answer }] } : { training: '', rules: [] },
      publishedVersion: null, canRestore: false
    } });
    return route.fulfill({ status: 404 });
  });

  await page.goto('/shops');
  const editor = page.getByRole('region', { name: 'Playbook de atendimento' });
  const file = editor.getByLabel('Adicionar texto de arquivo');
  await file.setInputFiles({ name: 'manual.pdf', mimeType: 'application/pdf', buffer: Buffer.from(training) });
  await expect(editor.getByRole('alert')).toContainText('TXT ou Markdown');
  await file.setInputFiles({ name: 'manual.md', mimeType: 'text/markdown', buffer: Buffer.from(training) });
  await expect(editor.getByLabel('Treinamento interno')).toHaveValue(training);
  expect(writes).toBe(0);
  await editor.getByRole('button', { name: 'Adicionar resposta' }).click();
  await editor.getByLabel('Palavras ou frases').fill('garantia');
  await editor.getByLabel('Resposta ao comprador').fill(answer);
  const preview = editor.getByRole('form', { name: 'Testar respostas do rascunho' });
  await preview.getByLabel('Oferta para testar').selectOption('offer-1');
  await preview.getByLabel('Pergunta do comprador').fill(question);
  await preview.getByRole('button', { name: 'Testar resposta' }).click();
  await expect(preview.getByRole('status')).toHaveText('Casa Verde · ' + answer);
  expect(writes).toBe(0);
  expect(previews).toBe(1);
  expect((await new AxeBuilder({ page }).include('section[aria-labelledby="playbook-title"]')
    .withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
  await preview.screenshot({ path: testInfo.outputPath('playbook-preview.png') });
  await editor.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(editor.getByText('Rascunho salvo.')).toBeVisible();
  expect(writes).toBe(1);
  await page.getByRole('combobox', { name: 'Loja', exact: true }).selectOption('2');
  await expect(editor.getByLabel('Treinamento interno')).toHaveValue('');
  await expect(preview.getByRole('status')).toHaveCount(0);
  await expect(preview.getByRole('option', { name: 'Cafeteira da Casa Verde' })).toHaveCount(0);
  await expect(preview.getByRole('option', { name: 'Cafeteira da Casa Azul' })).toHaveCount(1);
});

test('demonstração testa a resposta sem chamar a API', async ({ page }) => {
  const portalCalls: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/portal/')) portalCalls.push(request.url());
  });
  await page.goto('/demo/shops');
  const editor = page.getByRole('region', { name: 'Playbook de atendimento' });
  await editor.getByRole('button', { name: 'Adicionar resposta' }).click();
  await editor.getByLabel('Palavras ou frases').fill('garantia');
  await editor.getByLabel('Resposta ao comprador').fill(answer);
  const preview = editor.getByRole('form', { name: 'Testar respostas do rascunho' });
  await preview.getByLabel('Oferta para testar').selectOption('exemplo');
  await preview.getByLabel('Pergunta do comprador').fill(question);
  await preview.getByRole('button', { name: 'Testar resposta' }).click();
  await expect(preview.getByRole('status')).toHaveText('Casa Horizonte · ' + answer);
  expect(portalCalls).toEqual([]);
});
