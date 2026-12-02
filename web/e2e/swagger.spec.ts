import { expect, test } from '@playwright/test';

test('abre o Swagger da API pelo mesmo endereço do frontend', async ({ page }) => {
  await page.goto('/api/docs');
  await expect(page.getByRole('heading', { name: /API Boopay/ })).toBeVisible();
  await expect(page.getByText('/api/storefront/offers', { exact: true })).toBeVisible();
});
