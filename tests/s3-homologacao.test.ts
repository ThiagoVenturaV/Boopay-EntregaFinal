import test from 'node:test';
import assert from 'node:assert/strict';
import { attributeTouches } from '../src/attribution/multitouch';
import { resolveIdentity } from '../src/cdp/identity';
import { aiQuality, cartFunnel, exampleCostCents, executiveRevenue, filterProducts, geoSummary, productsToCsv } from '../src/dashboard/metrics';
import { signStripePayload, verifyStripeSignature } from '../src/payments/stripe';
import { buildProfile360 } from '../src/projections/profile360';
import { registryByOutcome } from '../src/prompt-ops/registry';

test('perfil 360 calcula RFM só com pedidos pagos da mesma loja e não inventa interesse', () => {
  const profile = buildProfile360({
    tenantId: 'loja-a',
    conversationId: 'conversa-1',
    calculatedAt: '2026-11-05T12:00:00.000Z',
    erased: false,
    consentProfiling: true,
    consentMarketing: false,
    email: 'ana@example.invalid',
    orders: [
      { id: '1', tenantId: 'loja-a', paid: true, refunded: false, totalCents: 15000, createdAt: '2026-11-01T12:00:00.000Z' },
      { id: '2', tenantId: 'loja-b', paid: true, refunded: false, totalCents: 99999, createdAt: '2026-11-04T12:00:00.000Z' },
      { id: '3', tenantId: 'loja-a', paid: false, refunded: false, totalCents: 5000, createdAt: '2026-11-04T12:00:00.000Z' }
    ],
    carts: [{ id: 'c1', tenantId: 'loja-a', status: 'abandoned', totalCents: 1000, updatedAt: '2026-11-02T12:00:00.000Z' }],
    aiActions: []
  });
  assert.equal(profile.frequency, 1);
  assert.equal(profile.monetaryCents, 15000);
  assert.equal(profile.recencyDays, 4);
  assert.deepEqual(profile.interests, []);
  assert.equal(profile.carts.abandoned, 1);
});

test('exclusão do perfil zera identidade e segmentos', () => {
  const profile = buildProfile360({
    tenantId: 'loja-a',
    conversationId: 'conversa-1',
    calculatedAt: '2026-11-05T12:00:00.000Z',
    erased: true,
    consentProfiling: true,
    consentMarketing: true,
    email: 'ana@example.invalid',
    orders: [],
    carts: [],
    aiActions: [{ kind: 'recommendation', at: '2026-11-01T00:00:00.000Z' }]
  });
  assert.equal(profile.status, 'erased');
  assert.equal(profile.identity.email, null);
  assert.deepEqual(profile.segments, []);
  assert.deepEqual(profile.aiActions, []);
});

test('CDP não junta contatos não verificados e exige prova para unir lojas', () => {
  const groups = resolveIdentity([
    { tenantId: 'loja-a', conversationId: 'a1', email: 'ana@example.invalid' },
    { tenantId: 'loja-a', conversationId: 'a2', email: 'ana@example.invalid' },
    { tenantId: 'loja-b', conversationId: 'b1', email: 'ana@example.invalid' }
  ], 'loja-a');
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.linkedConversationIds), [['a1'], ['a2']]);
  assert.deepEqual(groups[0].refused, ['b1']);

  const verified = resolveIdentity([
    { tenantId: 'loja-a', conversationId: 'a1', email: 'ana@example.invalid', verifiedSubject: { provider: 'login', subject: 'verified-1' } },
    { tenantId: 'loja-a', conversationId: 'a2', email: 'ana@example.invalid', verifiedSubject: { provider: 'login', subject: 'verified-1' } },
    { tenantId: 'loja-b', conversationId: 'b1', email: 'ana@example.invalid', verifiedSubject: { provider: 'login', subject: 'verified-1' } }
  ], 'loja-a');
  assert.deepEqual(verified[0].linkedConversationIds, ['a1', 'a2']);
  assert.deepEqual(verified[0].refused, ['b1']);
});

test('receita Stripe paga entra no total e pendente ou reembolso não entram', () => {
  const report = executiveRevenue([
    { tenantId: 'loja-a', paymentStatus: 'PAID_STRIPE', paymentMethod: 'stripe', totalCents: 1000, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' },
    { tenantId: 'loja-a', paymentStatus: 'PENDING_STRIPE', paymentMethod: 'stripe', totalCents: 500, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' },
    { tenantId: 'loja-a', paymentStatus: 'REFUNDED', paymentMethod: 'stripe', totalCents: 700, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' },
    { tenantId: 'loja-b', paymentStatus: 'PAID_STRIPE', paymentMethod: 'stripe', totalCents: 9000, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' }
  ], 'loja-a');
  assert.equal(report.paidCents, 1000);
  assert.equal(report.pendingCents, 500);
  assert.equal(report.refundedCents, 700);
  assert.equal(report.refundPendingCents, 0);
  assert.equal(report.orderCount, 1);
});

test('receita concilia reembolso parcial e estorno ainda pendente', () => {
  const report = executiveRevenue([
    { tenantId: 'loja-a', paymentStatus: 'PARTIALLY_REFUNDED', paymentMethod: 'stripe', totalCents: 1500, refundedCents: 400, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' },
    { tenantId: 'loja-a', paymentStatus: 'REFUND_PENDING', paymentMethod: 'stripe', totalCents: 2000, refundedCents: 0, refundPendingCents: 350, createdAt: '2026-11-05T00:00:00.000Z', source: 'demo' }
  ], 'loja-a');
  assert.equal(report.paidCents, 3100);
  assert.equal(report.refundedCents, 400);
  assert.equal(report.refundPendingCents, 350);
  assert.equal(report.orderCount, 2);
});

test('carrinho antigo sem conclusão conta como abandono', () => {
  const funnel = cartFunnel([
    { tenantId: 'loja-a', status: 'requires_information', updatedAt: '2026-11-05T08:00:00.000Z', totalCents: 2000 },
    { tenantId: 'loja-a', status: 'completed', updatedAt: '2026-11-05T11:00:00.000Z', totalCents: 3000 }
  ], 'loja-a', '2026-11-05T12:00:00.000Z', 60 * 60 * 1000);
  assert.equal(funnel.abandoned, 1);
  assert.equal(funnel.converted, 1);
  assert.equal(funnel.abandonedCents, 2000);
  assert.equal(funnel.denominator, 2);
  const emptyFunnel = cartFunnel([], 'loja-a', '2026-11-05T12:00:00.000Z', 60 * 60 * 1000);
  assert.equal(emptyFunnel.abandonmentRate, null);
  assert.equal(emptyFunnel.denominator, 0);
});

test('catálogo filtra, exporta CSV e resume GEO', () => {
  const products = [
    { sku: 'A', name: 'Tênis', category: 'calcado', priceCents: 100, stock: 2, inStock: true, geoScore: 80, source: 'demo' },
    { sku: 'B', name: 'Meia', category: 'calcado', priceCents: 20, stock: 0, inStock: false, geoScore: 40, source: 'demo' }
  ];
  const filtered = filterProducts(products, { q: 'tenis' });
  assert.equal(filtered.length, 0);
  const byName = filterProducts(products, { q: 'tênis' });
  assert.equal(byName.length, 1);
  assert.match(productsToCsv(byName), /Tênis/);
  assert.equal(geoSummary(products).eligible, 1);
  assert.equal(geoSummary([]).averageScore, null);
  assert.equal(geoSummary([]).count, 0);
});

test('qualidade de IA e custo usam a tabela informada, sem chamar provedor', () => {
  const quality = aiQuality([
    { outcome: 'ok', latencyMs: 10, costCents: 1 },
    { outcome: 'failed', latencyMs: 30, costCents: 2 },
    { outcome: 'refused', latencyMs: 20, costCents: 0 }
  ]);
  assert.equal(quality.failed, 1);
  assert.equal(quality.refused, 1);
  assert.equal(quality.p50LatencyMs, 20);
  assert.equal(quality.costCents, 3);
  const unmeasured = aiQuality([]);
  assert.equal(unmeasured.calls, 0);
  assert.equal(unmeasured.failureRate, null);
  assert.equal(unmeasured.p50LatencyMs, null);
  assert.equal(unmeasured.costCents, null);
  const partial = aiQuality([{ outcome: 'failed', latencyMs: null, costCents: null, provider: 'none' }]);
  assert.equal(partial.failed, 1);
  assert.equal(partial.p50LatencyMs, null);
  assert.equal(partial.costCents, null);
  assert.equal(exampleCostCents({ inputTokens: 1_000_000, outputTokens: 0, inputCentsPerMillion: 15, outputCentsPerMillion: 60 }), 15);
  assert.equal(registryByOutcome('refused').length >= 2, true);
});

test('atribuição linear divide a receita e last touch fica no último canal', () => {
  const touches = [
    { tenantId: 'loja-a', conversionId: 'ped-1', channel: 'chat', at: '2026-11-05T10:00:00.000Z', revenueCents: 100 },
    { tenantId: 'loja-a', conversionId: 'ped-1', channel: 'email', at: '2026-11-05T11:00:00.000Z', revenueCents: 100 }
  ];
  assert.deepEqual(attributeTouches(touches, 'loja-a', 'linear').map(item => item.creditCents), [50, 50]);
  assert.deepEqual(attributeTouches(touches, 'loja-a', 'last_touch'), [{ channel: 'email', creditCents: 100, model: 'last_touch' }]);
  assert.deepEqual(attributeTouches(touches, 'loja-a', 'first_touch'), [{ channel: 'chat', creditCents: 100, model: 'first_touch' }]);
  const direct = attributeTouches([
    { tenantId: 'loja-a', conversionId: 'ped-2', channel: 'direto', at: '2026-11-05T12:00:00.000Z', revenueCents: 40 },
    { tenantId: 'loja-b', conversionId: 'ped-2', channel: 'chat', at: '2026-11-05T12:00:00.000Z', revenueCents: 40 }
  ], 'loja-a', 'first_touch');
  assert.deepEqual(direct, [{ channel: 'direto', creditCents: 40, model: 'first_touch' }]);
});

test('assinatura do webhook Stripe rejeita corpo alterado e aceita o corpo original', () => {
  const raw = Buffer.from('{"id":"evt_test"}');
  const secret = 'whsec_teste_local';
  const timestamp = '1762380000';
  const header = `t=${timestamp},v1=${signStripePayload(timestamp, raw, secret)}`;
  const now = 1762380000 * 1000;
  assert.equal(verifyStripeSignature(raw, header, secret, now), true);
  assert.equal(verifyStripeSignature(Buffer.from('{"id":"evt_outro"}'), header, secret, now), false);
  const rotated = `t=${timestamp},v1=${signStripePayload(timestamp, raw, secret)},v1=${'ab'.repeat(32)}`;
  assert.equal(verifyStripeSignature(raw, rotated, secret, now), true);
});
