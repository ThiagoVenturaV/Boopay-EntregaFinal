export interface ProfileFieldLineage {
  source: string | null;
  updatedAt: string | null;
  eventId: string | null;
}

export interface ProfileLineage {
  source: string | null;
  updatedAt: string | null;
}

export interface ProfileOrder {
  id: string;
  tenantId: string;
  paid: boolean;
  refunded: boolean;
  totalCents: number;
  refundedCents?: number;
  netAmountAvailable?: boolean;
  paymentStatus?: string;
  source?: string;

  createdAt: string;
  confirmedAt?: string;
  updatedAt?: string;
  categories?: ProfileObservedCategory[];
}

export interface ProfileCart {
  id: string;
  tenantId: string;
  status: 'open' | 'abandoned' | 'converted';
  totalCents: number;
  updatedAt: string;
}

export interface ProfileTimelineEntry {
  eventId: string;
  source: string;
  kind: string;
  occurredAt: string;
  updatedAt?: string;
}

export interface ProfileObservedCategory {
  value: string;
  source: string;
  updatedAt: string;
}

export interface ProfileSignal {
  kind: string;
  at: string;
  eventId?: string;
  source?: string;
  provider?: string;
  latencyMs?: number;
}

export interface ProfileInput {
  tenantId: string;
  conversationId: string;
  calculatedAt: string;
  erased: boolean;
  consentProfiling: boolean;
  consentAnalytics?: boolean;
  consentMarketing: boolean;
  consentVersion?: number;
  consentSource?: string;
  consentUpdatedAt?: string | null;
  email?: string | null;
  phone?: string | null;
  emailLineage?: ProfileFieldLineage;
  phoneLineage?: ProfileFieldLineage;
  orders: ProfileOrder[];
  carts: ProfileCart[];
  timeline?: ProfileTimelineEntry[];
  observedCategories?: ProfileObservedCategory[];
  dataGaps?: string[];
  aiActions: ProfileSignal[];
  aiSignals?: ProfileSignal[];
}

export interface ProfilePurchase {
  id: string;
  paymentStatus: string;
  source: string;
  totalCents: number;
  refundedCents: number | null;
  netCents: number | null;
  occurredAt: string;
  updatedAt: string;
}

export interface Profile360 {
  tenantId: string;
  conversationId: string;
  calculatedAt: string;
  status: 'available' | 'partial' | 'erased';
  identity: {
    email: string | null;
    phone: string | null;
    source: 'informed' | 'unavailable';
  };
  consent: {
    profiling: boolean;
    analytics: boolean;
    marketing: boolean;
    version: number | null;
  };
  timeline: ProfileTimelineEntry[];
  purchases: ProfilePurchase[];
  recencyDays: number | null;
  frequency: number | null;
  monetaryCents: number | null;
  segments: string[];
  interests: string[] | null;
  embeddings: null;
  carts: {
    open: number;
    abandoned: number;
    converted: number;
    items: ProfileCart[];
  };
  aiActions: ProfileSignal[];
  aiSignals: ProfileSignal[];
  lineage: {
    identity: { email: ProfileFieldLineage; phone: ProfileFieldLineage };
    consent: ProfileLineage & { version: number | null };
    timeline: ProfileLineage;
    purchases: ProfileLineage;
    carts: ProfileLineage;
    rfm: ProfileLineage;
    segments: ProfileLineage;
    interests: ProfileLineage;
    embeddings: ProfileLineage;
    aiActions: ProfileLineage;
    aiSignals: ProfileLineage;
  };
  gaps: string[];
}

const DAY = 24 * 60 * 60 * 1000;

function latestDate(values: Array<string | undefined | null>): string | null {
  const valid = values.filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)));
  if (valid.length === 0) return null;
  return valid.reduce((latest, value) => Date.parse(value) > Date.parse(latest) ? value : latest);
}

function fieldLineage(
  value: string | null | undefined,
  lineage?: ProfileFieldLineage
): ProfileFieldLineage {
  if (!value) return { source: null, updatedAt: null, eventId: null };
  return lineage ?? { source: 'informed', updatedAt: null, eventId: null };
}

function netAmount(order: ProfileOrder): { refundedCents: number; netCents: number } {
  const refundedCents = Math.min(
    Math.max(0, order.totalCents),
    Math.max(0, order.refundedCents ?? (order.refunded ? order.totalCents : 0))
  );
  return { refundedCents, netCents: Math.max(0, order.totalCents - refundedCents) };
}

function emptyLineage(): Profile360['lineage'] {
  const unavailable = (): ProfileLineage => ({ source: null, updatedAt: null });
  const unavailableField = (): ProfileFieldLineage => ({ ...unavailable(), eventId: null });
  return {
    identity: { email: unavailableField(), phone: unavailableField() },
    consent: { ...unavailable(), version: null },
    timeline: unavailable(),
    purchases: unavailable(),
    carts: unavailable(),
    rfm: unavailable(),
    segments: unavailable(),
    interests: unavailable(),
    embeddings: unavailable(),
    aiActions: unavailable(),
    aiSignals: unavailable()
  };
}

export function buildProfile360(input: ProfileInput): Profile360 {
  if (!Number.isFinite(Date.parse(input.calculatedAt))) throw new Error('profile_calculated_at_invalid');
  const calculatedAt = Date.parse(input.calculatedAt);
  const gaps: string[] = [];

  if (input.erased) {
    return {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      calculatedAt: input.calculatedAt,
      status: 'erased',
      identity: { email: null, phone: null, source: 'unavailable' },
      consent: { profiling: false, analytics: false, marketing: false, version: null },
      timeline: [],
      purchases: [],
      recencyDays: null,
      frequency: null,
      monetaryCents: null,
      segments: [],
      interests: null,
      embeddings: null,
      carts: { open: 0, abandoned: 0, converted: 0, items: [] },
      aiActions: [],
      aiSignals: [],
      lineage: emptyLineage(),
      gaps: ['erased']
    };
  }

  const canProfile = input.consentProfiling;
  const orders = canProfile
    ? input.orders.filter(order => order.tenantId === input.tenantId && order.paid)
    : [];
  const carts = canProfile
    ? input.carts.filter(cart => cart.tenantId === input.tenantId)
    : [];
  const timeline = canProfile ? input.timeline ?? [] : [];
  const aiActions = canProfile ? input.aiActions : [];
  const aiSignals = canProfile ? input.aiSignals ?? [] : [];
  const purchases = orders.map(order => {
    const amounts = netAmount(order);
    return {
      id: order.id,
      paymentStatus: order.paymentStatus ?? (order.refunded ? 'REFUNDED' : 'PAID'),
      source: order.source ?? 'chat_order',
      totalCents: order.totalCents,
      refundedCents: order.netAmountAvailable === false ? null : amounts.refundedCents,
      netCents: order.netAmountAvailable === false ? null : amounts.netCents,
      occurredAt: order.confirmedAt ?? order.createdAt,
      updatedAt: order.updatedAt ?? order.confirmedAt ?? order.createdAt
    };
  });
  const rfmOrders = orders.filter(order =>
    order.netAmountAvailable !== false && netAmount(order).netCents > 0
  );
  const recencyDates = rfmOrders
    .map(order => Date.parse(order.confirmedAt ?? order.createdAt))
    .filter(value => Number.isFinite(value) && value <= calculatedAt);
  const recencyDays = recencyDates.length
    ? Math.max(0, Math.floor((calculatedAt - Math.max(...recencyDates)) / DAY))
    : null;
  const frequency = rfmOrders.length ? rfmOrders.length : null;
  const monetaryCents = rfmOrders.length
    ? rfmOrders.reduce((sum, order) => sum + netAmount(order).netCents, 0)
    : null;


  const identityEmail = canProfile ? input.email || null : null;
  const identityPhone = canProfile ? input.phone || null : null;
  const identityKnown = Boolean(identityEmail || identityPhone);
  const identity = {
    email: identityEmail,
    phone: identityPhone,
    source: identityKnown ? 'informed' as const : 'unavailable' as const
  };

  if (!canProfile) gaps.push('profiling_not_consented');
  if (canProfile) gaps.push(...(input.dataGaps ?? []));
  if (!identityKnown) gaps.push('identity_unavailable');
  if (orders.length === 0) gaps.push('no_paid_orders');
  else if (rfmOrders.length === 0 && !orders.some(order => order.netAmountAvailable === false)) {
    gaps.push('no_net_paid_orders');
  }
  if (orders.some(order => order.netAmountAvailable === false)) gaps.push('refund_amount_unavailable');
  if (!input.consentMarketing) gaps.push('marketing_not_consented');
  gaps.push('embeddings_unavailable');
  if (aiActions.length === 0) gaps.push('ai_actions_unavailable');

  const categoryMap = new Map<string, ProfileObservedCategory>();
  if (canProfile && input.consentMarketing) {
    for (const category of input.observedCategories ?? []) {
      const value = category.value.trim();
      if (!value || !Number.isFinite(Date.parse(category.updatedAt)) || Date.parse(category.updatedAt) > calculatedAt) continue;
      const key = value.toLocaleLowerCase();
      const existing = categoryMap.get(key);
      if (!existing || Date.parse(category.updatedAt) > Date.parse(existing.updatedAt)) {
        categoryMap.set(key, { ...category, value });
      }
    }
  }
  const orderedCategories = [...categoryMap.values()].sort((a, b) =>
    Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.value.localeCompare(b.value)
  );
  const interests = canProfile && input.consentMarketing && orderedCategories.length
    ? orderedCategories.map(category => category.value) : (canProfile && identityKnown && frequency !== null) ? [] : null;
  if (canProfile && input.consentMarketing && (!interests || interests.length === 0)) gaps.push('interests_unavailable');

  const segments: string[] = [];
  if (canProfile && frequency !== null && monetaryCents !== null) {
    if (frequency >= 2 && monetaryCents >= 10_000) segments.push('repeat_buyer');
    else segments.push('single_or_low_value');
    if (recencyDays !== null && recencyDays <= 30) segments.push('recent');
  }

  const status = !canProfile || !identityKnown || frequency === null ? 'partial' : 'available';
  const orderUpdatedAt = latestDate(orders.map(order => order.updatedAt ?? order.confirmedAt ?? order.createdAt));
  const cartUpdatedAt = latestDate(carts.map(cart => cart.updatedAt));
  const timelineUpdatedAt = latestDate(timeline.map(event => event.updatedAt ?? event.occurredAt));
  const categoryUpdatedAt = latestDate(orderedCategories.map(category => category.updatedAt));
  const signalUpdatedAt = latestDate(aiSignals.map(signal => signal.at));
  const actionUpdatedAt = latestDate(aiActions.map(action => action.at));
  const consentUpdatedAt = input.consentUpdatedAt ?? null;

  const lineage: Profile360['lineage'] = {
    identity: {
      email: fieldLineage(identityEmail, input.emailLineage),
      phone: fieldLineage(identityPhone, input.phoneLineage)
    },
    consent: {
      source: input.consentSource ?? null,
      updatedAt: consentUpdatedAt,
      version: input.consentVersion ?? null
    },
    timeline: { source: timeline.length ? 'cdp_event_and_chat_order' : null, updatedAt: timelineUpdatedAt },
    purchases: { source: purchases.length ? 'chat_order' : null, updatedAt: orderUpdatedAt },
    carts: { source: carts.length ? 'checkout_session' : null, updatedAt: cartUpdatedAt },
    rfm: { source: frequency !== null ? 'paid_chat_order_net_of_refunds' : null, updatedAt: orderUpdatedAt },
    segments: { source: segments.length ? 'rfm_rules_v1' : null, updatedAt: segments.length ? input.calculatedAt : null },
    interests: {
      source: interests && interests.length ? 'observed_cart_and_purchase_categories' : null,
      updatedAt: interests && interests.length ? categoryUpdatedAt : null
    },
    embeddings: { source: null, updatedAt: null },
    aiActions: { source: actionUpdatedAt ? 'persisted_ai_action' : null, updatedAt: actionUpdatedAt },
    aiSignals: { source: aiSignals.length ? 'conversation_turn' : null, updatedAt: signalUpdatedAt }
  };

  return {
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    calculatedAt: input.calculatedAt,
    status,
    identity,
    consent: {
      profiling: canProfile,
      analytics: input.consentAnalytics ?? false,
      marketing: input.consentMarketing,
      version: input.consentVersion ?? null
    },
    timeline,
    purchases,
    recencyDays,
    frequency,
    monetaryCents,
    segments,
    interests,
    embeddings: null,
    carts: {
      open: carts.filter(cart => cart.status === 'open').length,
      abandoned: carts.filter(cart => cart.status === 'abandoned').length,
      converted: carts.filter(cart => cart.status === 'converted').length,
      items: carts
    },
    aiActions,
    aiSignals,
    lineage,
    gaps
  };
}
