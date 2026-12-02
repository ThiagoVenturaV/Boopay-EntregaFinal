#!/usr/bin/env node
/**
 * Desliga a Vercel Toolbar no projeto `boopay` (preview + production).
 *
 * Requer VERCEL_TOKEN (ou auth da CLI). Team default:
 *   thiago-venturas-projects-9a6e36a0
 *
 * Uso:
 *   node scripts/vercel-disable-toolbar.mjs
 *   node scripts/vercel-disable-toolbar.mjs --dry-run
 */
const PROJECT = process.env.VERCEL_PROJECT || 'boopay';
const TEAM = process.env.VERCEL_TEAM_ID || process.env.VERCEL_TEAM_SLUG || 'thiago-venturas-projects-9a6e36a0';
const dryRun = process.argv.includes('--dry-run');

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

async function readCliToken() {
  const { homedir } = await import('node:os');
  const { join } = await import('node:path');
  const { readFile } = await import('node:fs/promises');
  const candidates = [
    join(process.env.APPDATA || '', 'xdg.data', 'com.vercel.cli', 'auth.json'),
    join(homedir(), '.local', 'share', 'com.vercel.cli', 'auth.json'),
    join(process.env.APPDATA || '', 'com.vercel.cli', 'auth.json'),
  ].filter(Boolean);
  for (const path of candidates) {
    try {
      const raw = JSON.parse(await readFile(path, 'utf8'));
      if (raw?.token) return raw.token;
    } catch {
      /* try next */
    }
  }
  return null;
}

async function api(token, method, path, body) {
  const url = new URL(`https://api.vercel.com${path}`);
  if (!url.searchParams.has('teamId') && TEAM) url.searchParams.set('teamId', TEAM);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    fail(`Vercel API ${method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  }
  return json;
}

async function ensureEnv(token) {
  const list = await api(token, 'GET', `/v9/projects/${PROJECT}/env`);
  const existing = (list.envs || []).find((e) => e.key === 'VERCEL_PREVIEW_FEEDBACK_ENABLED');
  if (existing) {
    return { action: 'exists', id: existing.id, target: existing.target };
  }
  if (dryRun) return { action: 'would-create', key: 'VERCEL_PREVIEW_FEEDBACK_ENABLED', value: '0' };
  const created = await api(token, 'POST', `/v10/projects/${PROJECT}/env`, {
    key: 'VERCEL_PREVIEW_FEEDBACK_ENABLED',
    value: '0',
    type: 'plain',
    target: ['production', 'preview', 'development'],
  });
  return { action: 'created', id: created?.created?.id || created?.id };
}

async function main() {
  const token = process.env.VERCEL_TOKEN || (await readCliToken());
  if (!token) {
    fail(
      'Sem VERCEL_TOKEN e sem auth da CLI (`vercel login`). Não dá para desligar a toolbar no projeto.',
    );
  }

  const before = await api(token, 'GET', `/v9/projects/${PROJECT}`);
  const patch = {
    enablePreviewFeedback: false,
    enableProductionFeedback: false,
  };
  console.log(
    JSON.stringify(
      {
        dryRun,
        project: { id: before.id, name: before.name, rootDirectory: before.rootDirectory },
        before: {
          enablePreviewFeedback: before.enablePreviewFeedback ?? null,
          enableProductionFeedback: before.enableProductionFeedback ?? null,
        },
        patch,
      },
      null,
      2,
    ),
  );

  let after = before;
  if (!dryRun) {
    after = await api(token, 'PATCH', `/v9/projects/${PROJECT}`, patch);
  }

  const envResult = await ensureEnv(token);

  console.log(
    JSON.stringify(
      {
        after: {
          enablePreviewFeedback: after.enablePreviewFeedback ?? null,
          enableProductionFeedback: after.enableProductionFeedback ?? null,
        },
        env: envResult,
        ok:
          dryRun ||
          (after.enablePreviewFeedback === false && after.enableProductionFeedback === false),
      },
      null,
      2,
    ),
  );

  if (
    !dryRun &&
    (after.enablePreviewFeedback !== false || after.enableProductionFeedback !== false)
  ) {
    fail('PATCH não deixou enablePreviewFeedback/enableProductionFeedback em false.');
  }
}

main().catch((err) => fail(err?.stack || String(err)));
