import { PrismaClient } from '@prisma/client';

export async function getFunnelAttribution(db: PrismaClient, integrationId: string) {
const events = await db.storeEvent.findMany({
    where: { integrationId },
    orderBy: { occurredAt: 'asc' },
  });

  // Plugin envia view / add_to_cart / exit_intent (storeEventSchema).
  // Aceita também product_view / checkout_start / purchase se outro escritor usar esses nomes.
  const totalSessions = new Set(events.map(e => e.sessionHash)).size;
  const productViews = events.filter(e => e.kind === 'view' || e.kind === 'product_view').length;
  const addTocart = events.filter(e => e.kind === 'add_to_cart').length;
  const checkouts = events.filter(e => e.kind === 'checkout_start' || e.kind === 'exit_intent').length;
  const purchases = events.filter(e => e.kind === 'purchase').length;

  return {
    integrationId,
    funnel: {
      totalSessions,
      productViews,
      addTocart,
      checkouts,
      purchases,
    },
    conversionRates: {
      viewToCart: productViews > 0 ? (addTocart / productViews) * 100 : 0,
      cartToCheckout: addTocart > 0 ? (checkouts / addTocart) * 100 : 0,
      checkoutToPurchase: checkouts > 0 ? (purchases / checkouts) * 100 : 0,
    },
  };
}