# Welcome intents

The welcome screen shows the Boopay brand, four goal cards that start a conversation, and store connector controls so a buyer can begin without typing.

## Sub-features

- `welcome-brand` shows the Boopay vector logo in the brand plate.
- `welcome-intents` renders exactly four intent cards under “Comece por um objetivo”.
- `welcome-connectors` exposes Boopay Demo / WooCommerce (and peer) connector buttons.

## How to get to it (user POV)

- Open the web app root URL after launch (`http://127.0.0.1:3000` by default).
- Choose the Boopay brand control labeled “Boopay, início” to return to welcome from a thread.

## Driving it with control-boopay

Preconditions:

- `control_boopay.py doctor` reports `ok: true` for this `BOOPAY_VERIFY_RUN_ID`.
- Browser has not already entered a checkout dialog.

- **Open welcome.** Go to the web root. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser goto`. The page title loads and the document is ready.
- **See brand.** Assert the logo. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser wait --css ".brand-plate img"`. Count is at least `1`.
- **See intents.** Assert four cards. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser count --css ".intent-card"`. Count equals `4`.
- **Proof.** Capture UI. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py browser screenshot --path .test-artifacts/verify-boopay/$BOOPAY_VERIFY_RUN_ID/evidence/welcome-intents/welcome.png` and `… browser aria --path …/welcome-intents/welcome.aria.txt`. Artifacts show the Boopay plate and the four intent headings.

## Gotchas

- A 200 from `/` alone is not ready — doctor must also pass `/api/session`.
- Intent cards send chat messages; waiting for `.kit-card` belongs to add-kit-to-bag, not this feature.
- Collapsing the sidebar with Ctrl+B can hide navigation chrome; expand it again before screenshots meant to show the brand plate.
