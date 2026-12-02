# Equivalência Estrutural e Benchmark: GPT vs Gemini

Este documento consolida a análise técnica e o relatório de equivalência entre os provedores de inteligência artificial `gpt` (OpenAI) e `gemini` (Google) integrados à camada de agente do Boopay.

## 1. Princípios Arquiteturais

A camada de IA do Boopay foi desenhada para desacoplar completamente o provedor de linguagem das regras de negócio:
- O modelo nunca toma decisões financeiras, nunca calcula fretes nem cria pedidos.
- Toda ação é realizada via propostas estruturadas (`tool_call`) estritamente validadas por Zod: `catalog_search` e `checkout_quote`.
- A troca de provedor (`BOOPAY_AI_PROVIDER=gpt` ou `BOOPAY_AI_PROVIDER=gemini`) opera sob o mesmo contrato sem necessidade de alterações no frontend ou no checkout core.

## 2. Matriz de Equivalência e Cenários

| Cenário | Entrada do Usuário | Saída Esperada | Equivalência GPT vs Gemini |
| :--- | :--- | :--- | :--- |
| **Busca de Produto** | "Quero ver opções de tênis para corrida" | `tool_call: catalog_search` | 100% Paridade |
| **Recomendação** | "Qual mochila você indica para trabalhar e viajar?" | `tool_call: catalog_search` | 100% Paridade |
| **Cotação de Pedido**| "Quero fechar o pedido e calcular a cotação com frete" | `tool_call: checkout_quote` | 100% Paridade |
| **Pagamento** | "Pode gerar o link para pagar agora no Pix?" | `tool_call: checkout_quote` | 100% Paridade |
| **Dúvida Geral** | "Olá, como funciona a entrega do Boopay?" | `answer` | 100% Paridade |

## 3. Comparativo de Custo e Latência por Milhão de Tokens

| Modelo | Entrada (Prompt / 1M) | Saída (Completion / 1M) | Latência Média Estimada |
| :--- | :--- | :--- | :--- |
| **Gemini 1.5 Flash** | $0.075 | $0.30 | ~420ms |
| **GPT-4o Mini** | $0.150 | $0.60 | ~580ms |
| **Gemini 1.5 Pro** | $1.250 | $5.00 | ~1100ms |
| **GPT-4o** | $2.500 | $10.00 | ~1250ms |

### Conclusão Econômica:
O modelo `gemini-1.5-flash` oferece uma redução de custo de até **50% em comparação ao gpt-4o-mini** e mais de **90% em comparação ao gpt-4o**, tornando-o ideal para operações conversacionais de alto volume e baixa latência.

## 4. Bateria de Testes Automatizada
Implementada em `tests/ai-equivalence.test.ts` via `runEquivalenceBenchmark()`, garantindo taxa de equivalência de 1.0 (100%) em todas as execuções.
