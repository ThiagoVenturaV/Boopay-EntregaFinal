# Métricas do dashboard

As funções puras ficam em `src/analytics/metricas.ts`; a rota `GET /api/dashboard/sandbox` aplica o tenant autorizado e executa as consultas em `ChatOrder`, `CheckoutSession` e `Conversation`. O filtro de loja nunca vem do query string: o painel sandbox consulta `demo-tenant` depois de autorizar o token. O endpoint responde `Cache-Control: no-store`.

## Filtros e período

| Filtro | Regra |
| --- | --- |
| `tenantId` | Obrigatório para os cálculos. Registros de outros tenants são excluídos antes da agregação. |
| `from` | Instante RFC 3339 em UTC (sufixo `Z`), inclusivo, comparado a `createdAt`. |
| `to` | Instante RFC 3339 em UTC (sufixo `Z`), exclusivo, comparado a `createdAt`; `from` deve ser anterior a `to`. |
| `source` | Correspondência exata. Em pedidos usa `ChatOrder.source`; em sessões usa `Conversation.storeSource`. |

Sem `from`/`to`, não há recorte temporal. A taxa de abandono usa `updatedAt` para medir inatividade em UTC; o filtro do período usa `createdAt`. A origem é a origem gravada na compra/conversa, não o canal de atribuição. O painel demo aceita os parâmetros opcionais `from`, `to` e `source`, por exemplo:

```http
GET /api/dashboard/sandbox?from=2026-11-01T00:00:00.000Z&to=2026-11-03T00:00:00.000Z&source=demo
```

Parâmetros desconhecidos, timestamps inválidos, origem vazia e intervalo invertido são rejeitados como requisição inválida. Sem filtro de origem, o endpoint agrega todas as origens da loja autorizada.

## Receita e status

O universo é o conjunto de pedidos criados no tenant/período/origem filtrados. `totalOrders` conta esses pedidos. Cada pedido entra em uma única categoria:

| Categoria | Regra | Valor |
| --- | --- | --- |
| Paga | `PAID_SANDBOX` ou `PAID_STRIPE`, sem cancelamento | Soma de `totalCents` em `paidCents`; também compõe `byMethod`, `bySource` e `orderCount`. |
| Pendente | `PENDING` ou `PENDING_STRIPE`, sem cancelamento | `pendingCents` e `pendingCount`; nunca compõe receita paga. |
| Reembolsada | `REFUNDED`, sem cancelamento | Reembolso integral registrado em `refundedCents` e `refundedCount`; não é receita paga. |
| Reembolso pendente | `REFUND_PENDING`, sem cancelamento | `refundPendingCents` e `refundPendingCount`, separado de pagamento confirmado e de reembolso integral. |
| Cancelada | `ChatOrder.status = CANCELADO`, `CANCELLED` ou `CANCELED` | `cancelledCents` e `cancelledCount`, com prioridade sobre o status de pagamento. |

Status desconhecido conta em `totalOrders`, mas não é presumido pago. O esquema atual não persiste montante exato de reembolso parcial; `REFUND_PENDING` reporta o valor total do pedido separadamente, sem afirmar que esse total foi reembolsado.

## Conversão e abandono de checkout

O universo são sessões de checkout criadas no tenant/período/origem selecionados. `completed` é convertido; `canceled` é contado em `cancelled` e `expired` em `expired`; ambos ficam fora do denominador. As demais sessões estão abertas enquanto a diferença `now - updatedAt` for menor que a janela; após atingir ou ultrapassar a janela são abandonadas.

- `denominator = open + abandoned + converted`.
- `conversionRate = converted / denominator`.
- `abandonmentRate = abandoned / denominator`.
- Se o denominador for zero, ambas as taxas são `null` (sem observação), nunca `0%`.
- `abandonedCents` soma o `totalCents` somente das sessões abandonadas; não é receita perdida comprovada.
- Janela atual do dashboard: 60 minutos. A função recebe o instante `now` e a janela explicitamente, facilitando reprodução e testes.

## Dataset sintético e reconciliação manual

Fixtures completas e executáveis estão em `tests/metricas.test.ts`. Para `loja-a`, intervalo `[2026-11-01T00:00:00Z, 2026-11-03T00:00:00Z)` e origem `demo`, os pedidos incluem:

| Status | Valor (centavos) | Resultado |
| --- | ---: | --- |
| `PAID_STRIPE` | 1.500 | Receita paga |
| `PENDING_STRIPE` | 800 | Pendente, excluído de receita paga |
| `REFUNDED` | 400 | Reembolsado |
| `REFUND_PENDING` | 250 | Reembolso pendente |
| `PAID_SANDBOX` + pedido `CANCELADO` | 300 | Cancelado, excluído de receita paga |
| **Totais esperados** | **3.250** | Paga 1.500; pendente 800; reembolsada 400; reembolso pendente 250; cancelada 300 |

Uma compra paga de 600 centavos exatamente no limite `to`, uma compra de origem `shopify` e uma compra de `loja-b` não entram nessa consulta. Para o mesmo filtro, há três sessões elegíveis: uma concluída, uma abandonada de 2.000 centavos e uma aberta. Duas sessões terminais (uma cancelada e uma expirada) não integram o denominador. Portanto: conversão `1/3`, abandono `1/3`, denominador `3`, valor associado ao abandono `2.000`.

## Resposta do dashboard

`revenue` inclui tenant, período, origem, total de pedidos, valores e contagens por status, além das somas pagas por método/origem. `carts` inclui abertas, abandonadas, convertidas, canceladas, expiradas, denominador, taxas (`null` sem amostra), valor associado ao abandono e janela em milissegundos. Os relatórios carregam o contexto dos filtros aplicados para que o consumidor não confunda escopo.

Validar a lógica reproduzível com:

```powershell
node --import tsx --test tests/metricas.test.ts
```
