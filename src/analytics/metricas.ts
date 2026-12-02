export const PAID_STATUSES = new Set(['PAID_SANDBOX', 'PAID_STRIPE']);
export const PENDING_STATUSES = new Set(['PENDING_STRIPE', 'PENDING']);
export const REFUNDED_STATUSES = new Set(['REFUNDED']);
export const REFUND_PENDING_STATUSES = new Set(['REFUND_PENDING']);
export const CANCELLED_STATUSES = new Set(['CANCELLED', 'CANCELED']);

export interface AnalyticsPeriod {
  from?: string;
  to?: string;
}

export interface AnalyticsFilter {
  tenantId: string;
  period?: AnalyticsPeriod;
  source?: string;
}

export interface RevenueOrder {
  tenantId: string;
  paymentStatus: string;
  paymentMethod: string;
  totalCents: number;
  createdAt: string;
  source: string;
  status?: string;
}

export interface RevenueReport {
  tenantId: string;
  period: { from: string | null; to: string | null };
  source: string | null;
  totalOrders: number;
  paidCents: number;
  pendingCents: number;
  refundedCents: number;
  refundPendingCents: number;
  cancelledCents: number;
  byMethod: Array<{ paymentMethod: string; paidCents: number }>;
  bySource: Array<{ source: string; paidCents: number }>;
  orderCount: number;
  pendingCount: number;
  refundedCount: number;
  refundPendingCount: number;
  cancelledCount: number;
}

export interface CartSession {
  tenantId: string;
  status: string;
  updatedAt: string;
  createdAt?: string;
  totalCents: number;
  source?: string;
}

export interface CheckoutFunnelReport {
  tenantId: string;
  period: { from: string | null; to: string | null };
  source: string | null;
  open: number;
  abandoned: number;
  converted: number;
  cancelled: number;
  expired: number;
  abandonedCents: number;
  conversionRate: number | null;
  abandonmentRate: number | null;
  denominator: number;
  windowMs: number;
}

function normalizeFilter(filter: AnalyticsFilter) {
  if (!filter.tenantId.trim()) throw new TypeError('tenantId must not be empty');
  if (filter.source !== undefined && !filter.source.trim()) throw new TypeError('source must not be empty');

  const from = filter.period?.from;
  const to = filter.period?.to;
  const fromMs = from === undefined ? null : Date.parse(from);
  const toMs = to === undefined ? null : Date.parse(to);
  if (fromMs !== null && !Number.isFinite(fromMs)) throw new RangeError('period.from must be a valid timestamp');
  if (toMs !== null && !Number.isFinite(toMs)) throw new RangeError('period.to must be a valid timestamp');
  if (fromMs !== null && toMs !== null && fromMs >= toMs) {
    throw new RangeError('period.from must be earlier than period.to');
  }

  return {
    tenantId: filter.tenantId,
    source: filter.source,
    from: from ?? null,
    to: to ?? null,
    fromMs,
    toMs
  };
}

function isInScope(
  row: { tenantId: string; createdAt?: string; source?: string },
  filter: ReturnType<typeof normalizeFilter>
): boolean {
  if (row.tenantId !== filter.tenantId) return false;
  if (filter.source !== undefined && row.source !== filter.source) return false;
  if (filter.fromMs === null && filter.toMs === null) return true;
  if (!row.createdAt) return false;
  const createdAt = Date.parse(row.createdAt);
  if (!Number.isFinite(createdAt)) throw new RangeError('createdAt must be a valid timestamp');
  if (filter.fromMs !== null && createdAt < filter.fromMs) return false;
  if (filter.toMs !== null && createdAt >= filter.toMs) return false;
  return true;
}

export function calculateRevenue(orders: RevenueOrder[], filter: AnalyticsFilter): RevenueReport {
  const normalized = normalizeFilter(filter);
  const scoped = orders.filter(order => isInScope(order, normalized));
  const paid = scoped.filter(order =>
    order.status !== 'CANCELADO' &&
    !CANCELLED_STATUSES.has(order.paymentStatus) &&
    PAID_STATUSES.has(order.paymentStatus)
  );
  const pending = scoped.filter(order =>
    order.status !== 'CANCELADO' &&
    !CANCELLED_STATUSES.has(order.paymentStatus) &&
    PENDING_STATUSES.has(order.paymentStatus)
  );
  const refunded = scoped.filter(order => order.status !== 'CANCELADO' && REFUNDED_STATUSES.has(order.paymentStatus));
  const refundPending = scoped.filter(order => order.status !== 'CANCELADO' && REFUND_PENDING_STATUSES.has(order.paymentStatus));
  const cancelled = scoped.filter(order => order.status === 'CANCELADO' || CANCELLED_STATUSES.has(order.paymentStatus));
  const byMethod = new Map<string, number>();
  const bySource = new Map<string, number>();
  for (const order of paid) {
    byMethod.set(order.paymentMethod, (byMethod.get(order.paymentMethod) ?? 0) + order.totalCents);
    bySource.set(order.source, (bySource.get(order.source) ?? 0) + order.totalCents);
  }

  return {
    tenantId: normalized.tenantId,
    period: { from: normalized.from, to: normalized.to },
    source: normalized.source ?? null,
    totalOrders: scoped.length,
    paidCents: paid.reduce((sum, order) => sum + order.totalCents, 0),
    pendingCents: pending.reduce((sum, order) => sum + order.totalCents, 0),
    refundedCents: refunded.reduce((sum, order) => sum + order.totalCents, 0),
    refundPendingCents: refundPending.reduce((sum, order) => sum + order.totalCents, 0),
    cancelledCents: cancelled.reduce((sum, order) => sum + order.totalCents, 0),
    byMethod: [...byMethod.entries()]
      .map(([paymentMethod, paidCents]) => ({ paymentMethod, paidCents }))
      .sort((a, b) => a.paymentMethod.localeCompare(b.paymentMethod)),
    bySource: [...bySource.entries()]
      .map(([source, paidCents]) => ({ source, paidCents }))
      .sort((a, b) => a.source.localeCompare(b.source)),
    orderCount: paid.length,
    pendingCount: pending.length,
    refundedCount: refunded.length,
    refundPendingCount: refundPending.length,
    cancelledCount: cancelled.length
  };
}

export function calculateCheckoutFunnel(
  sessions: CartSession[],
  filter: AnalyticsFilter,
  nowIso: string,
  abandonAfterMs: number
): CheckoutFunnelReport {
  if (!Number.isFinite(abandonAfterMs) || abandonAfterMs < 0) {
    throw new RangeError('abandonAfterMs must be a non-negative number');
  }
  const now = Date.parse(nowIso);
  if (!Number.isFinite(now)) throw new RangeError('nowIso must be a valid timestamp');

  const normalized = normalizeFilter(filter);
  const scoped = sessions.filter(session => isInScope(session, normalized));
  let open = 0;
  let abandoned = 0;
  let converted = 0;
  let cancelled = 0;
  let expired = 0;
  let abandonedCents = 0;

  for (const session of scoped) {
    if (session.status === 'completed') {
      converted += 1;
    } else if (session.status === 'canceled') {
      cancelled += 1;
    } else if (session.status === 'expired') {
      expired += 1;
    } else {
      const updatedAt = Date.parse(session.updatedAt);
      if (!Number.isFinite(updatedAt)) throw new RangeError('updatedAt must be a valid timestamp');
      if (now - updatedAt >= abandonAfterMs) {
        abandoned += 1;
        abandonedCents += session.totalCents;
      } else {
        open += 1;
      }
    }
  }

  const denominator = open + abandoned + converted;
  return {
    tenantId: normalized.tenantId,
    period: { from: normalized.from, to: normalized.to },
    source: normalized.source ?? null,
    open,
    abandoned,
    converted,
    cancelled,
    expired,
    abandonedCents,
    conversionRate: denominator === 0 ? null : converted / denominator,
    abandonmentRate: denominator === 0 ? null : abandoned / denominator,
    denominator,
    windowMs: abandonAfterMs
  };
}

export function executiveRevenue(
  orders: RevenueOrder[],
  tenantId: string,
  period?: AnalyticsPeriod,
  source?: string
): RevenueReport {
  return calculateRevenue(orders, { tenantId, period, source });
}

export function cartFunnel(
  sessions: CartSession[],
  tenantId: string,
  nowIso: string,
  abandonAfterMs: number,
  period?: AnalyticsPeriod,
  source?: string
): CheckoutFunnelReport {
  return calculateCheckoutFunnel(sessions, { tenantId, period, source }, nowIso, abandonAfterMs);
}
