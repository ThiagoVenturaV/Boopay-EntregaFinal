import { z } from 'zod';

export const layaIntentSchema = z.enum([
  'product_search',
  'kit_or_bundle',
  'store_question',
  'order_or_checkout',
  'other',
]);

export type LayaIntent = z.infer<typeof layaIntentSchema>;

export type LayaQueryClassification = {
  intent: LayaIntent;
  needsGraph: boolean;
  hasPii: boolean;
  latencyMs: number;
};

const choiceDecision = z.union([
  layaIntentSchema,
  z.object({
    choice: layaIntentSchema.optional(),
    label: layaIntentSchema.optional(),
    answer: layaIntentSchema.optional(),
  }).passthrough(),
]);

const noulDecision = z.union([
  z.boolean(),
  z.number().min(0).max(1),
  z.object({
    answer: z.boolean().optional(),
    noul: z.number().min(0).max(1).optional(),
    probability: z.number().min(0).max(1).optional(),
    score: z.number().min(0).max(1).optional(),
  }).passthrough(),
]);

const decisionAnswers = z.object({
  intent: choiceDecision,
  needs_graph: noulDecision,
  has_pii: noulDecision,
});

const systemOneResponse = z.object({
  latency_ms: z.number().optional(),
  decisions: z.union([
    decisionAnswers,
    z.object({ answers: decisionAnswers }).passthrough(),
  ]),
});

const STOREFRONT_QUESTIONS = {
  intent: {
    type: 'choice',
    instructions: 'Qual é a intenção principal da mensagem do comprador em uma loja virtual?',
    criteria: {
      product_search: 'Buscar um produto específico, categoria ou alternativa de compra',
      kit_or_bundle: 'Montar um kit, conjunto ou buscar acessórios compatíveis entre si',
      store_question: 'Perguntar sobre garantia, prazo de entrega, frete, troca ou política da loja',
      order_or_checkout: 'Consultar status de pedido, revisar sacola ou finalizar compra',
      other: 'Saudação, assunto fora de compras ou item totalmente fora de contexto',
    },
  },
  needs_graph: {
    type: 'noul',
    instructions: 'A mensagem pede um kit com múltiplos itens, combinação de produtos ou compatibilidade entre produtos?',
  },
  has_pii: {
    type: 'noul',
    instructions: 'A mensagem contém dados pessoais sensíveis como CPF, e-mail, telefone ou endereço completo?',
  },
};

function readChoice(value: z.infer<typeof choiceDecision>): LayaIntent | null {
  if (typeof value === 'string') return value;
  return value.choice ?? value.label ?? value.answer ?? null;
}

function readNoul(value: z.infer<typeof noulDecision>): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value >= 0.5;
  if (typeof value.answer === 'boolean') return value.answer;
  const prob = value.noul ?? value.probability ?? value.score ?? 0;
  return prob >= 0.5;
}

/**
 * Classifica uma consulta de vitrine no sidecar local Laya (`POST /v1/systemone`).
 * Opera em modo fail-open: retorna `null` se `BOOPAY_LAYA_URL` não estiver definido,
 * em timeout ou em qualquer falha HTTP/parse.
 */
export async function classifyStorefrontQuery(
  query: string,
  transport: typeof fetch = fetch,
): Promise<LayaQueryClassification | null> {
  const baseUrl = process.env.BOOPAY_LAYA_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const parsedTimeout = Number(process.env.BOOPAY_LAYA_TIMEOUT_MS ?? 150);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 150;
  const started = Date.now();

  try {
    const response = await transport(`${baseUrl}/v1/systemone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: { query },
        questions: STOREFRONT_QUESTIONS,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;

    const parsed = systemOneResponse.safeParse(await response.json());
    if (!parsed.success) return null;

    const answers = 'answers' in parsed.data.decisions ? parsed.data.decisions.answers : parsed.data.decisions;
    const intent = readChoice(answers.intent);
    if (!intent) return null;

    return {
      intent,
      needsGraph: readNoul(answers.needs_graph),
      hasPii: readNoul(answers.has_pii),
      latencyMs: parsed.data.latency_ms ?? (Date.now() - started),
    };
  } catch {
    return null;
  }
}
