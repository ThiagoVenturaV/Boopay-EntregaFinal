import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.BOOPAY_E2E_PORT ?? 4311);
const address = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir: './e2e',
  ...(process.env.BOOPAY_CAPTURE_JOURNEY ? { testMatch: 'storefront-capture.spec.ts' }
    : { testIgnore: 'storefront-capture.spec.ts' }),
  forbidOnly: Boolean(process.env.CI),
  outputDir: '../.test-artifacts/storefront-e2e',
  use: { baseURL: address, locale: 'pt-BR', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } }
  ],
  webServer: {
    command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ' + port,
    url: address + '/health',
    timeout: 45_000
  }
});
