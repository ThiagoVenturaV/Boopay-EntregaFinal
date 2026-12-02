---
name: verify-boopay-checkout-invariants
description: Formally check Boopay checkout confirmation invariants (explicit human confirmation, quoteHash integrity, cart requestId idempotency, at-most-one order per session) with a finite model explorer and a real CheckoutService harness. Use when changing checkout-service, chat checkout routes, cart mutations, or quote hashing — or when a payment/charge double-fire is suspected.
---

# Verify Boopay checkout confirmation invariants

## Property (plain language)

**No checkout session may create an order without explicit human confirmation and a matching authoritative `quoteHash`; cart mutations with the same `requestId` must not double-apply; completing the same session twice must return the same single order.**

Harm if broken: the buyer is charged or fulfilled on a stale price, without consent, or twice.

## Why this tool

TypeScript has no project-local proof assistant wired here. Event-order promises on a small checkout state machine suit a **finite exhaustive model explorer** (BFS over actions) that agents can run with `npx tsx` — same toolchain as the repo tests. A second harness drives the **real** `CheckoutService` through Fastify `inject` so findings are not “model-only.”

Stripe webhook signature and idempotency live in `s3Routes`. A missing `STRIPE_SECRET_KEY` must not be treated as a captured charge. Sandbox checkout confirmation remains the property this skill proves.

## Does a change touch this?

Re-run when any of these change:

| Path | Functions / routes |
| --- | --- |
| `src/checkout/checkout-service.ts` | `mutateCart`, `confirmAndComplete`, `refreshCheckoutSession`, `setDelivery`, `setPayment` |
| `src/commerce/adapter.ts` | `computeQuoteHash` |
| `src/http/chat-routes.ts` | `POST /api/cart`, `POST /api/checkout/sessions/:id/complete` |

## Sync commit

Last confirmed that this verification describes the covered code:

- **commit:** `38c857949c5cccc4c353ba93cbb417113762842c` — confirmed 2026-11-05 after break/restore proof of `ExplicitHumanConfirmationRequired` on `check-real.mts`
- Move the sync commit forward **only** after you re-run both checks and confirm the model still matches the code’s indivisible steps.

## How to run

From the repo root (needs `npm install` + `npx prisma generate`):

```bash
# 1) Finite model (every interleaving up to maxSteps=8)
npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts

# 2) Real CheckoutService + inject (disposable SQLite)
npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-real.mts
```

Both must print `"ok": true` and exit `0`.

Deliberate broken *model* variants (prove the checker can fail):

```bash
npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break explicit
npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break quote
npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-model.mts --break cart-idempotency
```

Under `--break`, exit `0` means the checker **caught** the planted fault (JSON `ok: false` with a counterexample). Exit `1` means the break did not surface — fix the model, not the product.

## Reading a failure

- **Invariant name** — which promise broke.
- **Harm** — user impact in one sentence.
- **Counterexample** — sequence in CheckoutService words, e.g.  
  `mutateCart(add_bundle, requestId=mut-001) → openOrUpdateSession() → setDelivery() → setPayment() → confirmAndComplete(explicit=false, quoteHash=omit)`.

Model vs modeling error:

- If `check-real.mts` fails the same property, treat it as a **real bug** (or an intentional product change — update the verification only when asked).
- If only the model fails while `check-real.mts` passes, the model drifted — fix `model/checkout-confirmation.mts`, do not weaken the real harness.

## Bounds and honesty

Verified within:

- One conversation / one checkout session
- At most two cart `requestId`s and `add_bundle` of the demo kit shape (4 lines)
- Action depth ≤ 8
- Default payment is Stripe sandbox (`PENDING_STRIPE` without a live charge), not a captured PaymentIntent
- No concurrent threads (SQLite inject is sequential); races across parallel HTTP workers are out of scope

Not covered: a live Stripe charge, connector-specific order adapters beyond demo, Groq chat, UI checkbox wiring (see `verify-boopay`).

## Prove the skill catches a real-code break

1. In `src/checkout/checkout-service.ts` inside `confirmAndComplete`, temporarily remove or negate the `explicitConfirmation` guard.
2. Run `npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-real.mts` — must exit non-zero with `ExplicitHumanConfirmationRequired`.
3. Restore the file exactly (`git checkout -- src/checkout/checkout-service.ts`).
4. Re-run `check-real.mts` and `check-model.mts` — both ok.

Never leave the scratch break committed.

## Maintenance

After intentional checkout changes, use `/maintain-formal-verification-skill` and advance the sync commit only when both checks still describe the code.
