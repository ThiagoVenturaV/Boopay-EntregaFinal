import type { PrismaClient } from '@prisma/client';

const batchSize = 500;
const intervalMs = 5 * 60_000;

export async function purgeExpiredSessions(db: PrismaClient, now = new Date()) {
  const expiresAt = { lte: now };
  const draft = {
    expiresAt,
    OR: [{ shopifyDeliveryDraft: { not: null } }, { ucpDeliveryState: { not: null } }, { ucpDeliveryLockUntil: { not: null } }]
  };
  const delivery = {
    quote: { expiresAt },
    OR: [{ cartContext: { not: null } }, { vtexCheckoutContext: { not: null } }]
  };
  const [logins, sessions, replays, drafts, reviews] = await Promise.all([
    db.portalLogin.findMany({ where: { expiresAt }, orderBy: { expiresAt: 'asc' }, take: batchSize, select: { id: true } }),
    db.portalSession.findMany({ where: { expiresAt }, orderBy: { expiresAt: 'asc' }, take: batchSize, select: { tokenHash: true } }),
    db.storefrontCheckoutReplay.findMany({ where: { expiresAt }, orderBy: { expiresAt: 'asc' }, take: batchSize, select: { scopeHash: true } }),
    db.storefrontQuote.findMany({ where: draft, orderBy: { expiresAt: 'asc' }, take: batchSize, select: { id: true } }),
    db.storefrontDeliveryReview.findMany({ where: delivery, orderBy: { createdAt: 'asc' }, take: batchSize, select: { id: true } })
  ]);
  await db.$transaction([
    db.portalLogin.deleteMany({ where: { expiresAt, id: { in: logins.map(login => login.id) } } }),
    db.portalSession.deleteMany({ where: { expiresAt, tokenHash: { in: sessions.map(session => session.tokenHash) } } }),
    db.storefrontCheckoutReplay.deleteMany({ where: { expiresAt, scopeHash: { in: replays.map(replay => replay.scopeHash) } } }),
    db.storefrontQuote.updateMany({
      where: { ...draft, id: { in: drafts.map(quote => quote.id) } },
      data: { shopifyDeliveryDraft: null, ucpDeliveryState: null, ucpDeliveryLockUntil: null }
    }),
    db.storefrontDeliveryReview.updateMany({
      where: { ...delivery, id: { in: reviews.map(review => review.id) } },
      data: { cartContext: null, vtexCheckoutContext: null }
    })
  ]);
}

export function scheduleExpiredSessionPurge(db: PrismaClient, onFailure: () => void) {
  let inFlight: Promise<void> | undefined;
  const run = () => {
    inFlight ??= purgeExpiredSessions(db).catch(onFailure).finally(() => { inFlight = undefined; });
  };
  const timer = setInterval(run, intervalMs);
  timer.unref();
  run();
  return async () => {
    clearInterval(timer);
    await inFlight;
  };
}
