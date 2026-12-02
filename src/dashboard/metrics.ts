export const PAID_STATUSES = new Set(['PAID_SANDBOX', 'PAID_STRIPE']);
export const PENDING_STATUSES = new Set(['PENDING_STRIPE', 'PENDING']);
export const REFUND_STATUSES = new Set(['REFUNDED', 'PARTIALLY_REFUNDED']);
export const REFUND_PENDING_STATUSES = new Set(['REFUND_PENDING']);

export interface RevenueOrder {
  tenantId: string;
  paymentStatus: string;
  paymentMethod: string;
  totalCents: number;
  refundedCents?: number;
  refundPendingCents?: number;
  createdAt: string;
  source: string;
}

export interface RevenueReport {
  tenantId: string;
  period: { from: string | null; to: string | null };
  paidCents: number;
  pendingCents: number;
  refundedCents: number;
  refundPendingCents: number;
  byMethod: Array<{ paymentMethod: string; paidCents: number }>;
  bySource: Array<{ source: string; paidCents: number }>;
  orderCount: number;
}

export function executiveRevenue(orders: RevenueOrder[], tenantId: string, period?: { from?: string; to?: string }): RevenueReport {
  const from = period?.from ?? null;
  const to = period?.to ?? null;
  const scoped = orders.filter(order => {
    if (order.tenantId !== tenantId) return false;
    if (from && order.createdAt < from) return false;
    if (to && order.createdAt > to) return false;
    return true;
  });
  const paid = scoped.filter(order => PAID_STATUSES.has(order.paymentStatus)
    || REFUND_STATUSES.has(order.paymentStatus)
    || REFUND_PENDING_STATUSES.has(order.paymentStatus)
    || (order.refundPendingCents || 0) > 0);
  const pending = scoped.filter(order => PENDING_STATUSES.has(order.paymentStatus));
  const refunded = scoped.filter(order => REFUND_STATUSES.has(order.paymentStatus) || (order.refundedCents || 0) > 0);
  const refundPending = scoped.filter(order => REFUND_PENDING_STATUSES.has(order.paymentStatus)
    || (order.refundPendingCents || 0) > 0);
  const paidNet = (order: RevenueOrder) => {
    const refundedCents = order.paymentStatus === 'REFUNDED'
      ? (order.refundedCents || order.totalCents)
      : order.refundedCents || 0;
    return Math.max(0, order.totalCents - Math.min(order.totalCents, refundedCents));
  };
  const byMethod = new Map<string, number>();
  const bySource = new Map<string, number>();
  for (const order of paid) {
    const amount = paidNet(order);
    if (amount === 0) continue;
    byMethod.set(order.paymentMethod, (byMethod.get(order.paymentMethod) || 0) + amount);
    bySource.set(order.source, (bySource.get(order.source) || 0) + amount);
  }
  return {
    tenantId,
    period: { from, to },
    paidCents: paid.reduce((sum, order) => sum + paidNet(order), 0),
    pendingCents: pending.reduce((sum, order) => sum + order.totalCents, 0),
    refundedCents: refunded.reduce((sum, order) => sum + (order.paymentStatus === 'REFUNDED'
      ? (order.refundedCents || order.totalCents)
      : (order.refundedCents || 0)), 0),
    refundPendingCents: refundPending.reduce((sum, order) => sum + (order.refundPendingCents
      ?? (order.paymentStatus === 'REFUND_PENDING' ? Math.max(0, order.totalCents - (order.refundedCents ?? 0)) : 0)), 0),
    byMethod: [...byMethod.entries()].map(([paymentMethod, paidCents]) => ({ paymentMethod, paidCents })).sort((a, b) => a.paymentMethod.localeCompare(b.paymentMethod)),
    bySource: [...bySource.entries()].map(([source, paidCents]) => ({ source, paidCents })).sort((a, b) => a.source.localeCompare(b.source)),
    orderCount: paid.filter(order => paidNet(order) > 0).length
  };
}

export interface CartSession {
  tenantId: string;
  status: string;
  updatedAt: string;
  totalCents: number;
}

export function cartFunnel(sessions: CartSession[], tenantId: string, nowIso: string, abandonAfterMs: number) {
  const now = Date.parse(nowIso);
  const scoped = sessions.filter(session => session.tenantId === tenantId);
  let open = 0;
  let abandoned = 0;
  let converted = 0;
  let abandonedCents = 0;
  for (const session of scoped) {
    if (session.status === 'completed') {
      converted += 1;
      continue;
    }
    const age = now - Date.parse(session.updatedAt);
    if (age >= abandonAfterMs) {
      abandoned += 1;
      abandonedCents += session.totalCents;
    } else {
      open += 1;
    }
  }
  const base = open + abandoned + converted;
  return {
    tenantId,
    open,
    abandoned,
    converted,
    abandonedCents,
    abandonmentRate: base === 0 ? null : abandoned / base,
    denominator: base,
    windowMs: abandonAfterMs
  };
}

export interface ProductRow {
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  stock: number;
  inStock: boolean;
  geoScore: number;
  source: string;
}

export function filterProducts(products: ProductRow[], filter: { category?: string; inStock?: boolean; q?: string }) {
  const query = filter.q?.trim().toLowerCase();
  return products.filter(product => {
    if (filter.category && product.category !== filter.category) return false;
    if (filter.inStock !== undefined && product.inStock !== filter.inStock) return false;
    if (query && !`${product.name} ${product.sku}`.toLowerCase().includes(query)) return false;
    return true;
  });
}

export function productsToCsv(products: ProductRow[]): string {
  const header = 'sku,name,category,price_cents,stock,in_stock,geo_score,source';
  const lines = products.map(product =>
    [product.sku, csv(product.name), csv(product.category), product.priceCents, product.stock, product.inStock, product.geoScore, product.source].join(',')
  );
  return [header, ...lines].join('\n');
}

function csv(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function geoSummary(products: ProductRow[]) {
  if (products.length === 0) return { count: 0, averageScore: null, eligible: 0 };
  const eligible = products.filter(product => product.geoScore >= 70).length;
  const average = products.reduce((sum, product) => sum + product.geoScore, 0) / products.length;
  return { count: products.length, averageScore: Math.round(average * 10) / 10, eligible };
}

export interface AiSample {
  outcome: 'ok' | 'failed' | 'refused';
  latencyMs: number | null;
  costCents: number | null;
  provider?: string;
}

export function aiQuality(samples: AiSample[]) {
  const failed = samples.filter(sample => sample.outcome === 'failed').length;
  const refused = samples.filter(sample => sample.outcome === 'refused').length;
  const latencies = samples.flatMap(sample => sample.latencyMs === null ? [] : [sample.latencyMs]).sort((a, b) => a - b);
  const costs = samples.flatMap(sample => sample.costCents === null ? [] : [sample.costCents]);
  const latencyComplete = samples.length > 0 && latencies.length === samples.length;
  const costComplete = samples.length > 0 && costs.length === samples.length;
  return {
    calls: samples.length,
    failed,
    refused,
    failureRate: samples.length === 0 ? null : failed / samples.length,
    p50LatencyMs: latencyComplete ? latencies[Math.floor((latencies.length - 1) / 2)] : null,
    costCents: costComplete ? costs.reduce((sum, cost) => sum + cost, 0) : null
  };
}

export function exampleCostCents(input: { inputTokens: number; outputTokens: number; inputCentsPerMillion: number; outputCentsPerMillion: number }) {
  const inputCost = (input.inputTokens / 1_000_000) * input.inputCentsPerMillion;
  const outputCost = (input.outputTokens / 1_000_000) * input.outputCentsPerMillion;
  return Math.round(inputCost + outputCost);
}
