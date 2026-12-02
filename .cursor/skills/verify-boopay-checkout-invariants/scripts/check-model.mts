#!/usr/bin/env npx tsx
/**
 * Exhaustive model check of checkout confirmation invariants.
 * Usage:
 *   npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts
 *   npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break explicit
 *   npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break quote
 *   npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break cart-idempotency
 */
import {
  describePath,
  explore,
} from '../model/checkout-confirmation.mts';

const args = process.argv.slice(2);
const breakIdx = args.indexOf('--break');
const breakKind = breakIdx >= 0 ? args[breakIdx + 1] : null;

const broken =
  breakKind === 'explicit'
    ? { skipExplicitCheck: true }
    : breakKind === 'quote'
      ? { skipQuoteCheck: true }
      : breakKind === 'cart-idempotency'
        ? { skipCartIdempotency: true }
        : undefined;

const result = explore(8, broken);

if (result.violation) {
  console.log(
    JSON.stringify(
      {
        ok: false,
        mode: breakKind ? `broken:${breakKind}` : 'current-model',
        invariant: result.violation.name,
        harm: result.violation.harm,
        counterexample: describePath(result.violation.path),
        statesExplored: result.states,
      },
      null,
      2
    )
  );
  process.exit(breakKind ? 0 : 1); // expected fail under --break counts as success for the skill proof
}

console.log(
  JSON.stringify(
    {
      ok: true,
      mode: breakKind ? `broken:${breakKind}` : 'current-model',
      statesExplored: result.states,
      note: breakKind
        ? 'WARNING: broken mode did not find a violation — the break wiring is wrong'
        : 'No invariant violation within bound (maxSteps=8, 2 requestIds, 1 session)',
    },
    null,
    2
  )
);
process.exit(breakKind ? 1 : 0);
