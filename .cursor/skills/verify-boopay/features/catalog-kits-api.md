# Catalog kits API

The web UI loads authoritative demo kits through the Next.js `/api` rewrite to the Fastify catalog. A buyer never calls this directly, but empty kits make every kit journey fail.

## Sub-features

- `kits-list` returns at least one demo bundle with id, title, items, and prices.
- `kits-viagem` includes `kit-viagem-smart` used by the viagem intent.

## How to get to it (user POV)

- Indirect: open welcome and choose a kit intent (UI consumes this API).
- Direct verification: call the proxied API from the control helper.

## Driving it with control-boopay

Preconditions:

- Doctor is green for this run’s API URL.

- **List kits.** Fetch kits. Run `python .cursor/skills/verify-boopay/helpers/control_boopay.py api --path /api/catalog/kits`. Status `200`; JSON `items` length ≥ 1; an element has `"id":"kit-viagem-smart"`.
- **Proof.** Save the JSON body into `.test-artifacts/verify-boopay/$BOOPAY_VERIFY_RUN_ID/evidence/catalog-kits-api/kits.json` (redirect or copy the command stdout). The file lists `kit-viagem-smart` with four items when using the demo catalog.

## Gotchas

- Hitting only the Next.js origin without a healthy API rewrite yields 502/500 — doctor the API first.
- WooCommerce/Shopify/VTEX connectors may report sandbox/adapter status; demo kits still come from the demo adapter when `source` is unset.
