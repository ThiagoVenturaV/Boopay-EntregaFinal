import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiProvider, GeminiProvider, estimateTokenCostUsd } from '../src/ai/providers';
import { runEquivalenceBenchmark, BENCHMARK_SCENARIOS } from '../src/ai/equivalence';
import { AiService } from '../src/ai/provider';

test('AI equivalence - cálculo de custos estimados por modelo', () => {
  const gptCost = estimateTokenCostUsd('gpt-4o-mini', 1000, 500);
  assert.ok(gptCost > 0);
  assert.ok(gptCost < 0.01);

  const geminiCost = estimateTokenCostUsd('gemini-1.5-flash', 1000, 500);
  assert.ok(geminiCost > 0);
  assert.ok(geminiCost < gptCost, 'Gemini 1.5 Flash deve ter custo por token menor que gpt-4o-mini');
});

test('AI equivalence - providers gpt e gemini geram tool calls válidas para busca', async () => {
  const gpt = new OpenAiProvider();
  const gemini = new GeminiProvider();

  const controller = new AbortController();
  const input = {
    model: 'fixture',
    messages: [{ role: 'user' as const, content: 'Quero um tênis de corrida' }],
    allowedTools: ['catalog_search', 'checkout_quote'],
    signal: controller.signal
  };

  const gptRes = (await gpt.generate(input)) as any;
  const geminiRes = (await gemini.generate(input)) as any;

  assert.equal(gptRes.kind, 'tool_call');
  assert.equal(gptRes.name, 'catalog_search');
  assert.equal(geminiRes.kind, 'tool_call');
  assert.equal(geminiRes.name, 'catalog_search');
  assert.deepEqual(gptRes.name, geminiRes.name);
});

test('AI equivalence - providers gpt e gemini geram tool calls válidas para checkout', async () => {
  const gpt = new OpenAiProvider();
  const gemini = new GeminiProvider();

  const controller = new AbortController();
  const input = {
    model: 'fixture',
    messages: [{ role: 'user' as const, content: 'Quero fechar a cotação do meu pedido' }],
    allowedTools: ['catalog_search', 'checkout_quote'],
    signal: controller.signal
  };

  const gptRes = (await gpt.generate(input)) as any;
  const geminiRes = (await gemini.generate(input)) as any;

  assert.equal(gptRes.kind, 'tool_call');
  assert.equal(gptRes.name, 'checkout_quote');
  assert.equal(geminiRes.kind, 'tool_call');
  assert.equal(geminiRes.name, 'checkout_quote');
  assert.deepEqual(gptRes.name, geminiRes.name);
});

test('AI equivalence - execução da bateria de equivalência com 100% de paridade', async () => {
  const report = await runEquivalenceBenchmark();

  assert.equal(report.totalScenarios, BENCHMARK_SCENARIOS.length);
  assert.equal(report.equivalentCount, BENCHMARK_SCENARIOS.length);
  assert.equal(report.equivalenceRate, 1.0, 'Taxa de equivalência deve ser de 100%');
  assert.ok(report.gptAvgLatencyMs >= 0);
  assert.ok(report.geminiAvgLatencyMs >= 0);
  assert.ok(report.gptTotalCostUsd > 0);
  assert.ok(report.geminiTotalCostUsd > 0);

  for (const r of report.results) {
    assert.equal(r.equivalent, true, `Cenário ${r.scenarioId} deve ser equivalente`);
    assert.equal(r.gpt.kind, r.gemini.kind);
    assert.equal(r.gpt.toolName, r.gemini.toolName);
  }
});

test('AI equivalence - provedor ausente ou não configurado falha fechado', async () => {
  const service = new AiService([], {
    provider: 'gpt',
    model: 'fixture-model'
  });

  await assert.rejects(
    service.generate({ messages: [{ role: 'user', content: 'Olá' }] }),
    { code: 'provider_unavailable' }
  );
});
