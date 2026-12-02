export const DEFAULT_ABANDONMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type JourneyEventKind =
  | 'view'
  | 'add_to_cart'
  | 'checkout_start'
  | 'exit_intent'
  | 'purchase';

export type JourneyEventOrigin =
  | 'storefront'
  | 'conversation'
  | 'checkout'
  | 'order'
  | 'system';

export interface JourneyEvent {
  scopeId: string;
  eventId: string;
  kind: JourneyEventKind;
  origin: JourneyEventOrigin;
  occurredAt: Date;
  receivedAt: Date;
  conversationId?: string;
  sessionId?: string;
  cartId?: string;
  checkoutId?: string;
  orderId?: string;
}

export interface CartJourney {
  scopeId: string;
  cartKey: string;
  status: 'active' | 'abandoned' | 'converted';
  conversationIds: string[];
  sessionIds: string[];
  cartIds: string[];
  checkoutIds: string[];
  orderIds: string[];
  origins: JourneyEventOrigin[];
  createdAt: Date;
  lastActivityAt: Date;
  abandonmentAt: Date;
  exitIntentAt: Date | null;
  purchasedAt: Date | null;
}

export interface JourneySnapshot {
  asOf: Date;
  eventCount: number;
  cartCount: number;
  carts: CartJourney[];
}

export class JourneyEventConflictError extends Error {
  constructor(eventId: string) {
    super(`event_id_conflict: ${eventId}`);
    this.name = 'JourneyEventConflictError';
  }
}

function assertNonEmpty(value: string | undefined, field: string): void {
  if (value !== undefined && value.trim().length === 0) {
    throw new Error(`invalid_${field}`);
  }
}

function normalizeEvent(event: JourneyEvent): JourneyEvent {
  assertNonEmpty(event.scopeId, 'scope_id');
  assertNonEmpty(event.eventId, 'event_id');
  for (const [field, value] of Object.entries({
    conversationId: event.conversationId,
    sessionId: event.sessionId,
    cartId: event.cartId,
    checkoutId: event.checkoutId,
    orderId: event.orderId
  })) {
    assertNonEmpty(value, field);
  }
  if (![event.conversationId, event.sessionId, event.cartId, event.checkoutId, event.orderId].some(Boolean)) {
    throw new Error('journey_identity_required');
  }
  if (!(event.occurredAt instanceof Date) || !Number.isFinite(event.occurredAt.getTime())) {
    throw new Error('invalid_occurred_at');
  }
  if (!(event.receivedAt instanceof Date) || !Number.isFinite(event.receivedAt.getTime())) {
    throw new Error('invalid_received_at');
  }
  return {
    ...event,
    occurredAt: new Date(event.occurredAt),
    receivedAt: new Date(event.receivedAt)
  };
}

function eventFingerprint(event: JourneyEvent): string {
  return JSON.stringify([
    event.scopeId,
    event.eventId,
    event.kind,
    event.origin,
    event.occurredAt.toISOString(),
    event.conversationId ?? null,
    event.sessionId ?? null,
    event.cartId ?? null,
    event.checkoutId ?? null,
    event.orderId ?? null
  ]);
}

function identityKeys(event: JourneyEvent): string[] {
  const keys: string[] = [];
  for (const [type, value] of [
    ['conversation', event.conversationId],
    ['session', event.sessionId],
    ['cart', event.cartId],
    ['checkout', event.checkoutId],
    ['order', event.orderId]
  ]) {
    if (value) keys.push(`${event.scopeId}\u0000${type}\u0000${value}`);
  }
  return keys;
}

function unique(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => value !== undefined))].sort();
}

function time(values: Date[]): Date {
  return new Date(Math.min(...values.map(value => value.getTime())));
}

export class JourneyTracker {
  private readonly events = new Map<string, { event: JourneyEvent; fingerprint: string }>();

  constructor(private readonly abandonmentWindowMs = DEFAULT_ABANDONMENT_WINDOW_MS) {
    if (!Number.isSafeInteger(abandonmentWindowMs) || abandonmentWindowMs <= 0) {
      throw new Error('invalid_abandonment_window');
    }
  }

  ingest(input: JourneyEvent): { duplicate: boolean } {
    const event = normalizeEvent(input);
    const key = `${event.scopeId}\u0000${event.eventId}`;
    const fingerprint = eventFingerprint(event);
    const existing = this.events.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new JourneyEventConflictError(event.eventId);
      return { duplicate: true };
    }
    this.events.set(key, { event, fingerprint });
    return { duplicate: false };
  }

  snapshot(asOf = new Date()): JourneySnapshot {
    if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) {
      throw new Error('invalid_reference_time');
    }
    const referenceTime = new Date(asOf);
    const events = [...this.events.values()]
      .map(entry => entry.event)
      .filter(event => event.receivedAt <= referenceTime && event.occurredAt <= referenceTime);
    const parents = events.map((_, index) => index);
    const find = (index: number): number => {
      if (parents[index] !== index) parents[index] = find(parents[index]);
      return parents[index];
    };
    const join = (left: number, right: number): void => {
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot !== rightRoot) parents[rightRoot] = leftRoot;
    };
    const knownIdentities = new Map<string, number>();
    events.forEach((event, index) => {
      for (const key of identityKeys(event)) {
        const previous = knownIdentities.get(key);
        if (previous === undefined) knownIdentities.set(key, index);
        else join(index, previous);
      }
    });

    const groups = new Map<number, JourneyEvent[]>();
    events.forEach((event, index) => {
      const root = find(index);
      const group = groups.get(root) ?? [];
      group.push(event);
      groups.set(root, group);
    });

    const carts: CartJourney[] = [];
    for (const group of groups.values()) {
      const cartEvents = group.filter(event => event.kind === 'add_to_cart');
      if (cartEvents.length === 0) continue;

      const activityEvents = group.filter(event =>
        event.kind === 'add_to_cart' || event.kind === 'checkout_start'
      );
      const lastActivityAt = new Date(Math.max(...activityEvents.map(event => event.occurredAt.getTime())));
      const abandonmentAt = new Date(lastActivityAt.getTime() + this.abandonmentWindowMs);
      const purchases = group.filter(event => event.kind === 'purchase');
      const exits = group.filter(event => event.kind === 'exit_intent');
      const scopeId = group[0].scopeId;
      const conversationIds = unique(group.map(event => event.conversationId));
      const sessionIds = unique(group.map(event => event.sessionId));
      const cartIds = unique(group.map(event => event.cartId));
      const checkoutIds = unique(group.map(event => event.checkoutId));
      const orderIds = unique(group.map(event => event.orderId));
      const cartKey = cartIds[0]
        ? `${scopeId}:cart:${cartIds[0]}`
        : conversationIds[0]
          ? `${scopeId}:conversation:${conversationIds[0]}`
          : sessionIds[0]
            ? `${scopeId}:session:${sessionIds[0]}`
            : `${scopeId}:checkout:${checkoutIds[0]}`;

      carts.push({
        scopeId,
        cartKey,
        status: purchases.length > 0
          ? 'converted'
          : referenceTime >= abandonmentAt
            ? 'abandoned'
            : 'active',
        conversationIds,
        sessionIds,
        cartIds,
        checkoutIds,
        orderIds,
        origins: [...new Set(group.map(event => event.origin))].sort(),
        createdAt: time(cartEvents.map(event => event.occurredAt)),
        lastActivityAt,
        abandonmentAt,
        exitIntentAt: exits.length > 0
          ? new Date(Math.max(...exits.map(event => event.occurredAt.getTime())))
          : null,
        purchasedAt: purchases.length > 0
          ? time(purchases.map(event => event.occurredAt))
          : null
      });
    }

    carts.sort((left, right) => left.cartKey.localeCompare(right.cartKey));
    return { asOf: referenceTime, eventCount: events.length, cartCount: carts.length, carts };
  }
}
