import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.BOOPAY_QUALITY_PORT || 4310);
const address = `http://127.0.0.1:${port}`;
const artifacts = '../.test-artifacts/frontend-quality';

export default defineConfig({
  testDir: './quality',
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  timeout: 30_000,
  outputDir: `${artifacts}/runs`,
  reporter: [
    ['list'],
    ['json', { outputFile: `${artifacts}/results.json` }],
    ['junit', { outputFile: `${artifacts}/junit.xml` }]
  ],
  use: {
    baseURL: address,
    locale: 'pt-BR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'desktop', testMatch: ['journeys.spec.ts', 'buyer-account.spec.ts', 'merchant-playbook.spec.ts'], use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: ['journeys.spec.ts', 'buyer-account.spec.ts', 'merchant-playbook.spec.ts'], use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } },
    { name: 'checkout-contract', testMatch: 'checkout.spec.ts' }
  ],
  webServer: {
    command: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${port}`,
    url: address,
    env: { NEXT_TELEMETRY_DISABLED: '1' },
    timeout: 45_000
  }
});
