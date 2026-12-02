#!/usr/bin/env npx tsx
/**
 * Run checkout confirmation invariants against the real CheckoutService + Fastify inject.
 * Uses a disposable SQLite DB. Does not start the long-lived verify-boopay servers.
 *
 * Usage:
 *   npx tsx .cursor/skills/verify-boopay-checkout-invariants/scripts/check-real.mts
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../../../../src/app';

const dir = mkdtempSync(join(tmpdir(), 'boopay-formal-checkout-'));
const url = 'file:' + join(dir, 'test.db').replace(/\\/g, '/');
writeFileSync(join(dir, 'test.db'), '');
execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'pipe',
});

const db = new PrismaClient({ datasources: { db: { url } } });
const { app } = buildApp({ db, credentialKey: 'ab'.repeat(32), adminToken: 'a'.repeat(40) });

type Finding = { name: string; harm: string; detail: string };

async function main() {
  const findings: Finding[] = [];

  const sessRes = await app.inject({ method: 'GET', url: '/api/session' });
  assert.equal(sessRes.statusCode, 200);
  const convId = sessRes.json().conversationId as string;

  // Cart requestId idempotency
  const mut1 = await app.inject({
    method: 'POST',
    url: '/api/cart',
    payload: { conversationId: convId, requestId: 'formal-mut-1', action: 'add_bundle', bundleId: 'kit-viagem-smart' },
  });
  assert.equal(mut1.statusCode, 200);
  const count1 = mut1.json().itemCount as number;
  const mutDup = await app.inject({
    method: 'POST',
    url: '/api/cart',
    payload: { conversationId: convId, requestId: 'formal-mut-1', action: 'add_bundle', bundleId: 'kit-viagem-smart' },
  });
  const countDup = mutDup.json().itemCount as number;
  if (countDup !== count1) {
    findings.push({
      name: 'CartRequestIdIdempotent',
      harm: 'Replaying the same cart requestId duplicates bag lines and overcharges.',
      detail: `itemCount ${count1} → ${countDup} on replay of formal-mut-1`,
    });
  }

  const open = await app.inject({
    method: 'POST',
    url: '/api/checkout/sessions',
    payload: { conversationId: convId, protocol: 'chat', surface: 'formal-verify' },
  });
  assert.equal(open.statusCode, 200);
  const sessionId = open.json().id as string;

  await app.inject({
    method: 'PUT',
    url: `/api/checkout/sessions/${sessionId}/delivery`,
    payload: { deliveryType: 'express', cep: '01310-100' },
  });
  const pay = await app.inject({
    method: 'PUT',
    url: `/api/checkout/sessions/${sessionId}/payment`,
    payload: { paymentMethod: 'pix_sandbox' },
  });
  const quoteHash = pay.json().quoteHash as string;

  // Explicit confirmation required
  const reject = await app.inject({
    method: 'POST',
    url: `/api/checkout/sessions/${sessionId}/complete`,
    payload: { explicitConfirmation: false, quoteHash },
  });
  if (reject.statusCode === 200) {
    findings.push({
      name: 'ExplicitHumanConfirmationRequired',
      harm: 'Order is captured without the mandatory explicit human confirmation.',
      detail: `complete(explicitConfirmation:false) returned ${reject.statusCode}`,
    });
  } else if (reject.json().error !== 'explicit_human_confirmation_required') {
    findings.push({
      name: 'ExplicitHumanConfirmationRequired',
      harm: 'Order is captured without the mandatory explicit human confirmation.',
      detail: `unexpected error payload: ${reject.body}`,
    });
  }

  // Stale quoteHash rejected
  const stale = await app.inject({
    method: 'POST',
    url: `/api/checkout/sessions/${sessionId}/complete`,
    payload: { explicitConfirmation: true, quoteHash: 'stale-hash-formal' },
  });
  if (stale.statusCode === 200) {
    findings.push({
      name: 'QuoteHashMustMatch',
      harm: 'Order is captured against a stale or tampered quoteHash (price integrity break).',
      detail: 'complete with stale quoteHash succeeded',
    });
  } else if (stale.json().error !== 'quote_version_mismatch') {
    findings.push({
      name: 'QuoteHashMustMatch',
      harm: 'Order is captured against a stale or tampered quoteHash (price integrity break).',
      detail: `unexpected error payload: ${stale.body}`,
    });
  }

  // Happy path + idempotent complete
  const ok1 = await app.inject({
    method: 'POST',
    url: `/api/checkout/sessions/${sessionId}/complete`,
    payload: { explicitConfirmation: true, quoteHash, termsVersion: 'v1.0-sandbox-2026' },
  });
  assert.equal(ok1.statusCode, 200, ok1.body);
  const orderId1 = ok1.json().order.id as string;

  const ok2 = await app.inject({
    method: 'POST',
    url: `/api/checkout/sessions/${sessionId}/complete`,
    payload: { explicitConfirmation: true, quoteHash, termsVersion: 'v1.0-sandbox-2026' },
  });
  assert.equal(ok2.statusCode, 200, ok2.body);
  const orderId2 = ok2.json().order.id as string;
  if (orderId1 !== orderId2) {
    findings.push({
      name: 'AtMostOneOrderPerSession',
      harm: 'Buyer is charged or fulfilled twice for one checkout session.',
      detail: `first order ${orderId1}, second ${orderId2}`,
    });
  }

  const orders = await db.chatOrder.count({ where: { checkoutSessionId: sessionId } });
  if (orders !== 1) {
    findings.push({
      name: 'AtMostOneOrderPerSession',
      harm: 'Buyer is charged or fulfilled twice for one checkout session.',
      detail: `chatOrder rows for session = ${orders}`,
    });
  }

  return findings;
}

main()
  .then(async (findings) => {
    await app.close();
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
    if (findings.length) {
      console.log(JSON.stringify({ ok: false, findings }, null, 2));
      process.exit(1);
    }
    console.log(
      JSON.stringify(
        {
          ok: true,
          coverage: [
            'src/checkout/checkout-service.ts#mutateCart',
            'src/checkout/checkout-service.ts#confirmAndComplete',
            'src/http/chat-routes.ts#/api/cart',
            'src/http/chat-routes.ts#/api/checkout/sessions/:id/complete',
          ],
          properties: [
            'CartRequestIdIdempotent',
            'ExplicitHumanConfirmationRequired',
            'QuoteHashMustMatch',
            'AtMostOneOrderPerSession',
          ],
        },
        null,
        2
      )
    );
  })
  .catch(async (err) => {
    console.error(err);
    try {
      await app.close();
      await db.$disconnect();
    } catch {
      /* ignore */
    }
    rmSync(dir, { recursive: true, force: true });
    process.exit(2);
  });
