---
name: verify-boopay
description: Drive the Boopay conversational checkout web UI (Next.js :3000 + Fastify API :3333) the way a buyer does — launch a disposable instance, doctor it, exercise mapped features with Playwright, capture evidence, and clean up. Use when proving Boopay UI/API behavior, after checkout/catalog/chat changes, or when a change needs a user-path proof.
---

# Verify Boopay

Project-local control skill for the Boopay MVP: conversational checkout web UI backed by the Fastify/Prisma API. Read `features/` before driving. Drive only instances this skill launched.

## Launch

From the repo root (`Boopay/`), start a disposable pair (API + web) owned by this run:

```bash
set BOOPAY_VERIFY_RUN_ID=verify-%RANDOM%
python .cursor/skills/verify-boopay/helpers/control_boopay.py launch
```

On PowerShell:

```powershell
$env:BOOPAY_VERIFY_RUN_ID = "verify-" + [guid]::NewGuid().ToString("n").Substring(0,8)
python .cursor/skills/verify-boopay/helpers/control_boopay.py launch
```

What launch does:

1. Creates `.test-artifacts/verify-boopay/<runId>/` with a fresh SQLite DB (`verify.db`) and `evidence/`.
2. Runs `npx prisma migrate deploy` against that DB (`DATABASE_URL=file:.../verify.db`).
3. Starts `npx tsx src/server.ts` on `BOOPAY_VERIFY_API_PORT` (default `3333`) and `npm --prefix web run dev -- -p <webPort>` (default `3000`) with `BOOPAY_API_URL` pointing at the API.
4. Waits until `GET /health` is ok **and** `GET /api/session` returns a usable `conversationId` (ready = usable, not merely listening).
5. Writes `instance.json` with pids, URLs, DB path, and evidence dir. Web URL uses `http://localhost:<port>` on purpose — driving `http://127.0.0.1:<port>` against the Next 16 dev server breaks chat (HMR origin block, no `/api/chat/stream`).

Preconditions (once per machine):

- `npm install` and `npm --prefix web install`
- `npx prisma generate`
- Python 3 with `playwright` (`python -m pip install playwright` then `python -m playwright install chromium`)
- No foreign process already bound to the chosen ports (launch refuses to steal them)

Optional env:

- `BOOPAY_VERIFY_API_PORT` / `BOOPAY_VERIFY_WEB_PORT` — side-by-side isolation when defaults are busy
- `BOOPAY_ADMIN_TOKEN` (≥32 chars) / `BOOPAY_CREDENTIAL_KEY` (64 hex) — launch sets disposable defaults if unset
- `GROQ_API_KEY` — optional; chat falls back to the deterministic narrative guardrail without it

Teardown of processes this run started:

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py stop
```

Isolation: default ports are shared. Prefer a unique `BOOPAY_VERIFY_RUN_ID` and, if needed, alternate ports. **Never drive a Boopay instance you did not launch.** If doctor reports a foreign listener, stop and relaunch rather than clicking through the user's session.

## Doctor

Read-only health of *this* run's instance:

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py doctor
```

Require `ok: true` with:

- `apiPid` / `webPid` still alive and matching `instance.json`
- `GET {apiUrl}/health` → `{"status":"ok","api":"Boopay API"}`
- `GET {apiUrl}/api/session` returns `conversationId`
- `{webUrl}` responds without 5xx

Run doctor first whenever anything looks off.

## Drive

Harness: Playwright Chromium via `control_boopay.py browser …`. Prefer the repo's stable CSS/ARIA handles (already used by `scripts/e2e-playwright.py`):

| Handle | Role |
| --- | --- |
| `.brand-plate img` | Boopay logo on welcome |
| `.intent-card` | Welcome goal cards (4) |
| `.kit-card` / `.kit-card .button-primary` | Curated kit + add-to-bag |
| `.kit-lines .kit-line` | Bag line items |
| `.panel-cta` | Open invisible checkout |
| `.checkout-steps` | Checkout stepper |
| `.checkout-actions .button-primary` | Advance / confirm |
| `.wallet-card` | Payment wallet choice |
| `.dialog input[type='checkbox']` | Explicit human confirmation |
| `.tracking-events` / `.order-tracking-widget` | Post-sale tracking |
| `[aria-label="Comece por um objetivo"]` | Intent grid |
| `[aria-label="Sua sacola e prontidão GEO"]` | Bag panel |

Preferred one-shot proof (single Playwright process, matches the feature map):

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py drive-feature add-kit-to-bag
python .cursor/skills/verify-boopay/helpers/control_boopay.py drive-feature welcome-intents
```

Stepwise drive (shared Chromium daemon so each CLI call keeps page state):

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser-start
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser goto
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser wait --css ".intent-card" --timeout 15000
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser click --css ".intent-card" --nth 1
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser wait --css ".kit-card" --timeout 20000
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser click --css ".kit-card .button-primary" --nth 0
python .cursor/skills/verify-boopay/helpers/control_boopay.py api --path /api/catalog/kits
```

API-side proofs (same disposable DB) use `control_boopay.py api …` against the launched `apiUrl`. Feature recipes live under `features/`.

## Evidence

Proof artifacts stay under:

`.test-artifacts/verify-boopay/<runId>/evidence/`

Standards:

- Exercise the real buyer path (welcome → intent → kit → bag → checkout → confirm), not internal setters or test-only endpoints, for UI proofs.
- Capture the **action and the resulting state** (screenshot + ARIA snapshot before/after mutations).
- Verify side effects: bag line count, `GET /api/cart?conversationId=…`, checkout session status, order id / tracking widget.
- Mocks only at production boundaries already isolated (Stripe/Groq): without `GROQ_API_KEY` the chat guardrail is expected; without `STRIPE_SECRET_KEY`, Stripe initialize returns 503 `stripe_not_configured` and the order stays `PENDING_STRIPE`. Do not treat that as a UI checkout failure, and do not require a live charge. Named sandbox methods (`pix_sandbox`, `card_sandbox`, wallets) are optional, not the default.
- Name files with the feature id, e.g. `add-kit-to-bag/01-welcome.png`, `add-kit-to-bag/02-kit-in-bag.aria.txt`.

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser screenshot --path .test-artifacts/verify-boopay/%BOOPAY_VERIFY_RUN_ID%/evidence/add-kit-to-bag/kit.png
python .cursor/skills/verify-boopay/helpers/control_boopay.py browser aria --path .test-artifacts/verify-boopay/%BOOPAY_VERIFY_RUN_ID%/evidence/add-kit-to-bag/kit.aria.txt
```

## Cleanup

```bash
python .cursor/skills/verify-boopay/helpers/control_boopay.py stop
```

Stops **only** the api/web pids recorded in this run's `instance.json` (never kill-by-process-name). Leaves `evidence/` intact. After stop, confirm the evidence files still exist at the paths printed by stop/doctor.

Optional scratch wipe (never delete evidence you still need as proof):

```bash
# keeps evidence/; removes only the disposable sqlite if desired
# Do not delete .test-artifacts/verify-boopay/<runId>/evidence/
```

## Helpers

| Command | Purpose |
| --- | --- |
| `python .cursor/skills/verify-boopay/helpers/control_boopay.py launch` | Start disposable API+web |
| `… doctor` | Read-only instance check |
| `… drive-feature <id>` | One-process recipe proof (`add-kit-to-bag`, `welcome-intents`) |
| `… browser-start` | Detached Chromium for stepwise `browser` commands |
| `… browser <action> …` | Playwright drive against the shared daemon |
| `… api --path /health` | HTTP against launched API |
| `… stop` | Tear down this run's API/web/browser daemon (keeps evidence) |

Repo sibling for long recordings: `npm run test:e2e` → `scripts/e2e-playwright.py` (expects servers already buildable; verification skill owns disposable launch).

## Feature map

See [`features/README.md`](features/README.md). Keep the map honest with `/maintain-verification-skill` as the product changes.
