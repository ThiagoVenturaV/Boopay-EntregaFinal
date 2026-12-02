import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ABANDONMENT_WINDOW_MS,
  JourneyEvent,
  JourneyEventConflictError,
  JourneyTracker
} from '../src/analytics/journey';

const start = new Date('2026-11-17T12:00:00.000Z');
const receivedAt = (occurredAt: Date) => new Date(occurredAt.getTime() + 1_000);
const event = (
  eventId: string,
  kind: JourneyEvent['kind'],
  occurredAt: Date,
  extra: Partial<JourneyEvent> = {}
): JourneyEvent => ({
  scopeId: 'store-a',
  eventId,
  kind,
  origin: kind === 'purchase' ? 'order' : 'storefront',
  sessionId: 'session-a',
  occurredAt,
  receivedAt: receivedAt(occurredAt),
  ...extra
});

test('exit intent e compra posterior reclassificam o carrinho sem abandono confirmado', () => {
  const tracker = new JourneyTracker();
  tracker.ingest(event('add-1', 'add_to_cart', start, { cartId: 'cart-a' }));
  tracker.ingest(event('exit-1', 'exit_intent', new Date(start.getTime() + 60_000), { cartId: 'cart-a' }));

  const beforePurchase = tracker.snapshot(new Date(start.getTime() + DEFAULT_ABANDONMENT_WINDOW_MS));
  assert.equal(beforePurchase.carts[0].status, 'abandoned');
  assert.ok(beforePurchase.carts[0].exitIntentAt);

  const purchasedAt = new Date(start.getTime() + DEFAULT_ABANDONMENT_WINDOW_MS + 60_000);
  tracker.ingest(event('purchase-1', 'purchase', purchasedAt, {
    origin: 'order',
    cartId: 'cart-a',
    checkoutId: 'checkout-a',
    orderId: 'order-a'
  }));
  const afterPurchase = tracker.snapshot(receivedAt(purchasedAt));
  assert.equal(afterPurchase.cartCount, 1);
  assert.equal(afterPurchase.carts[0].status, 'converted');
  assert.equal(afterPurchase.carts[0].orderIds[0], 'order-a');
  assert.deepEqual(afterPurchase.carts[0].origins, ['order', 'storefront']);
});

test('reprocessar o mesmo evento não aumenta a quantidade de carrinhos', () => {
  const tracker = new JourneyTracker();
  const addToCart = event('add-1', 'add_to_cart', start, { cartId: 'cart-a' });

  assert.deepEqual(tracker.ingest(addToCart), { duplicate: false });
  assert.deepEqual(tracker.ingest({
    ...addToCart,
    receivedAt: new Date(addToCart.receivedAt.getTime() + 60_000)
  }), { duplicate: true });

  const snapshot = tracker.snapshot(receivedAt(start));
  assert.equal(snapshot.eventCount, 1);
  assert.equal(snapshot.cartCount, 1);
});

test('identidades compartilhadas correlacionam carrinho, checkout e pedido no mesmo escopo', () => {
  const tracker = new JourneyTracker();
  tracker.ingest(event('add-1', 'add_to_cart', start, {
    sessionId: 'session-a',
    conversationId: 'conversation-a'
  }));
  tracker.ingest(event('checkout-1', 'checkout_start', new Date(start.getTime() + 1_000), {
    sessionId: undefined,
    conversationId: 'conversation-a',
    checkoutId: 'checkout-a',
    origin: 'checkout'
  }));
  tracker.ingest(event('purchase-1', 'purchase', new Date(start.getTime() + 2_000), {
    sessionId: undefined,
    conversationId: undefined,
    checkoutId: 'checkout-a',
    orderId: 'order-a',
    origin: 'order'
  }));

  const snapshot = tracker.snapshot(new Date(start.getTime() + 3_000));
  assert.equal(snapshot.cartCount, 1);
  assert.equal(snapshot.carts[0].status, 'converted');
  assert.deepEqual(snapshot.carts[0].sessionIds, ['session-a']);
  assert.deepEqual(snapshot.carts[0].conversationIds, ['conversation-a']);
  assert.deepEqual(snapshot.carts[0].checkoutIds, ['checkout-a']);
  assert.deepEqual(snapshot.carts[0].orderIds, ['order-a']);
});

test('evento atrasado usa occurredAt para a janela e receivedAt para a visão temporal', () => {
  const tracker = new JourneyTracker();
  tracker.ingest(event('add-1', 'add_to_cart', start, { cartId: 'cart-a' }));
  const lateOccurredAt = new Date(start.getTime() + DEFAULT_ABANDONMENT_WINDOW_MS - 60_000);
  const lateReceivedAt = new Date(start.getTime() + DEFAULT_ABANDONMENT_WINDOW_MS + 60_000);
  tracker.ingest(event('add-late', 'add_to_cart', lateOccurredAt, {
    cartId: 'cart-a',
    receivedAt: lateReceivedAt
  }));

  const beforeReceipt = tracker.snapshot(new Date(lateReceivedAt.getTime() - 1));
  assert.equal(beforeReceipt.carts[0].status, 'abandoned');
  const afterReceipt = tracker.snapshot(lateReceivedAt);
  assert.equal(afterReceipt.carts[0].status, 'active');
  assert.equal(afterReceipt.carts[0].lastActivityAt.getTime(), lateOccurredAt.getTime());
});

test('eventId repetido com conteúdo diferente falha explicitamente', () => {
  const tracker = new JourneyTracker();
  tracker.ingest(event('same-id', 'add_to_cart', start, { cartId: 'cart-a' }));

  assert.throws(
    () => tracker.ingest(event('same-id', 'exit_intent', start, { cartId: 'cart-a' })),
    JourneyEventConflictError
  );
});
