import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCheckoutFunnel,
  calculateRevenue,
  type CartSession,
  type RevenueOrder
} from '../src/analytics/metricas';

const period = {
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-11-03T00:00:00.000Z'
};

const syntheticOrders: RevenueOrder[] = [
  { tenantId: 'loja-a', paymentStatus: 'PAID_STRIPE', paymentMethod: 'stripe', totalCents: 1500, createdAt: '2026-11-01T10:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', paymentStatus: 'PENDING_STRIPE', paymentMethod: 'stripe', totalCents: 800, createdAt: '2026-11-01T11:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', paymentStatus: 'REFUNDED', paymentMethod: 'stripe', totalCents: 400, createdAt: '2026-11-02T10:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', paymentStatus: 'REFUND_PENDING', paymentMethod: 'stripe', totalCents: 250, createdAt: '2026-11-02T11:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', status: 'CANCELADO', paymentStatus: 'PAID_SANDBOX', paymentMethod: 'pix_sandbox', totalCents: 300, createdAt: '2026-11-02T12:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', paymentStatus: 'PAID_SANDBOX', paymentMethod: 'pix_sandbox', totalCents: 600, createdAt: '2026-11-03T00:00:00.000Z', source: 'demo' },
  { tenantId: 'loja-a', paymentStatus: 'PAID_STRIPE', paymentMethod: 'stripe', totalCents: 700, createdAt: '2026-11-02T12:00:00.000Z', source: 'shopify' },
  { tenantId: 'loja-b', paymentStatus: 'PAID_STRIPE', paymentMethod: 'stripe', totalCents: 9000, createdAt: '2026-11-02T12:00:00.000Z', source: 'demo' }
];

const syntheticSessions: CartSession[] = [
  { tenantId: 'loja-a', status: 'completed', createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T11:30:00.000Z', totalCents: 1500, source: 'demo' },
  { tenantId: 'loja-a', status: 'requires_information', createdAt: '2026-11-01T09:00:00.000Z', updatedAt: '2026-11-01T10:30:00.000Z', totalCents: 2000, source: 'demo' },
  { tenantId: 'loja-a', status: 'draft', createdAt: '2026-11-02T10:00:00.000Z', updatedAt: '2026-11-02T11:30:00.000Z', totalCents: 500, source: 'demo' },
  { tenantId: 'loja-a', status: 'canceled', createdAt: '2026-11-02T11:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z', totalCents: 300, source: 'demo' },
  { tenantId: 'loja-a', status: 'expired', createdAt: '2026-11-02T11:30:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z', totalCents: 400, source: 'demo' },
  { tenantId: 'loja-a', status: 'completed', createdAt: '2026-11-02T12:00:00.000Z', updatedAt: '2026-11-02T12:00:00.000Z', totalCents: 700, source: 'shopify' },
  { tenantId: 'loja-b', status: 'draft', createdAt: '2026-11-02T12:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z', totalCents: 9000, source: 'demo' }
];

test('reconcilia receita sintética por tenant, período exclusivo e origem', () => {
  const report = calculateRevenue(syntheticOrders, {
    tenantId: 'loja-a',
    period,
    source: 'demo'
  });

  assert.equal(report.totalOrders, 5);
  assert.equal(report.paidCents, 1500);
  assert.equal(report.pendingCents, 800);
  assert.equal(report.refundedCents, 400);
  assert.equal(report.refundPendingCents, 250);
  assert.equal(report.cancelledCents, 300);
  assert.equal(report.orderCount, 1);
  assert.deepEqual(report.bySource, [{ source: 'demo', paidCents: 1500 }]);
});

test('pedido pendente não entra na receita paga e reembolso fica separado', () => {
  const report = calculateRevenue(syntheticOrders, {
    tenantId: 'loja-a',
    period,
    source: 'demo'
  });

  assert.equal(report.paidCents, 1500);
  assert.equal(report.pendingCents, 800);
  assert.equal(report.refundedCents, 400);
  assert.equal(report.refundPendingCents, 250);
});

test('reconcilia conversão e abandono com cancelados fora do denominador', () => {
  const report = calculateCheckoutFunnel(
    syntheticSessions,
    { tenantId: 'loja-a', period, source: 'demo' },
    '2026-11-01T12:00:00.000Z',
    60 * 60 * 1000
  );

  assert.equal(report.open, 1);
  assert.equal(report.abandoned, 1);
  assert.equal(report.converted, 1);
  assert.equal(report.cancelled, 1);
  assert.equal(report.expired, 1);
  assert.equal(report.abandonedCents, 2000);
  assert.equal(report.denominator, 3);
  assert.equal(report.conversionRate, 1 / 3);
  assert.equal(report.abandonmentRate, 1 / 3);
});

test('denominador zero retorna taxas nulas e os totais permanecem isolados por loja', () => {
  const emptyFunnel = calculateCheckoutFunnel(
    [],
    { tenantId: 'loja-a' },
    '2026-11-03T00:00:00.000Z',
    60 * 60 * 1000
  );
  const storeA = calculateRevenue(syntheticOrders, { tenantId: 'loja-a' });
  const storeB = calculateRevenue(syntheticOrders, { tenantId: 'loja-b' });
  const funnelA = calculateCheckoutFunnel(
    syntheticSessions,
    { tenantId: 'loja-a' },
    '2026-11-03T00:00:00.000Z',
    60 * 60 * 1000
  );
  const funnelB = calculateCheckoutFunnel(
    syntheticSessions,
    { tenantId: 'loja-b' },
    '2026-11-03T00:00:00.000Z',
    60 * 60 * 1000
  );

  assert.equal(emptyFunnel.denominator, 0);
  assert.equal(emptyFunnel.conversionRate, null);
  assert.equal(emptyFunnel.abandonmentRate, null);
  assert.notEqual(storeA.paidCents, storeB.paidCents);
  assert.equal(storeB.paidCents, 9000);
  assert.notEqual(funnelA.abandonedCents, funnelB.abandonedCents);
  assert.equal(funnelB.abandonedCents, 9000);
});
