/**
 * Exhaustive model of Boopay checkout confirmation promises.
 *
 * Maps 1:1 onto CheckoutService steps in src/checkout/checkout-service.ts:
 *   mutateCart(requestId) → openOrUpdateSession → setDelivery → setPayment → confirmAndComplete
 *
 * Bounds: one conversation, one session, at most 2 distinct requestIds, one bundle add,
 * and up to MAX_STEPS interleaved actions. This is a model checker over a finite state
 * machine — not a proof for unbounded concurrency or Paystack webhooks.
 */

export type Status =
  | 'empty'
  | 'carted'
  | 'draft'
  | 'requires_information'
  | 'ready_for_confirmation'
  | 'completed';

export interface ModelState {
  itemCount: number;
  requestIds: Record<string, number>; // requestId → itemCount snapshot
  sessionOpen: boolean;
  hasDelivery: boolean;
  hasPayment: boolean;
  status: Status;
  quoteHash: string;
  orderId: string | null;
  orderCount: number;
}

export type Action =
  | { type: 'AddBundle'; requestId: string }
  | { type: 'OpenSession' }
  | { type: 'SetDelivery' }
  | { type: 'SetPayment' }
  | { type: 'Confirm'; explicit: boolean; quoteHash: string | null };

export const INITIAL: ModelState = {
  itemCount: 0,
  requestIds: {},
  sessionOpen: false,
  hasDelivery: false,
  hasPayment: false,
  status: 'empty',
  quoteHash: 'q0',
  orderId: null,
  orderCount: 0,
};

function refreshStatus(s: ModelState): ModelState {
  if (s.status === 'completed') return s;
  if (!s.sessionOpen) return { ...s, status: s.itemCount > 0 ? 'carted' : 'empty' };
  if (s.itemCount === 0) return { ...s, status: 'draft' };
  if (s.hasDelivery && s.hasPayment) return { ...s, status: 'ready_for_confirmation' };
  return { ...s, status: 'requires_information' };
}

/** One indivisible step — mirrors one CheckoutService method body. */
export function step(state: ModelState, action: Action, broken?: { skipExplicitCheck?: boolean; skipQuoteCheck?: boolean; skipCartIdempotency?: boolean }): ModelState {
  const brokenFlags = broken || {};
  switch (action.type) {
    case 'AddBundle': {
      if (!brokenFlags.skipCartIdempotency && action.requestId in state.requestIds) {
        return { ...state, itemCount: state.requestIds[action.requestId] };
      }
      // Honest model: first add yields 4 kit lines. Broken idempotency adds another 4 on replay.
      const nextCount = state.itemCount + 4;
      const next: ModelState = {
        ...state,
        itemCount: nextCount,
        requestIds: { ...state.requestIds, [action.requestId]: nextCount },
        quoteHash: `q${nextCount}-${state.hasDelivery ? 'd' : 'x'}-${state.hasPayment ? 'p' : 'x'}`,
      };
      return refreshStatus(next);
    }
    case 'OpenSession': {
      const next = { ...state, sessionOpen: true };
      return refreshStatus(next);
    }
    case 'SetDelivery': {
      if (!state.sessionOpen) return state;
      const next = {
        ...state,
        hasDelivery: true,
        quoteHash: `q${state.itemCount}-d-${state.hasPayment ? 'p' : 'x'}`,
      };
      return refreshStatus(next);
    }
    case 'SetPayment': {
      if (!state.sessionOpen) return state;
      const next = {
        ...state,
        hasPayment: true,
        quoteHash: `q${state.itemCount}-${state.hasDelivery ? 'd' : 'x'}-p`,
      };
      return refreshStatus(next);
    }
    case 'Confirm': {
      if (!brokenFlags.skipExplicitCheck && !action.explicit) return state;
      if (state.status === 'completed' && state.orderId) return state; // idempotent complete
      if (state.itemCount === 0) return state;
      if (!state.hasDelivery || !state.hasPayment) return state;
      if (!brokenFlags.skipQuoteCheck && action.quoteHash && action.quoteHash !== state.quoteHash) return state;
      const orderId = state.orderId || 'BOO-1';
      return {
        ...state,
        status: 'completed',
        orderId,
        orderCount: state.orderCount + (state.status === 'completed' ? 0 : 1),
        itemCount: 0,
      };
    }
    default:
      return state;
  }
}

export interface InvariantViolation {
  name: string;
  harm: string;
  path: Action[];
  state: ModelState;
}

export function checkInvariants(state: ModelState, path: Action[]): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  if (state.orderCount > 1) {
    out.push({
      name: 'AtMostOneOrderPerSession',
      harm: 'Buyer is charged or fulfilled twice for one checkout session.',
      path,
      state,
    });
  }
  if (state.status === 'completed' && state.orderCount !== 1) {
    out.push({
      name: 'CompletedImpliesOneOrder',
      harm: 'Completed session without exactly one order breaks post-sale tracking.',
      path,
      state,
    });
  }
  // Reconstruct whether the last Confirm skipped guards by replaying — covered by exploring bad Confirms.
  return out;
}

/** Did a Confirm(false) or Confirm(staleHash) ever create an order from a prior state? */
export function pathCreatesIllegalOrder(path: Action[], broken?: Parameters<typeof step>[2]): InvariantViolation | null {
  let state = INITIAL;
  for (let i = 0; i < path.length; i++) {
    const action = path[i];
    const before = state;
    state = step(state, action, broken);
    if (action.type === 'Confirm') {
      if (!action.explicit && state.orderCount > before.orderCount) {
        return {
          name: 'ExplicitHumanConfirmationRequired',
          harm: 'Order is captured without the mandatory explicit human confirmation.',
          path: path.slice(0, i + 1),
          state,
        };
      }
      if (action.quoteHash && action.quoteHash !== before.quoteHash && state.orderCount > before.orderCount) {
        return {
          name: 'QuoteHashMustMatch',
          harm: 'Order is captured against a stale or tampered quoteHash (price integrity break).',
          path: path.slice(0, i + 1),
          state,
        };
      }
    }
    if (action.type === 'AddBundle') {
      const dup = path.slice(0, i).some((a) => a.type === 'AddBundle' && a.requestId === action.requestId);
      if (dup && state.itemCount > 4) {
        return {
          name: 'CartRequestIdIdempotent',
          harm: 'Replaying the same cart requestId duplicates bag lines and overcharges.',
          path: path.slice(0, i + 1),
          state,
        };
      }
    }
  }
  const inv = checkInvariants(state, path);
  return inv[0] || null;
}

const REQUEST_IDS = ['mut-001', 'mut-002'] as const;

export function enabledActions(state: ModelState): Action[] {
  const actions: Action[] = [];
  for (const id of REQUEST_IDS) actions.push({ type: 'AddBundle', requestId: id });
  actions.push({ type: 'OpenSession' });
  if (state.sessionOpen) {
    actions.push({ type: 'SetDelivery' });
    actions.push({ type: 'SetPayment' });
    actions.push({ type: 'Confirm', explicit: false, quoteHash: null });
    actions.push({ type: 'Confirm', explicit: true, quoteHash: null });
    actions.push({ type: 'Confirm', explicit: true, quoteHash: state.quoteHash });
    actions.push({ type: 'Confirm', explicit: true, quoteHash: 'stale-hash' });
    actions.push({ type: 'Confirm', explicit: true, quoteHash: state.quoteHash }); // second complete
  }
  return actions;
}

export function explore(maxSteps = 8, broken?: Parameters<typeof step>[2]): {
  states: number;
  paths: number;
  violation: InvariantViolation | null;
} {
  type Node = { state: ModelState; path: Action[] };
  const queue: Node[] = [{ state: INITIAL, path: [] }];
  const seen = new Set<string>();
  let paths = 0;
  let violation: InvariantViolation | null = null;

  while (queue.length) {
    const node = queue.shift()!;
    const key = JSON.stringify(node.state) + '|' + node.path.map((a) => a.type).join(',');
    // Dedup by state alone for breadth, but always inspect the edge that produced a child.
    const stateKey = JSON.stringify(node.state);
    if (seen.has(stateKey) && node.path.length > 0) {
      // Still allow first visit only for expansion; edge checks happen on enqueue below.
    }
    if (seen.has(stateKey)) continue;
    seen.add(stateKey);
    paths += 1;

    for (const inv of checkInvariants(node.state, node.path)) {
      violation = inv;
      break;
    }
    if (violation) break;
    if (node.path.length >= maxSteps) continue;

    for (const action of enabledActions(node.state)) {
      const before = node.state;
      const next = step(before, action, broken);
      const path = [...node.path, action];
      // Edge-local illegal transitions (do not depend on state-key dedup).
      if (action.type === 'Confirm') {
        if (!action.explicit && next.orderCount > before.orderCount) {
          violation = {
            name: 'ExplicitHumanConfirmationRequired',
            harm: 'Order is captured without the mandatory explicit human confirmation.',
            path,
            state: next,
          };
          break;
        }
        if (action.quoteHash && action.quoteHash !== before.quoteHash && next.orderCount > before.orderCount) {
          violation = {
            name: 'QuoteHashMustMatch',
            harm: 'Order is captured against a stale or tampered quoteHash (price integrity break).',
            path,
            state: next,
          };
          break;
        }
      }
      if (action.type === 'AddBundle' && action.requestId in before.requestIds) {
        const cached = before.requestIds[action.requestId];
        // Idempotency: replay must return the cached snapshot, not a new mutation.
        if (next.itemCount !== cached) {
          violation = {
            name: 'CartRequestIdIdempotent',
            harm: 'Replaying the same cart requestId duplicates bag lines and overcharges.',
            path,
            state: next,
          };
          break;
        }
      }
      queue.push({ state: next, path });
    }
    if (violation) break;
  }

  return { states: seen.size, paths, violation };
}

export function describePath(path: Action[]): string {
  return path
    .map((a) => {
      switch (a.type) {
        case 'AddBundle':
          return `mutateCart(add_bundle, requestId=${a.requestId})`;
        case 'OpenSession':
          return 'openOrUpdateSession()';
        case 'SetDelivery':
          return 'setDelivery()';
        case 'SetPayment':
          return 'setPayment()';
        case 'Confirm':
          return `confirmAndComplete(explicit=${a.explicit}, quoteHash=${a.quoteHash ?? 'omit'})`;
      }
    })
    .join(' → ');
}
