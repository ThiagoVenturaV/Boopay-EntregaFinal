import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { CheckoutService } from '../src/checkout/checkout-service';
import { executiveRevenue } from '../src/dashboard/metrics';
import {
  cancelStripePayment,
  recordStripeWebhookState,
  refundStripePayment,
  StripeReconciliationError
} from '../src/payments/reconciliation';
import { StripeRefund } from '../src/payments/stripe';
import { createMigratedTestDb } from './helpers/test-database';

const paymentIntentId = () => `pi_${randomUUID().replace(/-/g, '')}`;
const reference = (tail: string) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;

async function createPayment(db: PrismaClient, input: {
  amount?: number;
  attemptStatus?: string;
  orderStatus?: string;
  paymentIntentId?: string;
} = {}) {
  const amount = input.amount ?? 1000;
  const pi = input.paymentIntentId ?? paymentIntentId();
  const conversation = await db.conversation.create({ data: { tenantId: 'demo-tenant' } });
  const sessionId = randomUUID();
  await db.checkoutSession.create({
    data: {
      id: sessionId,
      conversationId: conversation.id,
      tenantId: 'demo-tenant',
      status: 'ready_for_confirmation',
      paymentMethod: 'stripe',
      paymentToken: `stripe:${pi}`,
      subtotalCents: amount,
      shippingCents: 0,
      totalCents: amount
    }
  });
  await db.stripeAttempt.create({
    data: {
      paymentIntentId: pi,
      sessionId,
      tenantId: 'demo-tenant',
      email: 'buyer@example.invalid',
      amountMinor: amount,
      currency: 'brl',
      status: input.attemptStatus ?? 'succeeded'
    }
  });
  const orderId = `BOO-${randomUUID()}`;
  await db.chatOrder.create({
    data: {
      id: orderId,
      conversationId: conversation.id,
      checkoutSessionId: sessionId,
      paymentIntentId: pi,
      tenantId: 'demo-tenant',
      source: 'demo',
      protocol: 'chat',
      surface: 'boopay_sandbox',
      status: 'CONFIRMADO',
      simulated: true,
      deliveryType: 'standard',
      addressJson: '{}',
      paymentMethod: 'stripe',
      paymentStatus: input.orderStatus ?? 'PAID_STRIPE',
      subtotalCents: amount,
      shippingCents: 0,
      totalCents: amount,
      itemsJson: '[]',
      quoteHash: 'a'.repeat(64),
      confirmedAt: new Date()
    }
  });
  return { amount, paymentIntentId: pi, sessionId, orderId };
}

function stripeFetch(input: {
  paymentIntentId: string;
  amount: number;
  status?: string;
  refunds?: StripeRefund[];
  refundStatus?: string;
  rejectRefund?: boolean;
}) {
  let paymentStatus = input.status ?? 'succeeded';
  const refunds = [...(input.refunds ?? [])];
  let refundPosts = 0;
  let cancelPosts = 0;
  const refundKeys: string[] = [];
  const cancelKeys: string[] = [];
  const fetchImpl: typeof fetch = async (request, init) => {
    const url = new URL(String(request));
    const method = init?.method ?? 'GET';
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    });

    if (method === 'GET' && url.pathname === `/v1/payment_intents/${input.paymentIntentId}`) {
      return json({ id: input.paymentIntentId, amount: input.amount, currency: 'brl', status: paymentStatus });
    }
    if (method === 'GET' && url.pathname === '/v1/refunds') {
      return json({
        data: refunds.map(refund => ({
          id: refund.id,
          amount: refund.amount,
          currency: refund.currency,
          status: refund.status,
          payment_intent: refund.paymentIntentId,
          metadata: { boopay_reference: refund.reference }
        })),
        has_more: false
      });
    }
    if (method === 'POST' && url.pathname === '/v1/refunds') {
      refundPosts += 1;
      refundKeys.push(new Headers(init?.headers).get('Idempotency-Key') || '');
      if (input.rejectRefund) return json({ error: { message: 'do not expose this provider text' } }, 400);
      const body = new URLSearchParams(String(init?.body));
      const refund: StripeRefund = {
        id: `re_${refundPosts}`,
        amount: Number(body.get('amount')),
        currency: 'brl',
        status: input.refundStatus ?? 'succeeded',
        paymentIntentId: input.paymentIntentId,
        reference: body.get('metadata[boopay_reference]')
      };
      refunds.push(refund);
      return json({
        id: refund.id,
        amount: refund.amount,
        currency: refund.currency,
        status: refund.status,
        payment_intent: refund.paymentIntentId,
        metadata: { boopay_reference: refund.reference }
      });
    }
    if (method === 'POST' && url.pathname === `/v1/payment_intents/${input.paymentIntentId}/cancel`) {
      cancelPosts += 1;
      cancelKeys.push(new Headers(init?.headers).get('Idempotency-Key') || '');
      paymentStatus = 'canceled';
      return json({ id: input.paymentIntentId, amount: input.amount, currency: 'brl', status: paymentStatus });
    }
    throw new Error(`unexpected fake Stripe request: ${method} ${url.pathname}`);
  };
  return {
    fetchImpl,
    refunds,
    refundKeys,
    cancelKeys,
    get refundPosts() { return refundPosts; },
    get cancelPosts() { return cancelPosts; }
  };
}

test('webhooks antigos e repetidos preservam pagamento confirmado', async () => {
  const { db, dispose } = await createMigratedTestDb();
  try {
    const payment = await createPayment(db, { attemptStatus: 'requires_payment_method', orderStatus: 'PENDING_STRIPE' });
    const success = await recordStripeWebhookState({
      db,
      eventId: 'evt_success_current',
      eventName: 'payment_intent.succeeded',
      paymentIntentId: payment.paymentIntentId,
      state: { id: payment.paymentIntentId, amount: payment.amount, currency: 'brl', status: 'succeeded' },
      refundedAmountMinor: 0
    });
    assert.equal(success.status, 'succeeded');
    assert.equal(success.orderStatus, 'PAID_STRIPE');

    const stale = await recordStripeWebhookState({
      db,
      eventId: 'evt_failure_old',
      eventName: 'payment_intent.payment_failed',
      paymentIntentId: payment.paymentIntentId,
      state: { id: payment.paymentIntentId, amount: payment.amount, currency: 'brl', status: 'requires_payment_method' },
      refundedAmountMinor: 0
    });
    assert.equal(stale.status, 'succeeded');
    assert.equal(stale.orderStatus, 'PAID_STRIPE');

    const duplicate = await recordStripeWebhookState({
      db,
      eventId: 'evt_failure_old',
      eventName: 'payment_intent.payment_failed',
      paymentIntentId: payment.paymentIntentId,
      state: { id: payment.paymentIntentId, amount: payment.amount, currency: 'brl', status: 'requires_payment_method' },
      refundedAmountMinor: 0
    });
    assert.equal('duplicate' in duplicate && duplicate.duplicate, true);
    assert.equal((await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } })).paymentStatus, 'PAID_STRIPE');
  } finally {
    await db.$disconnect();
    await dispose();
  }
});

test('reembolso parcial repetido usa referência idempotente e receita líquida', async () => {
  const { db, dispose } = await createMigratedTestDb();
  try {
    const payment = await createPayment(db);
    const provider = stripeFetch({ paymentIntentId: payment.paymentIntentId, amount: payment.amount });
    const request = {
      db,
      secret: 'sk_test_local',
      paymentIntentId: payment.paymentIntentId,
      reference: reference('1'),
      amountMinor: 400,
      fetchImpl: provider.fetchImpl
    };

    const first = await refundStripePayment(request);
    assert.equal(first.orderStatus, 'PARTIALLY_REFUNDED');
    assert.equal(first.refundedAmountMinor, 400);
    assert.equal(provider.refundPosts, 1);
    assert.deepEqual(provider.refundKeys, [`boopay_refund_${request.reference}`]);
    const repeated = await refundStripePayment(request);
    assert.equal(repeated.duplicate, true);
    assert.equal(provider.refundPosts, 1);

    const order = await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } });
    assert.equal(order.refundedCents, 400);
    assert.equal(order.refundPendingCents, 0);
    const report = executiveRevenue([{
      tenantId: order.tenantId,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      totalCents: order.totalCents,
      refundedCents: order.refundedCents,
      refundPendingCents: order.refundPendingCents,
      createdAt: order.createdAt.toISOString(),
      source: order.source
    }], 'demo-tenant');
    assert.equal(report.paidCents, 600);
    assert.equal(report.refundedCents, 400);

    const fullRefund = await refundStripePayment({
      ...request,
      reference: reference('7'),
      amountMinor: 600
    });
    assert.equal(fullRefund.orderStatus, 'REFUNDED');
    assert.equal(fullRefund.refundedAmountMinor, 1000);
    const fullyRefundedOrder = await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } });
    assert.equal(fullyRefundedOrder.paymentStatus, 'REFUNDED');
    assert.equal(fullyRefundedOrder.refundedCents, 1000);
  } finally {
    await db.$disconnect();
    await dispose();
  }
});

test('reembolsos pendentes reservam saldo e uma recusa não deixa o pedido pendente', async () => {
  const { db, dispose } = await createMigratedTestDb();
  try {
    const payment = await createPayment(db);
    const externalPending: StripeRefund = {
      id: 're_external_pending',
      amount: 700,
      currency: 'brl',
      status: 'pending',
      paymentIntentId: payment.paymentIntentId,
      reference: reference('2')
    };
    const provider = stripeFetch({
      paymentIntentId: payment.paymentIntentId,
      amount: payment.amount,
      refunds: [externalPending],
      refundStatus: 'pending'
    });
    await assert.rejects(
      refundStripePayment({
        db,
        secret: 'sk_test_local',
        paymentIntentId: payment.paymentIntentId,
        reference: reference('3'),
        amountMinor: 400,
        fetchImpl: provider.fetchImpl
      }),
      (error: unknown) => error instanceof StripeReconciliationError && error.code === 'stripe_refund_amount_invalid'
    );
    assert.equal(provider.refundPosts, 0);
    let order = await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } });
    assert.equal(order.paymentStatus, 'REFUND_PENDING');
    assert.equal(order.refundPendingCents, 700);

    await refundStripePayment({
      db,
      secret: 'sk_test_local',
      paymentIntentId: payment.paymentIntentId,
      reference: reference('4'),
      amountMinor: 300,
      fetchImpl: provider.fetchImpl
    });
    order = await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } });
    assert.equal(order.paymentStatus, 'REFUND_PENDING');
    assert.equal(order.refundPendingCents, 1000);

    const report = executiveRevenue([{
      tenantId: order.tenantId,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      totalCents: order.totalCents,
      refundedCents: order.refundedCents,
      refundPendingCents: order.refundPendingCents,
      createdAt: order.createdAt.toISOString(),
      source: order.source
    }], 'demo-tenant');
    assert.equal(report.refundPendingCents, 1000);
    assert.equal(report.paidCents, 1000);
  } finally {
    await db.$disconnect();
    await dispose();
  }
});

test('recusa explícita do provedor falha a operação e restaura o estado pago', async () => {
  const { db, dispose } = await createMigratedTestDb();
  try {
    const payment = await createPayment(db);
    const provider = stripeFetch({ paymentIntentId: payment.paymentIntentId, amount: payment.amount, rejectRefund: true });
    await assert.rejects(
      refundStripePayment({
        db,
        secret: 'sk_test_local',
        paymentIntentId: payment.paymentIntentId,
        reference: reference('5'),
        amountMinor: 250,
        fetchImpl: provider.fetchImpl
      }),
      (error: unknown) => error instanceof StripeReconciliationError && error.code === 'stripe_provider_rejected'
    );
    const order = await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } });
    assert.equal(order.paymentStatus, 'PAID_STRIPE');
    assert.equal(order.refundPendingCents, 0);
    assert.equal((await db.stripeOperation.findUniqueOrThrow({ where: { reference: reference('5') } })).status, 'failed');
  } finally {
    await db.$disconnect();
    await dispose();
  }
});

test('cancelamento Stripe é idempotente e cancelar a sessão não cancela o pagamento', async () => {
  const { db, dispose } = await createMigratedTestDb();
  try {
    const payment = await createPayment(db, {
      attemptStatus: 'requires_capture',
      orderStatus: 'PENDING_STRIPE'
    });
    const checkout = new CheckoutService(db);
    await checkout.cancelSession(payment.sessionId);
    assert.equal((await db.stripeAttempt.findUniqueOrThrow({ where: { paymentIntentId: payment.paymentIntentId } })).status, 'requires_capture');
    assert.equal(await db.stripeOperation.count({ where: { paymentIntentId: payment.paymentIntentId } }), 0);

    const provider = stripeFetch({
      paymentIntentId: payment.paymentIntentId,
      amount: payment.amount,
      status: 'requires_capture'
    });
    const request = {
      db,
      secret: 'sk_test_local',
      paymentIntentId: payment.paymentIntentId,
      reference: reference('6'),
      fetchImpl: provider.fetchImpl
    };
    const first = await cancelStripePayment(request);
    assert.equal(first.orderStatus, 'CANCELED_STRIPE');
    const repeated = await cancelStripePayment(request);
    assert.equal(repeated.duplicate, true);
    assert.equal(provider.cancelPosts, 1);
    assert.deepEqual(provider.cancelKeys, [`boopay_cancel_${request.reference}`]);
    assert.equal((await db.stripeOperation.findUniqueOrThrow({ where: { reference: reference('6') } })).status, 'completed');
    await recordStripeWebhookState({
      db,
      eventId: 'evt_success_after_cancel',
      eventName: 'payment_intent.succeeded',
      paymentIntentId: payment.paymentIntentId,
      state: { id: payment.paymentIntentId, amount: payment.amount, currency: 'brl', status: 'succeeded' },
      refundedAmountMinor: 0
    });
    assert.equal((await db.stripeAttempt.findUniqueOrThrow({ where: { paymentIntentId: payment.paymentIntentId } })).status, 'canceled');
    assert.equal((await db.chatOrder.findUniqueOrThrow({ where: { id: payment.orderId } })).paymentStatus, 'CANCELED_STRIPE');
  } finally {
    await db.$disconnect();
    await dispose();
  }
});
