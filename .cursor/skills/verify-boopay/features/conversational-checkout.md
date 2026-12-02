# Conversational checkout

Invisible checkout lets the buyer set delivery and payment inside the dialog, blocks confirm without the explicit human checkbox, then completes a sandbox order without leaving the conversation.

## Sub-features

- `checkout-open` opens the stepper from the bag CTA.
- `checkout-delivery` advances past delivery.
- `checkout-payment` selects a wallet/method and advances.
- `checkout-guardrail` refuses confirm when the explicit checkbox is unchecked.
- `checkout-complete` confirms with the checkbox and reaches order tracking.

## How to get to it (user POV)

- With items in the sacola, choose the primary bag CTA (“Ir para o checkout” / panel CTA).
- On mobile, open the bag modal then choose the primary action to start checkout.

## Driving it with control-boopay

Preconditions:

- Doctor is green.
- Bag already has kit lines (complete [add-kit-to-bag](./add-kit-to-bag.md) first). Desktop `.kit-lines .kit-line` count ≥ 1.
- No leftover open `.dialog` from a prior attempt.

- **Open checkout.** Choose the panel CTA. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser click --css ".panel-cta"` then `… browser wait --css ".checkout-steps" --timeout 10000`. The dialog shows the checkout stepper.
- **Advance delivery.** Choose the primary checkout action. Run `… browser click --css ".checkout-actions .button-primary"`. The stepper moves toward payment.
- **Choose payment.** Optionally pick a wallet. Run `… browser click --css ".wallet-card" --has-text "Pay"` if present, then `… browser click --css ".checkout-actions .button-primary"` until the review step (upsell may appear — advance through `.upsell-add-btn` / primary as shown).
- **Guardrail.** Attempt confirm without the checkbox. Run `… browser click --css ".checkout-actions .button-primary"`. An `.input-error` appears and checkout does not complete.
- **Confirm.** Check the explicit confirmation box and confirm. Run `… browser check --css ".dialog input[type='checkbox']"` then `… browser click --css ".checkout-actions .button-primary"`. Wait `… browser wait --css ".tracking-events" --timeout 10000`.
- **Proof.** Capture review-or-tracking. Run `… browser screenshot --path .test-artifacts/verify-boopay/$BOOPAY_VERIFY_RUN_ID/evidence/conversational-checkout/complete.png` and `… browser aria --path …/conversational-checkout/complete.aria.txt`. Artifacts show tracking (or the error state for the guardrail-only shot).

## Gotchas

- Completing without asserting the guardrail skips a product promise (mandatory human confirmation).
- Coupon `BOOPAY10` is optional demo sugar; failure to apply it is not a checkout blocker unless the recipe under test is coupons.
- Stripe is the default payment. Do not require `STRIPE_SECRET_KEY` for the sandbox UI path; without it, initialize returns 503 and the order stays pending. Do not look for Mercado Pago.
- Quote hash mismatches after bag edits reopen information requirements — do not mutate the bag mid-dialog unless testing that path.
