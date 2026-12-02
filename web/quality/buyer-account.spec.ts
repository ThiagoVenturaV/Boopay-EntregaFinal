import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('cadastro oferece os dois provedores, recuperação e acesso como visitante', async ({ page }) => {
  await page.route('**/api/buyers/session', route => route.fulfill({ status: 401, json: { error: 'invalid_buyer_account_session' } }));
  await page.route('**/api/buyers/config', route => route.fulfill({
    json: { apiKey: 'synthetic-local-fixture', projectId: 'boopay-test', authDomain: 'boopay-test.example.invalid' }
  }));
  await page.goto('/cadastro');
  await expect(page.getByRole('heading', { name: 'Crie sua conta' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continuar com Google' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Criar conta' })).toBeEnabled();
  await expect(page.getByLabel('Senha')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.getByRole('link', { name: 'Ir para a conversa' })).toHaveAttribute('href', '/app');
  const accessibility = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(accessibility.violations).toEqual([]);
  await page.getByRole('button', { name: 'Já tenho conta' }).click();
  await expect(page.getByLabel('Senha')).toHaveAttribute('autocomplete', 'current-password');
  await page.getByRole('button', { name: 'Esqueci minha senha' }).click();
  await expect(page.getByRole('heading', { name: 'Recupere sua senha' })).toBeVisible();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enviar link de recuperação' })).toBeEnabled();
});

test('conta preserva o acesso ao chat quando a autenticação está indisponível', async ({ page }) => {
  await page.route('**/api/buyers/config', route => route.fulfill({ status: 503, json: { error: 'buyer_auth_unavailable' } }));
  await page.route('**/api/buyers/session', route => route.fulfill({ status: 401, json: {} }));
  await page.goto('/cadastro');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('temporariamente indisponível');
  await expect(page.getByRole('button', { name: 'Continuar com Google' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Ir para a conversa' })).toHaveAttribute('href', '/app');
});
