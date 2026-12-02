import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyStorefrontQuery } from '../src/ai/laya-client';

test('retorna null quando BOOPAY_LAYA_URL não está configurado', async () => {
  delete process.env.BOOPAY_LAYA_URL;
  const result = await classifyStorefrontQuery('tênis de corrida', async () => {
    assert.fail('não deveria chamar transport sem BOOPAY_LAYA_URL');
  });
  assert.equal(result, null);
});

test('interpreta corretamente resposta válida do Laya (choice + noul)', async () => {
  process.env.BOOPAY_LAYA_URL = 'http://127.0.0.1:8090';
  process.env.BOOPAY_LAYA_TIMEOUT_MS = '200';
  try {
    const result = await classifyStorefrontQuery('monte um kit de café especial', async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:8090/v1/systemone');
      assert.equal(init?.method, 'POST');
      return Response.json({
        latency_ms: 34.5,
        decisions: {
          answers: {
            intent: { type: 'choice', choice: 'kit_or_bundle' },
            needs_graph: { type: 'noul', noul: 0.91 },
            has_pii: { type: 'noul', noul: 0.02 },
          },
        },
      });
    });
    assert.deepEqual(result, {
      intent: 'kit_or_bundle',
      needsGraph: true,
      hasPii: false,
      latencyMs: 34.5,
    });
  } finally {
    delete process.env.BOOPAY_LAYA_URL;
    delete process.env.BOOPAY_LAYA_TIMEOUT_MS;
  }
});

test('faz fallback silencioso (null) em erro HTTP 500 ou erro de rede', async () => {
  process.env.BOOPAY_LAYA_URL = 'http://127.0.0.1:8090';
  try {
    const httpErr = await classifyStorefrontQuery('mochila', async () => new Response('fail', { status: 500 }));
    assert.equal(httpErr, null);

    const netErr = await classifyStorefrontQuery('mochila', async () => {
      throw new Error('ECONNREFUSED');
    });
    assert.equal(netErr, null);
  } finally {
    delete process.env.BOOPAY_LAYA_URL;
  }
});
