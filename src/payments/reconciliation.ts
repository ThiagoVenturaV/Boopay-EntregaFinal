import { Prisma, PrismaClient } from '@prisma/client';
import {
  cancelStripePaymentIntent,
  createStripeRefund,
  listStripeRefunds,
  retrieveStripePaymentIntent,
  StripePaymentState,
  StripeProviderError,
  StripeRefund
} from './stripe';

export class StripeReconciliationError extends Error {
  constructor(readonly code: string, readonly statusCode: number) {
    super(code);
  }
}

type PaymentOperationKind = 'cancel' | 'refund';
type Transaction = Prisma.TransactionClient;

function operationError(code: string, statusCode = 409): StripeReconciliationError {
  return new StripeReconciliationError(code, statusCode);
}

function validReference(reference: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference);
}

async function lockAttempt(tx: Transaction, paymentIntentId: string) {
  await tx.$queryRaw`SELECT "paymentIntentId" FROM "StripeAttempt" WHERE "paymentIntentId" = ${paymentIntentId} FOR UPDATE`;
  const attempt = await tx.stripeAttempt.findUnique({ where: { paymentIntentId } });
  if (!attempt) throw operationError('stripe_payment_not_found', 404);
  return attempt;
}

function confirmedRefunds(refunds: StripeRefund[]): number {
  return refunds
    .filter(refund => refund.status === 'succeeded')
    .reduce((sum, refund) => sum + refund.amount, 0);
}

function pendingRefunds(refunds: StripeRefund[]): number {
  return refunds
    .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
    .reduce((sum, refund) => sum + refund.amount, 0);
}

async function synchronizeLocked(tx: Transaction, input: {
  paymentIntentId: string;
  state: StripePaymentState;
  refundedAmountMinor: number;
  pendingRefundAmountMinor: number;
  pendingRefundReferences?: string[];
  refundPendingAuthoritative?: boolean;
}, lockedAttempt?: Awaited<ReturnType<typeof lockAttempt>>) {
  const attempt = lockedAttempt || await lockAttempt(tx, input.paymentIntentId);
  if (attempt.amountMinor !== input.state.amount || attempt.currency !== input.state.currency.toLowerCase()) {
    throw operationError('stripe_amount_mismatch');
  }
  const refundTotal = Math.max(attempt.refundedAmountMinor, input.refundedAmountMinor);
  if (!Number.isSafeInteger(refundTotal) || refundTotal > attempt.amountMinor) {
    throw operationError('stripe_refund_amount_mismatch');
  }

  const pendingOperations = await tx.stripeOperation.findMany({
    where: { paymentIntentId: input.paymentIntentId, kind: 'refund', status: 'pending' },
    select: { reference: true, amountMinor: true }
  });
  const representedReferences = new Set(input.pendingRefundReferences || []);
  const unlistedPendingOperations = pendingOperations
    .filter(operation => !representedReferences.has(operation.reference))
    .reduce((sum, operation) => sum + operation.amountMinor, 0);
  const order = await tx.chatOrder.findUnique({ where: { paymentIntentId: input.paymentIntentId } });
  const computedPendingRefundAmountMinor = input.pendingRefundAmountMinor + unlistedPendingOperations;
  const pendingRefundAmountMinor = input.refundPendingAuthoritative === false && order
    ? Math.max(computedPendingRefundAmountMinor, order.refundPendingCents)
    : computedPendingRefundAmountMinor;
  if (refundTotal + pendingRefundAmountMinor > attempt.amountMinor) {
    throw operationError('stripe_refund_amount_mismatch');
  }
  let attemptStatus = attempt.status;
  if (refundTotal === attempt.amountMinor) attemptStatus = 'refunded';
  else if (refundTotal > 0) attemptStatus = 'partially_refunded';
  else if (['succeeded', 'canceled'].includes(attempt.status)) attemptStatus = attempt.status;
  else if (input.state.status === 'succeeded') attemptStatus = 'succeeded';
  else if (!['succeeded', 'partially_refunded', 'refunded', 'canceled'].includes(attempt.status)) {
    attemptStatus = input.state.status;
  }

  await tx.stripeAttempt.update({
    where: { paymentIntentId: input.paymentIntentId },
    data: { status: attemptStatus, refundedAmountMinor: refundTotal }
  });

  if (!order) return { paymentIntentId: input.paymentIntentId, status: attemptStatus, orderStatus: null };
  if (order.totalCents !== attempt.amountMinor) throw operationError('stripe_amount_mismatch');
  const orderRefundTotal = Math.max(order.refundedCents, refundTotal);
  if (orderRefundTotal > order.totalCents) throw operationError('stripe_refund_amount_mismatch');
  let paymentStatus = order.paymentStatus;
  if (orderRefundTotal === order.totalCents) paymentStatus = 'REFUNDED';
  else if (pendingRefundAmountMinor > 0 && input.state.status === 'succeeded' && paymentStatus !== 'CANCELED_STRIPE') {
    paymentStatus = 'REFUND_PENDING';
  } else if (orderRefundTotal > 0) {
    paymentStatus = 'PARTIALLY_REFUNDED';
  } else if (input.state.status === 'succeeded'
    && !['REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELED_STRIPE'].includes(paymentStatus)) {
    paymentStatus = 'PAID_STRIPE';
  } else if (input.state.status === 'canceled' && paymentStatus === 'PENDING_STRIPE') {
    paymentStatus = 'CANCELED_STRIPE';
  }
  const updated = await tx.chatOrder.update({
    where: { paymentIntentId: input.paymentIntentId },
    data: {
      paymentStatus,
      refundedCents: orderRefundTotal,
      refundPendingCents: pendingRefundAmountMinor
    }
  });
  return { paymentIntentId: input.paymentIntentId, status: attemptStatus, orderStatus: updated.paymentStatus };
}

async function synchronizePayment(input: {
  db: PrismaClient;
  paymentIntentId: string;
  state: StripePaymentState;
  refundedAmountMinor: number;
  pendingRefundAmountMinor: number;
  pendingRefundReferences?: string[];
  refundPendingAuthoritative?: boolean;
}) {
  return input.db.$transaction(async tx => {
    const attempt = await lockAttempt(tx, input.paymentIntentId);
    return synchronizeLocked(tx, input, attempt);
  });
}

export async function recordStripeWebhookState(input: {
  db: PrismaClient;
  eventId: string;
  eventName: string;
  paymentIntentId: string;
  state: StripePaymentState;
  refundedAmountMinor: number;
  pendingRefundIncrementMinor?: number;
  pendingRefundAmountMinor?: number;
  pendingRefundReferences?: string[];
  refundPendingAuthoritative?: boolean;
}) {
  try {
    return await input.db.$transaction(async tx => {
      const attempt = await lockAttempt(tx, input.paymentIntentId);
      if (attempt.amountMinor !== input.state.amount || attempt.currency !== input.state.currency.toLowerCase()) {
        throw operationError('stripe_amount_mismatch');
      }
      const order = await tx.chatOrder.findUnique({ where: { paymentIntentId: input.paymentIntentId } });
      if (!order || order.paymentMethod !== 'stripe') throw operationError('stripe_order_not_ready');
      const pendingOperations = await tx.stripeOperation.findMany({
        where: { paymentIntentId: input.paymentIntentId, kind: 'refund', status: 'pending' },
        select: { reference: true }
      });
      const pendingRefundAmountMinor = input.pendingRefundIncrementMinor === undefined
        ? input.pendingRefundAmountMinor ?? 0
        : order.refundPendingCents + input.pendingRefundIncrementMinor;
      if (input.pendingRefundIncrementMinor !== undefined
        && (!Number.isSafeInteger(input.pendingRefundIncrementMinor) || input.pendingRefundIncrementMinor <= 0)) {
        throw operationError('stripe_refund_amount_mismatch');
      }
      await tx.stripeEvent.create({
        data: { id: input.eventId, paymentIntentId: input.paymentIntentId, eventName: input.eventName }
      });
      return synchronizeLocked(tx, {
        paymentIntentId: input.paymentIntentId,
        state: input.state,
        refundedAmountMinor: input.refundedAmountMinor,
        pendingRefundAmountMinor,
        pendingRefundReferences: input.pendingRefundReferences ?? pendingOperations.map(item => item.reference),
        refundPendingAuthoritative: input.refundPendingAuthoritative
          ?? input.pendingRefundIncrementMinor !== undefined
      }, attempt);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
      && await input.db.stripeEvent.findUnique({ where: { id: input.eventId } })) {
      return { paymentIntentId: input.paymentIntentId, status: 'duplicate', orderStatus: null, duplicate: true };
    }
    throw error;
  }
}

export async function reconcileStripePayment(input: {
  db: PrismaClient;
  secret: string;
  paymentIntentId: string;
  fetchImpl?: typeof fetch;
}) {
  const attempt = await input.db.stripeAttempt.findUnique({ where: { paymentIntentId: input.paymentIntentId } });
  if (!attempt) throw operationError('stripe_payment_not_found', 404);
  const [state, refunds] = await Promise.all([
    retrieveStripePaymentIntent({
      secret: input.secret,
      paymentIntentId: input.paymentIntentId,
      fetchImpl: input.fetchImpl
    }),
    listStripeRefunds({
      secret: input.secret,
      paymentIntentId: input.paymentIntentId,
      fetchImpl: input.fetchImpl
    })
  ]);
  if (state.amount !== attempt.amountMinor || state.currency.toLowerCase() !== attempt.currency) {
    throw operationError('stripe_amount_mismatch');
  }
  const refundedAmountMinor = confirmedRefunds(refunds);
  const pendingRefundAmountMinor = pendingRefunds(refunds);
  if (refundedAmountMinor + pendingRefundAmountMinor > attempt.amountMinor) {
    throw operationError('stripe_refund_amount_mismatch');
  }
  if (refunds.some(refund => refund.currency.toLowerCase() !== attempt.currency)) {
    throw operationError('stripe_refund_currency_mismatch');
  }

  await input.db.$transaction(async tx => {
    await lockAttempt(tx, input.paymentIntentId);
    for (const refund of refunds) {
      if (!refund.reference) continue;
      const operation = await tx.stripeOperation.findUnique({ where: { reference: refund.reference } });
      if (operation && (operation.paymentIntentId !== input.paymentIntentId || operation.kind !== 'refund'
        || operation.amountMinor !== refund.amount)) {
        throw operationError('stripe_operation_reference_conflict');
      }
      await tx.stripeOperation.updateMany({
        where: { reference: refund.reference, paymentIntentId: input.paymentIntentId, kind: 'refund' },
        data: {
          providerObjectId: refund.id,
          status: refund.status === 'succeeded' ? 'completed'
            : refund.status === 'failed' || refund.status === 'canceled' ? 'failed' : 'pending'
        }
      });
    }
  });
  const result = await synchronizePayment({
    db: input.db,
    paymentIntentId: input.paymentIntentId,
    state,
    refundedAmountMinor,
    pendingRefundAmountMinor,
    refundPendingAuthoritative: true,
    pendingRefundReferences: refunds
      .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
      .flatMap(refund => refund.reference ? [refund.reference] : [])
  });
  return {
    ...result,
    state,
    providerStatus: state.status,
    refundedAmountMinor,
    pendingRefundAmountMinor,
    refunds
  };
}

async function startOperation(input: {
  db: PrismaClient;
  paymentIntentId: string;
  reference: string;
  kind: PaymentOperationKind;
  amountMinor: number;
  providerStatus: string;
  providerPendingRefundAmountMinor?: number;
}) {
  if (!validReference(input.reference)) throw operationError('stripe_operation_reference_invalid', 400);
  return input.db.$transaction(async tx => {
    const attempt = await lockAttempt(tx, input.paymentIntentId);
    const existing = await tx.stripeOperation.findUnique({ where: { reference: input.reference } });
    if (existing) {
      if (existing.paymentIntentId !== input.paymentIntentId || existing.kind !== input.kind
        || existing.amountMinor !== input.amountMinor) {
        throw operationError('stripe_operation_reference_conflict');
      }
      return { operation: existing, duplicate: true };
    }

    const pending = await tx.stripeOperation.findFirst({
      where: { paymentIntentId: input.paymentIntentId, kind: input.kind, status: 'pending' }
    });
    if (pending) throw operationError('stripe_operation_pending');

    if (input.kind === 'cancel') {
      if (attempt.refundedAmountMinor > 0 || ['succeeded', 'partially_refunded', 'refunded'].includes(attempt.status)) {
        throw operationError('stripe_payment_already_succeeded');
      }
      if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'requires_capture'].includes(input.providerStatus)
        && input.providerStatus !== 'canceled') {
        throw operationError('stripe_payment_not_cancellable');
      }
    } else {
      const order = await tx.chatOrder.findUnique({ where: { paymentIntentId: input.paymentIntentId } });
      if (input.providerStatus !== 'succeeded' || !order
        || !['PAID_STRIPE', 'PARTIALLY_REFUNDED', 'REFUND_PENDING'].includes(order.paymentStatus)) {
        throw operationError('stripe_payment_not_refundable');
      }
      const providerPending = input.providerPendingRefundAmountMinor || 0;
      const available = attempt.amountMinor - Math.max(attempt.refundedAmountMinor, order.refundedCents)
        - providerPending;
      if (input.amountMinor <= 0 || input.amountMinor > available) {
        throw operationError('stripe_refund_amount_invalid');
      }
    }

    const operation = await tx.stripeOperation.create({
      data: {
        reference: input.reference,
        paymentIntentId: input.paymentIntentId,
        kind: input.kind,
        amountMinor: input.amountMinor,
        status: input.kind === 'cancel' && input.providerStatus === 'canceled' ? 'completed' : 'pending'
      }
    });
    if (input.kind === 'refund') {
      await tx.chatOrder.update({
        where: { paymentIntentId: input.paymentIntentId },
        data: {
          paymentStatus: 'REFUND_PENDING',
          refundPendingCents: { increment: input.amountMinor }
        }
      });
    }
    return { operation, duplicate: false };
  });
}

async function updateOperation(input: {
  db: PrismaClient;
  reference: string;
  status: 'pending' | 'completed' | 'failed';
  providerObjectId?: string;
  errorCode?: string;
}) {
  return input.db.$transaction(async tx => {
    const operation = await tx.stripeOperation.findUnique({ where: { reference: input.reference } });
    if (!operation) throw operationError('stripe_operation_not_found', 404);
    await lockAttempt(tx, operation.paymentIntentId);
    const latest = await tx.stripeOperation.findUniqueOrThrow({ where: { reference: input.reference } });
    if (latest.status === 'completed' && input.status !== 'completed') return latest;
    return tx.stripeOperation.update({
      where: { reference: input.reference },
      data: {
        status: input.status,
        providerObjectId: input.providerObjectId,
        errorCode: input.errorCode
      }
    });
  });
}

async function providerFailure(input: {
  db: PrismaClient;
  reference: string;
  error: unknown;
  refundState?: {
    paymentIntentId: string;
    state: StripePaymentState;
    refundedAmountMinor: number;
    pendingRefundAmountMinor: number;
    pendingRefundReferences: string[];
  };
}): Promise<never> {
  if (!(input.error instanceof StripeProviderError)) throw input.error;
  if (input.error.code === 'stripe_provider_rejected') {
    const operation = await updateOperation({
      db: input.db,
      reference: input.reference,
      status: 'failed',
      errorCode: input.error.code
    });
    if (operation.kind === 'refund' && input.refundState) {
      await synchronizePayment({
        db: input.db,
        ...input.refundState,
        refundPendingAuthoritative: true
      });
    }
  }
  throw operationError(input.error.code, input.error.code === 'stripe_provider_rejected' ? input.error.statusCode : 502);
}

export async function cancelStripePayment(input: {
  db: PrismaClient;
  secret: string;
  paymentIntentId: string;
  reference: string;
  fetchImpl?: typeof fetch;
}) {
  if (!validReference(input.reference)) throw operationError('stripe_operation_reference_invalid', 400);
  const reconciled = await reconcileStripePayment(input);
  const state = reconciled.state;
  const attempt = await input.db.stripeAttempt.findUnique({ where: { paymentIntentId: input.paymentIntentId } });
  if (!attempt) throw operationError('stripe_payment_not_found', 404);
  if (attempt.amountMinor !== state.amount || attempt.currency !== state.currency.toLowerCase()) {
    throw operationError('stripe_amount_mismatch');
  }
  const { operation, duplicate } = await startOperation({
    ...input,
    kind: 'cancel',
    amountMinor: 0,
    providerStatus: state.status
  });
  if (operation.status === 'completed') {
    const synchronized = await synchronizePayment({
      db: input.db,
      paymentIntentId: input.paymentIntentId,
      state,
      refundedAmountMinor: reconciled.refundedAmountMinor,
      pendingRefundAmountMinor: reconciled.pendingRefundAmountMinor,
      pendingRefundReferences: reconciled.refunds
        .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
        .flatMap(refund => refund.reference ? [refund.reference] : []),
      refundPendingAuthoritative: true
    });
    return { ...synchronized, reference: input.reference, duplicate };
  }
  if (operation.status === 'failed') throw operationError(operation.errorCode || 'stripe_operation_failed', 409);

  try {
    const result = state.status === 'canceled'
      ? state
      : await cancelStripePaymentIntent({ ...input, fetchImpl: input.fetchImpl });
    const synchronized = await synchronizePayment({
      db: input.db,
      paymentIntentId: input.paymentIntentId,
      state: result,
      refundedAmountMinor: reconciled.refundedAmountMinor,
      pendingRefundAmountMinor: reconciled.pendingRefundAmountMinor,
      pendingRefundReferences: reconciled.refunds
        .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
        .flatMap(refund => refund.reference ? [refund.reference] : []),
      refundPendingAuthoritative: true
    });
    const completed = result.status === 'canceled';
    await updateOperation({
      db: input.db,
      reference: input.reference,
      status: completed ? 'completed' : 'pending',
      providerObjectId: result.id
    });
    return { ...synchronized, reference: input.reference, duplicate };
  } catch (error) {
    return providerFailure({ db: input.db, reference: input.reference, error });
  }
}

export async function refundStripePayment(input: {
  db: PrismaClient;
  secret: string;
  paymentIntentId: string;
  reference: string;
  amountMinor: number;
  fetchImpl?: typeof fetch;
}) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw operationError('stripe_refund_amount_invalid', 400);
  }
  if (!validReference(input.reference)) throw operationError('stripe_operation_reference_invalid', 400);
  const current = await reconcileStripePayment(input);
  const knownRefund = current.refunds.find(refund => refund.reference === input.reference);
  if (knownRefund) {
    if (knownRefund.amount !== input.amountMinor) throw operationError('stripe_operation_reference_conflict');
    const status = knownRefund.status === 'succeeded' ? 'completed'
      : knownRefund.status === 'failed' || knownRefund.status === 'canceled' ? 'failed' : 'pending';
    await input.db.$transaction(async tx => {
      await lockAttempt(tx, input.paymentIntentId);
      const existing = await tx.stripeOperation.findUnique({ where: { reference: input.reference } });
      if (existing && (existing.paymentIntentId !== input.paymentIntentId || existing.kind !== 'refund'
        || existing.amountMinor !== input.amountMinor)) {
        throw operationError('stripe_operation_reference_conflict');
      }
      if (existing) {
        if (existing.status !== 'completed' || status === 'completed') {
          await tx.stripeOperation.update({
            where: { reference: input.reference },
            data: { status, providerObjectId: knownRefund.id, errorCode: status === 'failed' ? 'stripe_refund_failed' : null }
          });
        }
      } else {
        await tx.stripeOperation.create({
          data: {
            reference: input.reference,
            paymentIntentId: input.paymentIntentId,
            kind: 'refund',
            amountMinor: knownRefund.amount,
            status,
            providerObjectId: knownRefund.id,
            errorCode: status === 'failed' ? 'stripe_refund_failed' : null
          }
        });
      }
    });
    if (status === 'failed') throw operationError('stripe_refund_failed');
    return { ...current, reference: input.reference, duplicate: true };
  }
  const { operation, duplicate } = await startOperation({
    ...input,
    kind: 'refund',
    providerStatus: current.providerStatus,
    providerPendingRefundAmountMinor: pendingRefunds(current.refunds)
  });
  if (operation.status === 'completed') {
    return { paymentIntentId: input.paymentIntentId, status: current.orderStatus, reference: input.reference, duplicate };
  }
  if (operation.status === 'failed') throw operationError(operation.errorCode || 'stripe_operation_failed', 409);

  try {
    const refund = await createStripeRefund(input);
    if (refund.status === 'failed' || refund.status === 'canceled') {
      await updateOperation({
        db: input.db,
        reference: input.reference,
        status: 'failed',
        providerObjectId: refund.id,
        errorCode: 'stripe_refund_failed'
      });
      await synchronizePayment({
        db: input.db,
        paymentIntentId: input.paymentIntentId,
        state: current.state,
        refundedAmountMinor: current.refundedAmountMinor,
        pendingRefundAmountMinor: pendingRefunds(current.refunds),
        pendingRefundReferences: current.refunds
          .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
          .flatMap(refund => refund.reference ? [refund.reference] : []),
        refundPendingAuthoritative: true
      });
      throw operationError('stripe_refund_failed');
    }
    await updateOperation({
      db: input.db,
      reference: input.reference,
      status: refund.status === 'succeeded' ? 'completed' : 'pending',
      providerObjectId: refund.id,
    });
    const synchronized = await reconcileStripePayment(input);
    return { ...synchronized, reference: input.reference, duplicate };
  } catch (error) {
    return providerFailure({
      db: input.db,
      reference: input.reference,
      error,
      refundState: {
        paymentIntentId: input.paymentIntentId,
        state: current.state,
        refundedAmountMinor: current.refundedAmountMinor,
        pendingRefundAmountMinor: pendingRefunds(current.refunds),
        pendingRefundReferences: current.refunds
          .filter(refund => refund.status === 'pending' || refund.status === 'requires_action')
          .flatMap(refund => refund.reference ? [refund.reference] : [])
      }
    });
  }
}
