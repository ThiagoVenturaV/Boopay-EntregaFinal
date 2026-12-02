# Boopay verification map

This directory is the maintained source for verifying the user-facing behavior of Boopay's conversational checkout web UI. Read the index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch with `python .cursor/skills/verify-boopay/helpers/control_boopay.py launch` under a unique `BOOPAY_VERIFY_RUN_ID`.
- Default URLs: web `http://localhost:3000` (not `127.0.0.1` — Next.js 16 HMR/origin breaks chat there), API `http://127.0.0.1:3333` (or the ports recorded in `instance.json`).
- Disposable SQLite DB at `.test-artifacts/verify-boopay/<runId>/verify.db` — never reuse the developer's `local.db` / `prisma/dev.db`.
- Run `control_boopay.py doctor` and require `ok: true` with matching pids, `/health`, and a usable `/api/session`.
- Never drive an instance that was not started by this verification run.
- Demo catalog + kits (`kit-viagem-smart`, etc.) must be available via `GET /api/catalog/kits`.
- `GROQ_API_KEY` is optional; intent cards still produce kit cards through the deterministic chat guardrail.

## Driving conventions

- Start every recipe from the welcome screen unless its preconditions say otherwise.
- Prefer the CSS/ARIA handles listed in the skill body (same ones as `scripts/e2e-playwright.py`).
- Treat every command as literal. Keep quoted names and flags unchanged.
- Run browser actions through `control_boopay.py browser`.
- Run API checks through `control_boopay.py api`.
- Restore bag/session state after a mutation when the recipe says so. Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot and a screenshot with the Boopay brand plate visible.
- API proof includes method, path, status, and relevant JSON fields.
- Mutation proof includes a second read of cart/session/order.
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with control-boopay` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Welcome intents](./welcome-intents.md) covers brand plate, four intent cards, and connector strip readiness.
- [Add kit to bag](./add-kit-to-bag.md) covers intent → kit card → add combo → bag lines.
- [Conversational checkout](./conversational-checkout.md) covers invisible checkout steps, wallets, explicit confirmation guardrail, and sandbox complete.
- [Order tracking](./order-tracking.md) covers post-sale tracking widget and stage advances.
- [Catalog kits API](./catalog-kits-api.md) covers the buyer-facing kit list used by the UI over the proxied API.
