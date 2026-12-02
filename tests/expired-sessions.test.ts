import assert from 'node:assert/strict';
import { test } from 'node:test';
import { purgeExpiredSessions } from '../src/security/expired-sessions';
import { createMigratedTestDb, stopTestCluster } from './helpers/test-database';

test.after(stopTestCluster);

test('purges expired portal credentials and checkout context while retaining data for reconciliation', async t => {
  const { db, dispose } = await createMigratedTestDb();
  t.after(dispose);
  const now = new Date('2026-11-24T13:00:00Z');
  const future = new Date(now.getTime() + 1);
  const operator = await db.operator.create({ data: { displayName: 'Operador QA', tokenHash: 'operator-qa' } });
  await db.portalLogin.createMany({ data: [
    { id: 'expired', state: 'old-state', nonce: 'old-nonce', verifier: 'old-verifier', role: 'shops', expiresAt: now },
    { id: 'active', state: 'new-state', nonce: 'new-nonce', verifier: 'new-verifier', role: 'shops', expiresAt: future }
  ] });
  await db.portalSession.createMany({ data: [
    { tokenHash: 'expired', operatorId: operator.id, role: 'shops', expiresAt: now },
    { tokenHash: 'active', operatorId: operator.id, role: 'shops', expiresAt: future }
  ] });
  await db.storefrontCheckoutReplay.createMany({ data: [
    ...Array.from({ length: 501 }, (_, index) => ({
      scopeHash: 'expired-' + index, requestHash: 'synthetic-request', response: {}, expiresAt: now
    })),
    { scopeHash: 'active', requestHash: 'synthetic-request', response: {}, expiresAt: future }
  ] });

  const makeReview = async (expiresAt: Date) => {
    const quote = await db.storefrontQuote.create({ data: {
      buyerSessionHash: 'buyer-test', merchantId: 1, integrationId: 'fixture', seller: 'Loja',
      lines: [], subtotalCents: 10000n, expiresAt, shopifyDeliveryDraft: 'encrypted-draft',
      ucpDeliveryState: 'encrypted-state', ucpDeliveryLockUntil: expiresAt
    } });
    return db.storefrontDeliveryReview.create({ data: {
      quoteId: quote.id, cartContext: 'encrypted-cart', vtexCheckoutContext: 'encrypted-checkout',
      shippingCents: 1000n, totalCents: 11000n, shippingMethods: [], selections: []
    } });
  };
  const expiredReview = await makeReview(now);
  const activeReview = await makeReview(future);
  const order = await db.storefrontOrder.create({ data: {
    quoteId: expiredReview.quoteId, reviewId: expiredReview.id, state: 'reconciliation_required',
    reconciliationProofHash: 'proof-fixture'
  } });

  await purgeExpiredSessions(db, now);
  assert.equal(await db.storefrontCheckoutReplay.count({ where: { expiresAt: { lte: now } } }), 1);
  await purgeExpiredSessions(db, now);
  assert.deepEqual(await db.portalLogin.findMany({ select: { id: true } }), [{ id: 'active' }]);
  assert.deepEqual(await db.portalSession.findMany({ select: { tokenHash: true } }), [{ tokenHash: 'active' }]);
  assert.deepEqual(await db.storefrontCheckoutReplay.findMany({ select: { scopeHash: true } }), [{ scopeHash: 'active' }]);
  assert.equal(await db.operator.count({ where: { id: operator.id } }), 1);
  const cleared = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: expiredReview.id }, include: { quote: true } });
  assert.equal(cleared.cartContext, null);
  assert.equal(cleared.vtexCheckoutContext, null);
  assert.equal(cleared.totalCents, 11000n);
  assert.equal(cleared.quote.shopifyDeliveryDraft, null);
  assert.equal(cleared.quote.ucpDeliveryState, null);
  assert.equal(cleared.quote.ucpDeliveryLockUntil, null);
  const intact = await db.storefrontDeliveryReview.findUniqueOrThrow({ where: { id: activeReview.id }, include: { quote: true } });
  assert.equal(intact.cartContext, 'encrypted-cart');
  assert.equal(intact.vtexCheckoutContext, 'encrypted-checkout');
  assert.equal(intact.quote.shopifyDeliveryDraft, 'encrypted-draft');
  assert.equal(intact.quote.ucpDeliveryState, 'encrypted-state');
  const preservedOrder = await db.storefrontOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(preservedOrder.reconciliationProofHash, 'proof-fixture');
});
