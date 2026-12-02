import { z } from 'zod';
import { AccessError } from '../../security/credentials';
import { requestVtex, vtexKeys, vtexOrigin } from './managed-catalog-api';
import type { Prisma, StorefrontOrder } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import type { OrderDeliveryTracking } from '../../commerce/order-tracking';

const groupId = z.string().regex(/^[a-zA-Z0-9-]{1,64}$/);
const statuses = z.enum([
  'payment-pending', 'approve-payment', 'payment-approved', 'window-to-cancel', 'ready-for-handling',
  'authorize-fulfillment', 'release-to-fulfillment', 'handling', 'invoice', 'invoiced', 'canceled'
]);
const orderStatuses = z.array(z.object({
  orderId: z.string().min(1).max(100), orderGroup: groupId, salesChannel: z.string(),
  merchantName: z.string().nullish(), status: statuses, lastChange: z.iso.datetime({ offset: true }),
  packageAttachment: z.unknown().optional()
})).min(1).max(30);

const packageAttachment = z.object({
  packages: z.array(z.object({
    type: z.string().nullish(),
    courier: z.string().trim().max(100).nullish(),
    trackingNumber: z.string().trim().max(100).nullish(),
    courierStatus: z.object({
      finished: z.boolean().nullish(),
      data: z.array(z.unknown()).nullish()
    }).nullish()
  })).max(100)
});

function readPackageTracking(orders: { packageAttachment?: unknown }[]): OrderDeliveryTracking | undefined {
  const attachments = orders.map(order => packageAttachment.safeParse(order.packageAttachment));
  if (!attachments.every(attachment => attachment.success)) return undefined;
  return attachments.flatMap(({ data }) => data.packages.flatMap(pkg => {
    if (pkg.type && pkg.type !== 'Output') return [];
    const status = pkg.courierStatus?.finished ? 'DELIVERED'
      : pkg.courierStatus?.data?.length ? 'IN_TRANSIT' : null;
    if (!status && !pkg.trackingNumber) return [];
    return [{ status, codes: pkg.trackingNumber ? [{ number: pkg.trackingNumber, company: pkg.courier || null }] : [] }];
  })).slice(0, 20);
}

export function vtexOmsEnabled(account: string) {
  return (process.env.BOOPAY_VTEX_OMS_ACCOUNTS ?? '').split(',').some(value => value.trim() === account);
}

export async function readVtexOrderStatus(account: string, salesChannel: number, orderGroup: string,
  keys: z.infer<typeof vtexKeys>, transport: typeof fetch = fetch,
  expectedChanges: ReadonlyMap<string, number> = new Map()) {
  const group = groupId.parse(orderGroup);
  const orders = await requestVtex(vtexOrigin(account), '/api/oms/pvt/orders/order-group/' + encodeURIComponent(group),
    orderStatuses, transport, { keys, signal: AbortSignal.timeout(4500) });
  if (orders.some(order => order.orderGroup !== group || order.salesChannel !== String(salesChannel) ||
    (order.merchantName != null && order.merchantName !== account)) ||
    new Set(orders.map(order => order.orderId)).size !== orders.length) {
    throw new AccessError(502, 'vtex_invalid_response');
  }
  for (const [id, changedAt] of expectedChanges) {
    const item = orders.find(order => order.orderId === id);
    if (!item || Date.parse(item.lastChange) < changedAt) throw new AccessError(502, 'vtex_order_status_not_current');
  }
  const storeEventAt = new Date(Math.max(...orders.map(order => Date.parse(order.lastChange))));
  const active = orders.filter(order => order.status !== 'canceled');
  const deliveryTracking = readPackageTracking(active);
  const observed = { storeEventAt, deliveryTracking };
  if (active.length === 0) return { state: 'cancelled', storeStatus: 'canceled', ...observed };
  if (active.length !== orders.length) return { state: 'partially_cancelled', storeStatus: 'partially_canceled', ...observed };
  if (orders.some(order => order.status === 'payment-pending' || order.status === 'approve-payment')) {
    return { state: 'awaiting_store_payment', storeStatus: 'payment-pending', storePaid: false, ...observed };
  }
  if (orders.every(order => order.status === 'invoiced')) {
    return { state: 'invoiced', storeStatus: 'invoiced', storePaid: true, ...observed };
  }
  return { state: 'processing', storeStatus: 'payment-approved', storePaid: true, ...observed };
}

export async function persistVtexOrderStatus(db: Prisma.TransactionClient,
  order: Pick<StorefrontOrder, 'id' | 'vtexOrderGroup' | 'storeEventAt' | 'updatedAt' | 'deliveryTracking'>,
  status: Awaited<ReturnType<typeof readVtexOrderStatus>>) {
  const scope = { id: order.id, vtexOrderGroup: order.vtexOrderGroup };
  if (order.storeEventAt && status.storeEventAt < order.storeEventAt) return true;
  if (status.storeEventAt.getTime() === order.storeEventAt?.getTime()) {
    if (status.deliveryTracking === undefined || isDeepStrictEqual(order.deliveryTracking, status.deliveryTracking)) return true;
    const write = await db.storefrontOrder.updateMany({
      where: { ...scope, storeEventAt: order.storeEventAt, updatedAt: order.updatedAt },
      data: { deliveryTracking: status.deliveryTracking }
    });
    return write.count === 1;
  }
  const write = await db.storefrontOrder.updateMany({
    where: { ...scope,
      OR: [{ storeEventAt: null }, { storeEventAt: { lt: status.storeEventAt } }] },
    data: status
  });
  return write.count === 1;
}
