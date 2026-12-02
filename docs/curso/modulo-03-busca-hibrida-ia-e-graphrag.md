# Módulo 03 — Busca Híbrida, IA, GraphRAG e WebMCP

## Objetivo
Entender como o Boopay interpreta intenção em linguagem natural, busca ofertas no catálogo com alta precisão (`< 40 ms` no Neon), evita alucinações e expõe ferramentas seguras para agentes externos via `llms.txt` e WebMCP.

---

## 1. Pipeline de interpretação e busca (`POST /api/storefront/chat/turn`)

1. **Barreira de PII (`containsPrivateBuyerInput` em `src/chat/storefront-intent.ts`):**
   - Antes de chamar qualquer API externa, bloqueia CPF, e-mail, cartão ou dados pessoais digitados no chat (`422 buyer_vault_required`), direcionando para o cofre AES-256-GCM.
2. **Classificação de intenção (`interpretStorefrontTurn`):**
   - Modelo principal via Groq (`qwen/qwen3.8-27b`, configurado por `GROQ_API_KEY`), com `temperature: 0`, `reasoning_effort: 'none'` e `parallel_tool_calls: false`.
   - Limpa preenchimentos conversacionais na descrição da tool `search` e valida estritamente as 14 ferramentas permitidas via `zod`.
   - Apoio opcional do serviço local **Laya** (`src/ai/laya-client.ts`, cliente *fail-open* rodando na VPS em `127.0.0.1:8090`).
3. **Busca Híbrida no PostgreSQL/Neon (`src/commerce/discovery.ts` — `pg_trgm` + `unaccent` + `pgvector` HNSW):**
   - Combina similaridade trigram (`trgm_sim >= 0.38`) e similaridade vetorial (`vec_sim >= 0.30`) com **Reciprocal Rank Fusion (RRF)** sobre embeddings `boopay-hybrid-v2` (256 dimensões).
4. **Reranker e GraphRAG (`src/ai/reranker.ts`, `src/ai/catalog-graph.ts`):**
   - Aplica distância Damerau-Levenshtein (tolerância a erros de digitação), poda resultados sem sobreposição lexical e relaciona categorias/atributos via `CatalogEntity` e `CatalogEdge`.

## 2. Resposta quando não há estoque

Quando `offers.length === 0`, `narrateStorefrontSearch` retorna imediatamente uma resposta empática determinística sem gastar tokens de API:
> *"Poxa, não encontramos esse produto no catálogo no momento. Tente buscar por outro termo ou modelo parecido!"*

## 3. Descoberta para Agentes de IA (`llms.txt` e WebMCP)

- **`web/public/llms.txt`** e **`web/public/.well-known/webmcp.json`:** documentam rotas públicas, OpenAPI e políticas de confirmação humana.
- **`web/app/webmcp/webmcp-bridge.tsx`:** registra 5 ferramentas somente-leitura/navegação via `navigator.modelContext.registerTool` (`boopay_search_catalog`, `boopay_ask_store`, `boopay_lookup_cep`, `boopay_list_payment_methods`, `boopay_open_chat`).
- Referências completas de Prompt Ops e casos reais em [Integrações de IA](../ai/integracoes-e-engenharia-de-prompt.md), [Repositório de Prompts](../prompt-ops/README.md) e [Prompts que Falharam](../prompt-ops/prompts-que-falharam.md).

> **Próximo módulo:** [Módulo 04 — Catálogo, Conectores e Checkout ACP/UCP](modulo-04-catalogo-woocommerce-e-checkout-acp-ucp.md)
