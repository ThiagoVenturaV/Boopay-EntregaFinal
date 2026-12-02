export type AttributionModel = "first_touch" | "last_touch" | "linear" | "time_decay";

export interface TouchpointEvent {
  eventId: string;
  storeId: string;
  visitorId: string;
  sessionId: string;
  timestamp: string; // ISO-8601
  channel: string;
  source?: string;
  medium?: string;
  campaign?: string;
  landingPath?: string;
  deviceType?: "mobile" | "desktop" | "tablet" | "other";
}

export interface ConversionEvent {
  conversionId: string;
  orderId: string;
  storeId: string;
  visitorId: string;
  timestamp: string; // ISO-8601
  revenueCents: number;
  currency: string;
}

export interface AttributedCredit {
  eventId: string;
  channel: string;
  source: string;
  medium: string;
  campaign: string;
  weight: number; // soma = 1.0 por conversão
  attributedRevenueCents: number;
  touchTimestamp: string;
  position: "first" | "middle" | "last" | "single";
}

export interface ConversionAttributionResult {
  conversionId: string;
  orderId: string;
  storeId: string;
  visitorId: string;
  model: AttributionModel;
  lookbackWindowDays: number;
  revenueCents: number;
  touchpointsCount: number;
  credits: AttributedCredit[];
}

export interface AttributionOptions {
  model?: AttributionModel;
  lookbackWindowDays?: number;
  halfLifeHours?: number; // usado em time_decay (padrão: 72h)
}

const MS_PER_HOUR = 1000 * 60 * 60;
const MS_PER_DAY = MS_PER_HOUR * 24;

export function deduplicateTouchpoints(events: TouchpointEvent[]): TouchpointEvent[] {
  const seen = new Set<string>();
  const unique: TouchpointEvent[] = [];

  for (const ev of events) {
    const key = `${ev.storeId}:${ev.eventId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ev);
  }

  return unique.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
}

function resolvePosition(index: number, total: number): AttributedCredit["position"] {
  if (total === 1) return "single";
  if (index === 0) return "first";
  if (index === total - 1) return "last";
  return "middle";
}

function computeRawWeights(
  touchpoints: TouchpointEvent[],
  conversionTimeMs: number,
  model: AttributionModel,
  halfLifeHours: number
): number[] {
  const n = touchpoints.length;
  if (n === 0) return [];
  if (n === 1) return [1];

  switch (model) {
    case "first_touch":
      return touchpoints.map((_, idx) => (idx === 0 ? 1 : 0));

    case "last_touch":
      return touchpoints.map((_, idx) => (idx === n - 1 ? 1 : 0));

    case "linear":
      return touchpoints.map(() => 1 / n);

    case "time_decay": {
      const weights = touchpoints.map((tp) => {
        const ageHours = Math.max(
          0,
          (conversionTimeMs - new Date(tp.timestamp).getTime()) / MS_PER_HOUR
        );
        return Math.pow(0.5, ageHours / halfLifeHours);
      });
      const sum = weights.reduce((acc, w) => acc + w, 0);
      return sum > 0 ? weights.map((w) => w / sum) : touchpoints.map(() => 1 / n);
    }
  }
}

function distributeRevenueCents(revenueCents: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const raw = weights.map((w) => revenueCents * w);
  const floored = raw.map((v) => Math.floor(v));
  let remainder = revenueCents - floored.reduce((acc, v) => acc + v, 0);

  const remaindersIdx = raw
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < remainder; i++) {
    floored[remaindersIdx[i % remaindersIdx.length].idx] += 1;
  }

  return floored;
}

export function attributeConversion(
  touchpoints: TouchpointEvent[],
  conversion: ConversionEvent,
  options: AttributionOptions = {}
): ConversionAttributionResult {
  const model: AttributionModel = options.model ?? "time_decay";
  const lookbackWindowDays = options.lookbackWindowDays ?? 30;
  const halfLifeHours = options.halfLifeHours ?? 72;

  const conversionTimeMs = new Date(conversion.timestamp).getTime();
  const minTimeMs = conversionTimeMs - lookbackWindowDays * MS_PER_DAY;

  const validTouchpoints = deduplicateTouchpoints(touchpoints).filter((tp) => {
    if (tp.storeId !== conversion.storeId) return false;
    if (tp.visitorId !== conversion.visitorId) return false;
    const tpTimeMs = new Date(tp.timestamp).getTime();
    return tpTimeMs >= minTimeMs && tpTimeMs <= conversionTimeMs;
  });

  if (validTouchpoints.length === 0) {
    return {
      conversionId: conversion.conversionId,
      orderId: conversion.orderId,
      storeId: conversion.storeId,
      visitorId: conversion.visitorId,
      model,
      lookbackWindowDays,
      revenueCents: conversion.revenueCents,
      touchpointsCount: 1,
      credits: [
        {
          eventId: `direct-${conversion.conversionId}`,
          channel: "direct",
          source: "(direct)",
          medium: "(none)",
          campaign: "(none)",
          weight: 1,
          attributedRevenueCents: conversion.revenueCents,
          touchTimestamp: conversion.timestamp,
          position: "single",
        },
      ],
    };
  }

  const weights = computeRawWeights(
    validTouchpoints,
    conversionTimeMs,
    model,
    halfLifeHours
  );
  const allocatedCents = distributeRevenueCents(conversion.revenueCents, weights);

  const credits: AttributedCredit[] = validTouchpoints.map((tp, idx) => ({
    eventId: tp.eventId,
    channel: tp.channel || "direct",
    source: tp.source ?? "(direct)",
    medium: tp.medium ?? "(none)",
    campaign: tp.campaign ?? "(none)",
    weight: Number(weights[idx].toFixed(6)),
    attributedRevenueCents: allocatedCents[idx],
    touchTimestamp: tp.timestamp,
    position: resolvePosition(idx, validTouchpoints.length),
  }));

  return {
    conversionId: conversion.conversionId,
    orderId: conversion.orderId,
    storeId: conversion.storeId,
    visitorId: conversion.visitorId,
    model,
    lookbackWindowDays,
    revenueCents: conversion.revenueCents,
    touchpointsCount: validTouchpoints.length,
    credits,
  };
}
