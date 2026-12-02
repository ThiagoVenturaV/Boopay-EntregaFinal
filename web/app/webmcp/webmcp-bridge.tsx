'use client';

import { useEffect } from 'react';

type WebMcpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<unknown>;
};

type ModelContextApi = {
  registerTool?: (tool: WebMcpTool) => void;
  unregisterTool?: (name: string) => void;
};

export function WebMcpBridge() {
  useEffect(() => {
    const modelContext = (navigator as Navigator & { modelContext?: ModelContextApi }).modelContext;
    if (!modelContext?.registerTool) return;

    const tools: WebMcpTool[] = [
      {
        name: 'boopay_search_catalog',
        description: 'Search published store offers in Boopay by keyword or product name.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Product search query.' },
            limit: { type: 'integer', minimum: 1, maximum: 20, default: 6 },
          },
          required: ['query'],
        },
        annotations: { readOnlyHint: true },
        execute: async ({ query, limit = 6 }) => {
          const q = typeof query === 'string' ? query.trim() : '';
          const take = typeof limit === 'number' && Number.isFinite(limit) ? Math.min(20, Math.max(1, Math.trunc(limit))) : 6;
          const res = await fetch(`/api/storefront/offers?q=${encodeURIComponent(q)}&limit=${take}`, { cache: 'no-store' });
          if (!res.ok) return { error: 'catalog_unavailable', status: res.status };
          return res.json();
        },
      },
      {
        name: 'boopay_ask_store',
        description: "Ask a merchant's published sales playbook a question about a specific offer.",
        inputSchema: {
          type: 'object',
          properties: {
            offerId: { type: 'string', description: 'UUID of the offer.' },
            question: { type: 'string', description: 'Question about the product, shipping, warranty, or returns.' },
          },
          required: ['offerId', 'question'],
        },
        annotations: { readOnlyHint: true },
        execute: async ({ offerId, question }) => {
          const id = typeof offerId === 'string' ? offerId.trim() : '';
          const text = typeof question === 'string' ? question.trim() : '';
          const res = await fetch(`/api/storefront/offers/${encodeURIComponent(id)}/sales-answer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: text, channel: 'storefront' }),
          });
          if (!res.ok) return { error: 'sales_answer_unavailable', status: res.status };
          return res.json();
        },
      },
      {
        name: 'boopay_lookup_cep',
        description: 'Look up a Brazilian postal code (CEP) to retrieve street, neighborhood, city, and state.',
        inputSchema: {
          type: 'object',
          properties: {
            cep: { type: 'string', description: '8-digit Brazilian CEP.' },
          },
          required: ['cep'],
        },
        annotations: { readOnlyHint: true },
        execute: async ({ cep }) => {
          const digits = String(cep ?? '').replace(/\D/g, '');
          if (digits.length !== 8) return { error: 'invalid_cep' };
          const res = await fetch(`/api/cep/${digits}`, { cache: 'force-cache' });
          if (!res.ok) return { error: 'cep_unavailable', status: res.status };
          return res.json();
        },
      },
      {
        name: 'boopay_list_payment_methods',
        description: 'List payment methods available inside the Boopay conversational checkout.',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: true },
        execute: async () => {
          const res = await fetch('/api/storefront/payments/methods', { cache: 'no-store' });
          if (!res.ok) return { methods: ['pix', 'card', 'apple_pay', 'google_pay', 'bacs'] };
          return res.json();
        },
      },
      {
        name: 'boopay_open_chat',
        description: 'Navigate to the Boopay conversational storefront (/app) in PT-BR, EN, or ES.',
        inputSchema: {
          type: 'object',
          properties: {
            locale: { type: 'string', enum: ['pt-BR', 'en', 'es'], default: 'pt-BR' },
          },
        },
        annotations: { readOnlyHint: true },
        execute: async ({ locale }) => {
          const target = locale === 'en' ? '/en/app' : locale === 'es' ? '/es/app' : '/app';
          window.location.assign(target);
          return { navigatedTo: target };
        },
      },
    ];

    for (const tool of tools) {
      try {
        modelContext.registerTool(tool);
      } catch {
        // Ignore if another instance or strict browser policy rejects registration
      }
    }

    return () => {
      for (const tool of tools) {
        try {
          modelContext.unregisterTool?.(tool.name);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  return null;
}
