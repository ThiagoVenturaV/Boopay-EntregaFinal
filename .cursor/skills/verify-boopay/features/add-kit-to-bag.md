# Add kit to bag

Choosing a welcome intent asks the agent for a curated kit; the buyer adds that combo to the sacola and sees the authoritative line items before checkout.

## Sub-features

- `kit-from-intent` turns an intent card into a visible `.kit-card` in the thread.
- `kit-add` adds the combo via the kit primary button.
- `kit-bag-lines` shows the resulting lines in the bag panel (desktop `.kit-lines .kit-line`).

## How to get to it (user POV)

- On welcome, choose **Kit Nômade Digital & Viagem** (second intent card) or another intent that yields a kit.
- Type a kit request in the composer (for example “Preciso de um kit para viagem e rotina híbrida”) and send.
- From an existing kit card in the thread, choose the primary add button.

## Driving it with control-boopay

Preconditions:

- Doctor is green for this run.
- Demo catalog kits are listed by `python .cursor/skills/verify-boopay/helpers/control_boopay.py api --path /api/catalog/kits` with status `200` and at least one item.

One-shot (preferred proof):

- **Run recipe.** Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py drive-feature add-kit-to-bag`. Exit code `0`; JSON reports `bagLines` ≥ `1` (demo viagem kit expects `4`); evidence files `bag.png` and `bag.aria.txt` land under this run’s `evidence/add-kit-to-bag/`.

Stepwise (after `browser-start`):

- **Pick intent.** Choose the second intent card. Run `… browser goto` then `… browser click --css ".intent-card" --nth 1`. A user bubble for the viagem kit request appears in the thread.
- **Wait for kit.** Wait for the curated kit card. Run `… browser wait --css ".kit-card" --timeout 20000`. At least one `.kit-card` is visible.
- **Add combo.** Choose the kit primary button. Run `… browser click --css ".kit-card .button-primary" --nth 0`. The bag updates.
- **Confirm bag lines.** Assert lines in the sacola panel. Run `… browser wait --css ".kit-lines .kit-line" --timeout 10000` then `… browser count --css ".kit-lines .kit-line"`. Count is `≥ 1`.
- **Proof.** Capture after state. Run `… browser screenshot --path .test-artifacts/verify-boopay/$BOOPAY_VERIFY_RUN_ID/evidence/add-kit-to-bag/bag.png` and `… browser aria --path …/add-kit-to-bag/bag.aria.txt`.

## Gotchas

- Without `GROQ_API_KEY` the narrative is deterministic; kit cards still appear — do not fail the run solely because copy mentions the guardrail.
- Mobile uses `.mobile-kit-btn` / bag modal instead of the desktop `.kit-lines` panel; this recipe is desktop 1440×900.
- Clicking an intent twice can stack messages; start from a fresh launch or a cleared thread when counting lines.
- A kit card without a successful add is not proof of bag mutation — always assert `.kit-lines .kit-line` (or mobile badge) after the click.
