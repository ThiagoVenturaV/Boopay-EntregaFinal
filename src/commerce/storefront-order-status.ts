import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AccessError, hashToken } from '../security/credentials';
import { orderTrackingCode } from './order-tracking';

const wooStatusFields = z.object({
  reference: z.string().uuid(),
  order_id: z.number().int().positive().max(2_147_483_647),
  status: z.enum(['pending', 'on-hold', 'processing', 'completed', 'cancelled', 'failed', 'refunded']),
  paid: z.boolean(),
  tracking: z.array(orderTrackingCode).max(20).optional(),
  occurred_at: z.iso.datetime()
}).strict();

export const wooOrderStatusEvent = z.discriminatedUnion('version', [
  wooStatusFields.extend({ version: z.literal(1) }),
  wooStatusFields.extend({
    version: z.literal(2),
    proof: z.string().regex(/^[a-f0-9]{64}$/),
    total: z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/),
    currency: z.literal('BRL')
  })
]);

export async function applyWooOrderStatus(
  db: PrismaClient, integrationId: string, event: z.infer<typeof wooOrderStatusEvent>
) {
  const occurredAt = new Date(event.occurred_at);
  if (occurredAt.getTime() > Date.now() + 5 * 60_000) throw new AccessError(400, 'invalid_event_time');
  const scope = { id: event.reference, quote: { integrationId } };
  const state = {
    pending: 'awaiting_bank_transfer',
    'on-hold': 'awaiting_bank_transfer',
    processing: 'processing',
    completed: 'completed',
    cancelled: 'cancelled',
    failed: 'failed',
    refunded: 'refunded'
  }[event.status];
  const data = { state, storeStatus: event.status, storeEventAt: occurredAt,
    ...(event.paid ? { storePaid: true } : {}),
    ...(event.tracking && { deliveryTracking: event.tracking.map(code => ({ status: null, codes: [code] })) }) };
  if (event.version === 2 && (event.status === 'on-hold' ||
    (event.paid && ['processing', 'completed'].includes(event.status)))) {
    const [reais, cents = ''] = event.total.split('.');
    const linked = await db.storefrontOrder.updateMany({
      where: {
        ...scope, storeOrderId: null, state: 'reconciliation_required',
        reconciliationProofHash: hashToken(event.proof),
        review: { totalCents: BigInt(reais + cents.padEnd(2, '0')) },
        createdAt: { lte: new Date(occurredAt.getTime() + 5 * 60_000) }
      },
      data: { ...data, storeOrderId: event.order_id }
    });
    if (linked.count) return { status: 'accepted' };
  }
  const result = await db.storefrontOrder.updateMany({
    where: {
      ...scope,
      storeOrderId: event.order_id,
      OR: [
        { storeEventAt: null },
        { storeEventAt: { lt: occurredAt } }
      ]
    },
    data
  });
  if (!result.count) {
    // The plugin can report the change while the checkout response is still being persisted.
    const unlinked = await db.storefrontOrder.findFirst({
      where: { ...scope, storeOrderId: null, createdAt: { gt: new Date(Date.now() - 60_000) } },
      select: { id: true }
    });
    if (unlinked) throw new AccessError(503, 'order_link_pending');
  }
  return { status: 'accepted' };
}
