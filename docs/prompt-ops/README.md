# Repositório de Prompts e Rastreabilidade (Prompt Ops)

> **Entrega Final | Residência em Software & IA (Item 1.4)**  
> Catálogo centralizado dos prompts de sistema em produção, registros de uso de IA no processo de engenharia e comandos Git para rastrear cada alteração ao longo do projeto.

---

## 1. Prompts em Produção (Core da Aplicação)

| ID | Nome / Função | Onde vive no repositório | Modelo & Modo | Última revisão relevante |
| --- | --- | --- | --- | --- |
| **P-01** | Intenção e *Tool Calling* da vitrine (`/app`) | `src/chat/storefront-intent.ts` (`interpretStorefrontTurn`) | `qwen/qwen3.8-27b` (`temp: 0`, `reasoning_effort: 'none'`) | PRs `#221`, `#225` |
| **P-02** | Narração de retorno de busca e busca vazia empática | `src/chat/storefront-intent.ts` (`narrateStorefrontSearch`) | `qwen/qwen3.8-27b` (`temp: 0`, `max_tokens: 256`) | PR `#219` |
| **P-03** | Assistente Boo (narração factual + fallback determinístico) | `src/chat/agent.ts` | `qwen/qwen3.8-27b` (`temp: 0.25`, `max_tokens: 360`) | `main` |
| **P-04** | Manifesto de contexto para agentes externos | `web/public/llms.txt` + `web/public/.well-known/webmcp.json` | Padrão `llmstxt.org` + WebMCP JSON Schema | PR `#239` |

O detalhamento completo dos textos de sistema e schemas Zod está em [Integrações de IA e Engenharia de Prompt](../ai/integracoes-e-engenharia-de-prompt.md).

---

## 2. Histórico e Rastreabilidade de Alterações (Git & PRs)

Toda evolução de prompt, busca ou regra de engenharia passou por **branch + Pull Request** na `main` de `KeyCoreSH/Boopay`:

| Marco / PR | Mudança rastreada | Motivação / Resultado |
| --- | --- | --- |
| **Planejamento & Manuais (`14–16/10`)** | [docs/uso-ia.md](../uso-ia.md) | Registro das sessões ChatGPT/Codex para estruturação de Scrum, DoD e manuais, com conferência humana contra o escopo real. |
| **PR `#146`** | Revisão de roteiro e regras de evidência | Remoção de métricas inventadas sem fonte nos textos gerados por IA. |
| **PR `#219`** | `narrateStorefrontSearch` + 40 fotos | Ajuste do prompt de busca vazia para resposta empática e natural quando o catálogo não retorna ofertas. |
| **PR `#220`** | Busca híbrida (`discovery.ts` + `laya-client.ts`) | Introdução de `boopay-hybrid-v2` (256 dims), `pgvector` HNSW, `pg_trgm` e fusão RRF antes do contexto enviado ao LLM. |
| **PR `#221`** | Poda de ruído conversacional na busca | Limpeza de palavras de preenchimento (*"quero"*, *"bom"*) e reforço na descrição da tool `search` para extrair apenas o termo de catálogo. |
| **PR `#225`** | Preservação cronológica da conversa | Garantia de contexto consistente entre turnos sem perda de histórico no `/app`. |
| **PR `#229`** | Suporte multilíngue (`PT-BR / EN / ES`) | Manutenção do pipeline Groq intacto com resposta adaptativa ao idioma do comprador. |
| **PR `#239`** | `llms.txt` + WebMCP (`navigator.modelContext`) | Exposição estruturada de ferramentas seguras somente-leitura para agentes de navegador. |

### Como auditar qualquer alteração no histórico Git

```bash
# Ver todo o histórico de mudanças nos prompts do core
git log -p -- src/chat/storefront-intent.ts src/chat/agent.ts

# Ver histórico de registros de uso de IA e engenharia de prompt
git log -p -- docs/uso-ia.md docs/prompt-ops/
```

---

## 3. Documentos Relacionados
- [Integrações de IA e Engenharia de Prompt](../ai/integracoes-e-engenharia-de-prompt.md) *(Item 1.2)*
- [Exemplos de Prompts que Falharam](../prompt-ops/prompts-que-falharam.md) *(Item 1.5 — máx. 1 página)*
- [Registro de Uso de IA no Processo](../uso-ia.md)
