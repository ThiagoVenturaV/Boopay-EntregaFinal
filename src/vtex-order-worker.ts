import { PrismaClient } from '@prisma/client';
import { setTimeout as wait } from 'node:timers/promises';
import { syncVtexOrderFeeds } from './connectors/vtex/order-feed';
import { CredentialService } from './security/credentials';

async function run() {
  const db = new PrismaClient();
  const stop = new AbortController();
  const once = process.argv.includes('--once');
  function stopWorker() { stop.abort(); }
  process.once('SIGINT', stopWorker);
  process.once('SIGTERM', stopWorker);
  try {
    const credentials = new CredentialService(db, process.env.BOOPAY_CREDENTIAL_KEY ?? '');
    do {
      try {
        const summary = await syncVtexOrderFeeds(credentials);
        console.log(JSON.stringify({ event: 'vtex_order_feed', ...summary }));
        if (once && summary.failures) process.exitCode = 1;
      } catch {
        console.error(JSON.stringify({ event: 'vtex_order_feed_failed' }));
        if (once) process.exitCode = 1;
      }
      if (!once && !stop.signal.aborted) {
        // Leave at least one minute between attempts, including account throttling.
        await wait(60000, undefined, { signal: stop.signal }).catch(() => {});
      }
    } while (!once && !stop.signal.aborted);
  } finally {
    process.off('SIGINT', stopWorker);
    process.off('SIGTERM', stopWorker);
    await db.$disconnect();
  }
}

void run().catch(() => {
  console.error(JSON.stringify({ event: 'vtex_order_worker_start_failed' }));
  process.exitCode = 1;
});
