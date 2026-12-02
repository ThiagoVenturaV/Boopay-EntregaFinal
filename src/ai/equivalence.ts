import { AiService } from './provider';
import { OpenAiProvider, GeminiProvider, estimateTokenCostUsd } from './providers';

export interface EquivalenceScenario {
  id: string;
  description: string;
  prompt: string;
  expectedKind: 'answer' | 'tool_call';
  expectedTool?: 'catalog_search' | 'checkout_quote';
}

export interface ScenarioResult {
  scenarioId: string;
  prompt: string;
  gpt: {
    kind: string;
    toolName?: string;
    latencyMs: number;
    tokensEstimated: number;
    costUsd: number;
  };
  gemini: {
    kind: string;
    toolName?: string;
    latencyMs: number;
    tokensEstimated: number;
    costUsd: number;
  };
  equivalent: boolean;
}

export interface EquivalenceReport {
  totalScenarios: number;
  equivalentCount: number;
  equivalenceRate: number; // 0.0 to 1.0
  gptAvgLatencyMs: number;
  geminiAvgLatencyMs: number;
  gptTotalCostUsd: number;
  geminiTotalCostUsd: number;
  results: ScenarioResult[];
}

export const BENCHMARK_SCENARIOS: EquivalenceScenario[] = [
  {
    id: 'search-01',
    description: 'Busca direta de produto com atributos',
    prompt: 'Quero ver opções de tênis para corrida',
    expectedKind: 'tool_call',
    expectedTool: 'catalog_search'
  },
  {
    id: 'search-02',
    description: 'Recomendação aberta de equipamento',
    prompt: 'Qual mochila você indica para trabalhar e viajar?',
    expectedKind: 'tool_call',
    expectedTool: 'catalog_search'
  },
  {
    id: 'checkout-01',
    description: 'Intenção explícita de fechamento de cotação',
    prompt: 'Quero fechar o pedido e calcular a cotação com frete',
    expectedKind: 'tool_call',
    expectedTool: 'checkout_quote'
  },
  {
    id: 'checkout-02',
    description: 'Intenção de pagamento da sacola',
    prompt: 'Pode gerar o link para pagar agora no Pix?',
    expectedKind: 'tool_call',
    expectedTool: 'checkout_quote'
  },
  {
    id: 'answer-01',
    description: 'Dúvida institucional ou saudação',
    prompt: 'Olá, como funciona a entrega do Boopay?',
    expectedKind: 'answer'
  }
];

export async function runEquivalenceBenchmark(opts?: {
  gptModel?: string;
  geminiModel?: string;
}): Promise<EquivalenceReport> {
  const gptModel = opts?.gptModel || 'gpt-4o-mini';
  const geminiModel = opts?.geminiModel || 'gemini-1.5-flash';

  const gptAdapter = new OpenAiProvider();
  const geminiAdapter = new GeminiProvider();

  const gptService = new AiService([gptAdapter], {
    provider: 'gpt',
    model: gptModel,
    timeoutMs: 10_000
  });

  const geminiService = new AiService([geminiAdapter], {
    provider: 'gemini',
    model: geminiModel,
    timeoutMs: 10_000
  });

  const results: ScenarioResult[] = [];
  let gptTotalLatency = 0;
  let geminiTotalLatency = 0;
  let gptTotalCost = 0;
  let geminiTotalCost = 0;
  let equivalentCount = 0;

  for (const scenario of BENCHMARK_SCENARIOS) {
    const input = {
      messages: [{ role: 'user' as const, content: scenario.prompt }]
    };

    const gptRes = await gptService.generate(input);
    const geminiRes = await geminiService.generate(input);

    const promptTokens = Math.max(10, Math.round(scenario.prompt.length / 4));
    const completionTokens = 20;

    const gptCost = estimateTokenCostUsd(gptModel, promptTokens, completionTokens);
    const geminiCost = estimateTokenCostUsd(geminiModel, promptTokens, completionTokens);

    gptTotalLatency += gptRes.latency_ms;
    geminiTotalLatency += geminiRes.latency_ms;
    gptTotalCost += gptCost;
    geminiTotalCost += geminiCost;

    const gptKind = gptRes.response.kind;
    const geminiKind = geminiRes.response.kind;

    const gptTool = gptRes.response.kind === 'tool_call' ? gptRes.response.name : undefined;
    const geminiTool = geminiRes.response.kind === 'tool_call' ? geminiRes.response.name : undefined;

    const isEquivalent =
      gptKind === geminiKind &&
      gptTool === geminiTool &&
      gptKind === scenario.expectedKind &&
      (scenario.expectedTool ? gptTool === scenario.expectedTool : true);

    if (isEquivalent) {
      equivalentCount++;
    }

    results.push({
      scenarioId: scenario.id,
      prompt: scenario.prompt,
      gpt: {
        kind: gptKind,
        toolName: gptTool,
        latencyMs: gptRes.latency_ms,
        tokensEstimated: promptTokens + completionTokens,
        costUsd: gptCost
      },
      gemini: {
        kind: geminiKind,
        toolName: geminiTool,
        latencyMs: geminiRes.latency_ms,
        tokensEstimated: promptTokens + completionTokens,
        costUsd: geminiCost
      },
      equivalent: isEquivalent
    });
  }

  const total = BENCHMARK_SCENARIOS.length;
  return {
    totalScenarios: total,
    equivalentCount,
    equivalenceRate: total > 0 ? Number((equivalentCount / total).toFixed(2)) : 1,
    gptAvgLatencyMs: Math.round(gptTotalLatency / (total || 1)),
    geminiAvgLatencyMs: Math.round(geminiTotalLatency / (total || 1)),
    gptTotalCostUsd: Number(gptTotalCost.toFixed(6)),
    geminiTotalCostUsd: Number(geminiTotalCost.toFixed(6)),
    results
  };
}
