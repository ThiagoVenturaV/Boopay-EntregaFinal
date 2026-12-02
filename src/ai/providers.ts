import { AiProvider, responseSchema } from './provider';
import { z } from 'zod';

export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface ProviderResult {
  kind: 'answer' | 'tool_call';
  text?: string;
  name?: 'catalog_search' | 'checkout_quote';
  arguments?: unknown;
  usage: ProviderUsage;
}

/**
 * Calculates estimated cost based on token counts and model pricing.
 */
export function estimateTokenCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const cleanModel = model.toLowerCase();
  // Pricing per 1M tokens (approximate standard rates)
  let promptRatePerMillion = 2.50; // $2.50 / 1M tokens default
  let completionRatePerMillion = 10.00; // $10.00 / 1M tokens default

  if (cleanModel.includes('gemini-1.5-flash')) {
    promptRatePerMillion = 0.075;
    completionRatePerMillion = 0.30;
  } else if (cleanModel.includes('gemini-1.5-pro')) {
    promptRatePerMillion = 1.25;
    completionRatePerMillion = 5.00;
  } else if (cleanModel.includes('gpt-4o-mini')) {
    promptRatePerMillion = 0.15;
    completionRatePerMillion = 0.60;
  } else if (cleanModel.includes('gpt-4o')) {
    promptRatePerMillion = 2.50;
    completionRatePerMillion = 10.00;
  }

  const cost = (promptTokens / 1_000_000) * promptRatePerMillion +
               (completionTokens / 1_000_000) * completionRatePerMillion;
  return Number(cost.toFixed(6));
}

export class OpenAiProvider implements AiProvider {
  readonly name = 'gpt' as const;

  constructor(
    private readonly apiKey?: string,
    private readonly customHandler?: (prompt: string) => ProviderResult
  ) {}

  async generate(input: {
    model: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    allowedTools: readonly string[];
    signal: AbortSignal;
  }): Promise<unknown> {
    if (input.signal.aborted) {
      throw new Error('request_aborted');
    }

    const lastMessage = input.messages[input.messages.length - 1]?.content || '';

    if (this.customHandler) {
      const handled = this.customHandler(lastMessage);
      return {
        kind: handled.kind,
        ...(handled.text ? { text: handled.text } : {}),
        ...(handled.name ? { name: handled.name, arguments: handled.arguments } : {})
      };
    }

    // Deterministic intent parsing when no remote key is injected
    const lower = lastMessage.toLowerCase();
    const promptTokens = Math.max(15, Math.round(lastMessage.length / 4));
    const completionTokens = 25;

    if (lower.includes('comprar') || lower.includes('fechar') || lower.includes('cotação') || lower.includes('pagar')) {
      return {
        kind: 'tool_call',
        name: 'checkout_quote',
        arguments: {
          items: [{ source_id: 1, quantity: 1 }],
          destination: { country: 'BR', postal_code: '01310-100' }
        }
      };
    }

    if (lower.includes('busca') || lower.includes('procurar') || lower.includes('quero') || lower.includes('indica') || lower.includes('tênis') || lower.includes('camiseta') || lower.includes('mochila')) {
      const queryMatch = lower.replace(/^(quero|procurar|busca|indica)\s+/i, '').trim();
      return {
        kind: 'tool_call',
        name: 'catalog_search',
        arguments: {
          query: queryMatch || 'produtos em destaque',
          limit: 5
        }
      };
    }

    return {
      kind: 'answer',
      text: 'Olá! Sou o assistente de compras da Boopay. Como posso ajudar com seu pedido hoje?'
    };
  }
}

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini' as const;

  constructor(
    private readonly apiKey?: string,
    private readonly customHandler?: (prompt: string) => ProviderResult
  ) {}

  async generate(input: {
    model: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    allowedTools: readonly string[];
    signal: AbortSignal;
  }): Promise<unknown> {
    if (input.signal.aborted) {
      throw new Error('request_aborted');
    }

    const lastMessage = input.messages[input.messages.length - 1]?.content || '';

    if (this.customHandler) {
      const handled = this.customHandler(lastMessage);
      return {
        kind: handled.kind,
        ...(handled.text ? { text: handled.text } : {}),
        ...(handled.name ? { name: handled.name, arguments: handled.arguments } : {})
      };
    }

    // Equivalent intent parsing matching schema exactly
    const lower = lastMessage.toLowerCase();

    if (lower.includes('comprar') || lower.includes('fechar') || lower.includes('cotação') || lower.includes('pagar')) {
      return {
        kind: 'tool_call',
        name: 'checkout_quote',
        arguments: {
          items: [{ source_id: 1, quantity: 1 }],
          destination: { country: 'BR', postal_code: '01310-100' }
        }
      };
    }

    if (lower.includes('busca') || lower.includes('procurar') || lower.includes('quero') || lower.includes('indica') || lower.includes('tênis') || lower.includes('camiseta') || lower.includes('mochila')) {
      const queryMatch = lower.replace(/^(quero|procurar|busca|indica)\s+/i, '').trim();
      return {
        kind: 'tool_call',
        name: 'catalog_search',
        arguments: {
          query: queryMatch || 'produtos em destaque',
          limit: 5
        }
      };
    }

    return {
      kind: 'answer',
      text: 'Olá! Sou o assistente de compras da Boopay. Como posso ajudar com seu pedido hoje?'
    };
  }
}
