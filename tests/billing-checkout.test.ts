import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app';
import { BILLING_PLANS } from '../src/payments/billing-checkout';
import { createMigratedTestDb } from './helpers/test-database';

describe('billing paywall checkout', () => {
  it('lists plans without secrets', async () => {
    const { db, dispose } = await createMigratedTestDb();
    const { app } = buildApp({
      db,
      credentialKey: '1'.repeat(64),
      adminToken: 'a'.repeat(40)
    });
    await app.ready();
    const res = await app.inject({ method: 'GET', url: '/api/billing/plans' });
    assert.equal(res.statusCode, 200);
    const body = res.json() as {
      currency: string;
      plans: Array<{ id: string; amountMinor: number; label: string }>;
    };
    assert.equal(body.currency, 'brl');
    assert.equal(body.plans.length, 2);
    assert.ok(body.plans.every((p) => p.id === 'loja' || p.id === 'escala'));
    assert.equal(
      body.plans.find((p) => p.id === 'loja')?.mensalMinor,
      BILLING_PLANS.loja.mensalMinor
    );
    assert.equal(
      body.plans.find((p) => p.id === 'loja')?.takeRatePercent,
      BILLING_PLANS.loja.takeRatePercent
    );
    assert.equal((body as { model?: { takeRate?: string } }).model?.takeRate, 'percent_of_tracked_gmv');
    assert.equal(res.body.includes('sk_'), false);
    assert.equal(res.body.includes('whsec_'), false);
    await app.close();
    await dispose();
  });

  it('returns stripe_not_configured when secret missing', async () => {
    const previous = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    const { db, dispose } = await createMigratedTestDb();
    const { app } = buildApp({
      db,
      credentialKey: '1'.repeat(64),
      adminToken: 'a'.repeat(40)
    });
    await app.ready();
    const res = await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000' },
      payload: { plan: 'loja' }
    });
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.json(), { error: 'stripe_not_configured' });
    await app.close();
    await dispose();
    if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previous;
  });
});
