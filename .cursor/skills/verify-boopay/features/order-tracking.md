# Order tracking

After a sandbox confirmation, the buyer sees a post-sale tracking widget and can advance simulated logistics stages without leaving the chat.

## Sub-features

- `tracking-visible` shows `.tracking-events` after a successful confirm.
- `tracking-advance` moves status via the order tracking secondary action.

## How to get to it (user POV)

- Complete conversational checkout with the explicit confirmation checkbox.
- From a prior order in the thread, use the pós-venda actions on the order card.

## Driving it with control-boopay

Preconditions:

- Doctor is green.
- A just-completed order is visible (`.tracking-events` present) from [conversational-checkout](./conversational-checkout.md).

- **See tracking.** Wait for events. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser wait --css ".tracking-events" --timeout 10000`. The widget is visible.
- **Advance stage.** Choose the tracking secondary control. Run `… browser click --css ".order-tracking-widget .button-secondary"` up to three times. Status label text changes (CONFIRMADO → EM_SEPARACAO → …).
- **Proof.** Capture tracking. Run `… browser screenshot --path .test-artifacts/verify-boopay/$BOOPAY_VERIFY_RUN_ID/evidence/order-tracking/tracking.png` and `… browser aria --path …/order-tracking/tracking.aria.txt`.

## Gotchas

- Advancing past the final stage is a no-op; do not treat a stable final label as a failure.
- Pickup vs delivery sequences differ (`PRONTO_RETIRADA` vs `ENVIADO`); assert presence of the widget, not a single hard-coded middle status, unless the recipe fixed the delivery type.
