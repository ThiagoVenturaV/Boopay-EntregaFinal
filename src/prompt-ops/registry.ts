export interface PromptEntry {
  id: string;
  scope: string;
  purpose: string;
  outcome: 'ok' | 'failed' | 'refused';
  note: string;
}

export const PROMPT_REGISTRY: PromptEntry[] = [
  {
    id: 'guard-confirmation',
    scope: 'checkout',
    purpose: 'Recusar fechar a compra sem confirmação humana explícita',
    outcome: 'refused',
    note: 'confirmAndComplete lança explicit_human_confirmation_required quando explicitConfirmation é falso.'
  },
  {
    id: 'guard-quote-hash',
    scope: 'checkout',
    purpose: 'Recusar total diferente da cotação assinada',
    outcome: 'refused',
    note: 'confirmAndComplete lança quote_version_mismatch quando quoteHash não confere.'
  },
  {
    id: 'narrative-fallback',
    scope: 'chat',
    purpose: 'Narrar a resposta com o catálogo factual quando o provedor não está configurado',
    outcome: 'ok',
    note: 'generateLlmNarrative devolve o texto factual local se GROQ_API_KEY estiver ausente.'
  }
];

export function registryByOutcome(outcome: PromptEntry['outcome']) {
  return PROMPT_REGISTRY.filter(entry => entry.outcome === outcome);
}
