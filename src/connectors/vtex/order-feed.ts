import { z } from 'zod';
import { AccessError, hashToken, type CredentialService } from '../../security/credentials';
import { requestVtex, vtexKeys, vtexOrigin } from './managed-catalog-api';
import { persistVtexOrderStatus, readVtexOrderStatus, vtexOmsEnabled } from './storefront-orders';

const eventsSchema = z.array(z.object({
  handle: z.string().min(1).max(8192),
  orderId: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
  currentChange: z.iso.datetime({ offset: true }).optional()
})).max(10);
type Keys = z.infer<typeof vtexKeys>;

async function commitFeed(account: string, keys: Keys, handles: string[], transport: typeof fetch) {
  if (!handles.length) return;
  const response = await transport(vtexOrigin(account) + '/api/orders/feed', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json',
      'X-VTEX-API-AppKey': keys.appKey, 'X-VTEX-API-AppToken': keys.appToken },
    body: JSON.stringify({ handles })
  });
  await response.body?.cancel();
  if (!response.ok) throw new AccessError(502, 'vtex_feed_commit_failed');
}

export async function syncVtexOrderFeeds(credentials: CredentialService, transport: typeof fetch = fetch) {
  const allowed = [...new Set((process.env.BOOPAY_VTEX_FEED_ACCOUNTS || '').split(',').map(account => account.trim()))]
    .filter(account => account && vtexOmsEnabled(account));
  const summary = { queues: 0, read: 0, committed: 0, deferred: 0, failures: 0 };
  if (!allowed.length) return summary;
  const db = credentials.db;
  const connections = await db.vtexConnection.findMany({
    where: { account: { in: allowed }, integration: { platform: 'vtex', revokedAt: null, merchant: { status: 'ativo' } } },
    select: { account: true, integrationId: true, salesChannel: true, encryptedKeys: true }
  });
  const queues = new Map<string, { account: string; keys: Keys; channels: Map<string, number> }>();
  for (const connection of connections) {
    try {
      const keys = vtexKeys.parse(JSON.parse(credentials.openVtexKeys(connection.integrationId, connection.encryptedKeys)));
      const key = connection.account + ':' + hashToken(keys.appKey);
      const queue = queues.get(key) ?? { account: connection.account, keys, channels: new Map<string, number>() };
      queue.channels.set(connection.integrationId, connection.salesChannel);
      queues.set(key, queue);
    } catch {
      summary.failures++;
    }
  }
  for (const [key, { account, keys, channels }] of queues) {
    try {
      const batch = await db.$transaction(async tx => {
        const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>
          `SELECT pg_try_advisory_xact_lock(hashtextextended(${'vtex-order-feed:' + key}, 0)) AS acquired`;
        if (!lock.acquired) return null;
        const events = await requestVtex(vtexOrigin(account), '/api/orders/feed?maxlot=10', eventsSchema, transport, { keys });
        const candidates = events.flatMap(({ orderId }) => [orderId, orderId.replace(/-\d{2}$/, '')]);
        const orders = await tx.storefrontOrder.findMany({
          where: { vtexOrderGroup: { in: [...new Set(candidates)] }, quote: { integrationId: { in: [...channels.keys()] } } },
          select: { id: true, vtexOrderGroup: true, storeEventAt: true, updatedAt: true, deliveryTracking: true,
            quote: { select: { integrationId: true } } }
        });
        const handles = new Set<string>();
        const matched = new Map<string, { order: typeof orders[number]; events: typeof events }>();
        for (const event of events) {
          const group = event.orderId.replace(/-\d{2}$/, '');
          const matches = orders.filter(order => order.vtexOrderGroup === group || order.vtexOrderGroup === event.orderId);
          if (!matches.length) {
            // This worker consumes only a dedicated Boopay feed. Other orders use no Boopay state.
            handles.add(event.handle);
          } else if (matches.length === 1) {
            const [order] = matches;
            const entry = matched.get(order.id) ?? { order, events: [] };
            entry.events.push(event);
            matched.set(order.id, entry);
          }
        }
        for (const { order, events } of matched.values()) {
          const changes = new Map<string, number>();
          for (const event of events) {
            changes.set(event.orderId, Math.max(changes.get(event.orderId) ?? 0,
              event.currentChange ? Date.parse(event.currentChange) : 0));
          }
          const salesChannel = channels.get(order.quote.integrationId);
          if (!order.vtexOrderGroup || salesChannel === undefined) continue;
          try {
            const status = await readVtexOrderStatus(account, salesChannel, order.vtexOrderGroup, keys, transport, changes);
            if (!await persistVtexOrderStatus(tx, order, status)) continue;
            for (const event of events) handles.add(event.handle);
          } catch (error) {
            if (!(error instanceof AccessError)) throw error;
            if (error.code === 'vtex_throttled') throw error;
          }
        }
        return { read: events.length, handles: [...handles] };
      }, { timeout: 60000 });
      if (!batch) continue;
      summary.queues++;
      summary.read += batch.read;
      // Acknowledge only after the database commits. Redelivered events are safe to apply again.
      await commitFeed(account, keys, batch.handles, transport);
      summary.committed += batch.handles.length;
      summary.deferred += batch.read - batch.handles.length;
    } catch {
      summary.failures++;
    }
  }
  return summary;
}
