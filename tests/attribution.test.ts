import assert from "node:assert/strict";
import test from "node:test";
import {
  attributeConversion,
  ConversionEvent,
  TouchpointEvent,
} from "../src/analytics/attribution.js";
import { buildDashboardAttributionSummary } from "../src/dashboard/attribution-summary.js";

const baseTouchpoints: TouchpointEvent[] = [
  {
    eventId: "tp-1",
    storeId: "store-1",
    visitorId: "vis-100",
    sessionId: "sess-1",
    timestamp: "2026-11-01T10:00:00.000Z",
    channel: "paid_search",
    source: "google",
    medium: "cpc",
    campaign: "black-friday-topo",
    deviceType: "mobile",
  },
  {
    eventId: "tp-1", // duplicado proposital para testar deduplicação
    storeId: "store-1",
    visitorId: "vis-100",
    sessionId: "sess-1",
    timestamp: "2026-11-01T10:00:00.000Z",
    channel: "paid_search",
    source: "google",
    medium: "cpc",
    campaign: "black-friday-topo",
    deviceType: "mobile",
  },
  {
    eventId: "tp-2",
    storeId: "store-1",
    visitorId: "vis-100",
    sessionId: "sess-2",
    timestamp: "2026-11-02T14:00:00.000Z",
    channel: "social",
    source: "instagram",
    medium: "paid_social",
    campaign: "retargeting-carrinho",
    deviceType: "mobile",
  },
  {
    eventId: "tp-3",
    storeId: "store-1",
    visitorId: "vis-100",
    sessionId: "sess-3",
    timestamp: "2026-11-03T18:00:00.000Z",
    channel: "email",
    source: "klaviyo",
    medium: "email",
    campaign: "recuperacao-checkout",
    deviceType: "desktop",
  },
  {
    eventId: "tp-other-store",
    storeId: "store-2",
    visitorId: "vis-100",
    sessionId: "sess-9",
    timestamp: "2026-11-03T17:00:00.000Z",
    channel: "affiliate",
    source: "parceiro",
    medium: "referral",
  },
];

const conversionSample: ConversionEvent = {
  conversionId: "conv-900",
  orderId: "ord-900",
  storeId: "store-1",
  visitorId: "vis-100",
  timestamp: "2026-11-03T19:00:00.000Z",
  revenueCents: 10000, // R$ 100,00
  currency: "BRL",
};

test("deduplica touchpoints, isola por loja e aplica modelo linear com soma exata", () => {
  const res = attributeConversion(baseTouchpoints, conversionSample, {
    model: "linear",
    lookbackWindowDays: 30,
  });

  assert.equal(res.touchpointsCount, 3);
  assert.equal(res.credits.length, 3);
  const somaCentavos = res.credits.reduce((acc, c) => acc + c.attributedRevenueCents, 0);
  assert.equal(somaCentavos, 10000);
  assert.deepEqual(
    res.credits.map((c) => c.channel),
    ["paid_search", "social", "email"]
  );
});

test("aplica modelo time_decay priorizando touchpoints mais próximos da compra", () => {
  const res = attributeConversion(baseTouchpoints, conversionSample, {
    model: "time_decay",
    halfLifeHours: 24,
  });

  const [first, middle, last] = res.credits;
  assert.ok(last.attributedRevenueCents > middle.attributedRevenueCents);
  assert.ok(middle.attributedRevenueCents > first.attributedRevenueCents);
  assert.equal(
    first.attributedRevenueCents + middle.attributedRevenueCents + last.attributedRevenueCents,
    10000
  );
});

test("respeita janela de lookback e atribui a direct quando não há touchpoints válidos", () => {
  const oldTouchpoint: TouchpointEvent[] = [
    {
      ...baseTouchpoints[0],
      eventId: "tp-old",
      timestamp: "2026-09-01T10:00:00.000Z",
    },
  ];

  const res = attributeConversion(oldTouchpoint, conversionSample, {
    lookbackWindowDays: 30,
  });

  assert.equal(res.touchpointsCount, 1);
  assert.equal(res.credits[0].channel, "direct");
  assert.equal(res.credits[0].attributedRevenueCents, 10000);
});

test("agrega métricas multitoque corretamente para o dashboard da loja", () => {
  const conversions: ConversionEvent[] = [
    conversionSample,
    {
      conversionId: "conv-901",
      orderId: "ord-901",
      storeId: "store-1",
      visitorId: "vis-200",
      timestamp: "2026-11-04T12:00:00.000Z",
      revenueCents: 5000,
      currency: "BRL",
    },
  ];

  const summary = buildDashboardAttributionSummary(
    "store-1",
    baseTouchpoints,
    conversions,
    { model: "last_touch" }
  );

  assert.equal(summary.totalConversions, 2);
  assert.equal(summary.totalRevenueCents, 15000);
  assert.equal(summary.multiTouchConversions, 1);
  assert.equal(summary.multiTouchRatePct, 50);

  const emailMetric = summary.channels.find((c) => c.channel === "email");
  const directMetric = summary.channels.find((c) => c.channel === "direct");
  assert.equal(emailMetric?.attributedRevenueCents, 10000);
  assert.equal(directMetric?.attributedRevenueCents, 5000);
});
