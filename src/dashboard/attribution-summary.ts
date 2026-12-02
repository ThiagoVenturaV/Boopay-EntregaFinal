import {
  attributeConversion,
  AttributionModel,
  AttributionOptions,
  ConversionAttributionResult,
  ConversionEvent,
  TouchpointEvent,
} from "../analytics/attribution.js";

export interface ChannelAttributionMetric {
  channel: string;
  attributedConversions: number;
  attributedRevenueCents: number;
  revenueSharePct: number;
  firstTouchCount: number;
  assistTouchCount: number;
  lastTouchCount: number;
}

export interface DashboardAttributionSummary {
  storeId: string;
  model: AttributionModel;
  lookbackWindowDays: number;
  totalConversions: number;
  totalRevenueCents: number;
  multiTouchConversions: number;
  multiTouchRatePct: number;
  avgTouchpointsPerConversion: number;
  channels: ChannelAttributionMetric[];
  conversions: ConversionAttributionResult[];
}

export function buildDashboardAttributionSummary(
  storeId: string,
  touchpoints: TouchpointEvent[],
  conversions: ConversionEvent[],
  options: AttributionOptions = {}
): DashboardAttributionSummary {
  const model: AttributionModel = options.model ?? "time_decay";
  const lookbackWindowDays = options.lookbackWindowDays ?? 30;

  const storeConversions = conversions.filter((c) => c.storeId === storeId);
  const results = storeConversions.map((conv) =>
    attributeConversion(touchpoints, conv, { ...options, model, lookbackWindowDays })
  );

  const totalConversions = results.length;
  const totalRevenueCents = results.reduce((acc, r) => acc + r.revenueCents, 0);
  const multiTouchConversions = results.filter((r) => r.touchpointsCount > 1).length;
  const totalTouchpoints = results.reduce((acc, r) => acc + r.touchpointsCount, 0);

  const channelMap = new Map<
    string,
    {
      channel: string;
      attributedConversions: number;
      attributedRevenueCents: number;
      firstTouchCount: number;
      assistTouchCount: number;
      lastTouchCount: number;
    }
  >();

  for (const res of results) {
    for (const credit of res.credits) {
      const current = channelMap.get(credit.channel) ?? {
        channel: credit.channel,
        attributedConversions: 0,
        attributedRevenueCents: 0,
        firstTouchCount: 0,
        assistTouchCount: 0,
        lastTouchCount: 0,
      };

      current.attributedConversions += credit.weight;
      current.attributedRevenueCents += credit.attributedRevenueCents;

      if (credit.position === "first" || credit.position === "single") {
        current.firstTouchCount += 1;
      }
      if (credit.position === "middle") {
        current.assistTouchCount += 1;
      }
      if (credit.position === "last" || credit.position === "single") {
        current.lastTouchCount += 1;
      }

      channelMap.set(credit.channel, current);
    }
  }

  const channels: ChannelAttributionMetric[] = Array.from(channelMap.values())
    .map((item) => ({
      ...item,
      attributedConversions: Number(item.attributedConversions.toFixed(4)),
      revenueSharePct:
        totalRevenueCents > 0
          ? Number(((item.attributedRevenueCents / totalRevenueCents) * 100).toFixed(2))
          : 0,
    }))
    .sort((a, b) => b.attributedRevenueCents - a.attributedRevenueCents);

  return {
    storeId,
    model,
    lookbackWindowDays,
    totalConversions,
    totalRevenueCents,
    multiTouchConversions,
    multiTouchRatePct:
      totalConversions > 0
        ? Number(((multiTouchConversions / totalConversions) * 100).toFixed(2))
        : 0,
    avgTouchpointsPerConversion:
      totalConversions > 0
        ? Number((totalTouchpoints / totalConversions).toFixed(2))
        : 0,
    channels,
    conversions: results,
  };
}
