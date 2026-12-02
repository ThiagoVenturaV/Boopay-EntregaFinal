# Histórico e agregações no BigQuery

## Contexto e integração

`src/analytics/bigquery.ts` exporta a definição do esquema, carga incremental, leitura agregada e sincronização de uma integração. A fonte é `StoreEvent`; `Integration.tenantId` fornece o tenant, sem confiar em tenant informado no evento ou na consulta. `syncIntegrationEvents` lê uma página ordenada por `receivedAt` e `eventId`, usa o checkpoint no BigQuery e devolve no máximo 5.000 registos por chamada. O chamador deve repetir a sincronização até `loaded` e `invalid` serem ambos zero.

O módulo recebe um adaptador pequeno com a interface `BigQueryClient.query`, que delega a operação parametrizada ao cliente oficial do BigQuery. O chamador configura o cliente/autenticação Google e chama `ensureBigQuerySchema` uma vez antes das cargas. Não há credenciais ou cliente cloud globais no servidor. A sincronização é uma operação explícita de worker; não há endpoint HTTP nem agendamento automático neste escopo. A API atual continua a autenticar a ingestão e gravar a fonte de verdade em `StoreEvent`.

## Dataset e tabelas

`BigQueryConfig` define `projectId` (opcional) e `datasetId`. Os identificadores são validados antes de compor referências SQL; valores de tenant, origem, período e eventos são sempre parâmetros.

| Tabela | Campos principais | Partição e clustering |
| --- | --- | --- |
| `events` | `tenant_id`, `source_id` (ID da integração), `event_id`, `kind`, `session_hash`, `product_id`, `event_at`, `ingested_at`, `payload_hash` | Por `DATE(event_at)`; `tenant_id`, `source_id` |
| `invalid_events` | tenant/origem, `invalid_id`, `batch_id`, posição, motivo, hash SHA-256 da projeção segura e registo projetado | Por `DATE(ingested_at)`; `tenant_id`, `source_id` |
| `sync_checkpoints` | tenant/origem e último par `last_received_at`, `last_event_id` | Clustering por `tenant_id`, `source_id` |

`event_at` deriva de `StoreEvent.occurredAt`; `ingested_at`, de `StoreEvent.receivedAt`. O ID de evento é único por origem (`source_id`, `event_id`), correspondente à identidade `integrationId_eventId` já usada na persistência. A relação da integração fornece o tenant e a origem. Registos inválidos incluem apenas os campos permitidos pela projeção; `projection_sha256` permite comparar essa projeção sem persistir campos arbitrários potencialmente pessoais.

## Incrementalidade, idempotência e inválidos

`sync_checkpoints` guarda um cursor composto por `receivedAt` e `eventId`. A próxima página usa ordenação lexicográfica pelo mesmo par, evitando omissões quando vários eventos partilham o horário de ingestão. Depois de obter a página, a carga executa, numa transação BigQuery:

1. `MERGE` dos eventos por `(source_id, event_id)`, sem atualizar um evento já aceite;
2. `MERGE` dos inválidos por `(source_id, invalid_id)`;
3. avanço monotónico do checkpoint.

Assim, repetir uma página não duplica eventos, inválidos nem indicadores. Uma falha na transação não avança o checkpoint; um erro de BigQuery é propagado ao worker e não deve ser tratado como sucesso. O worker deve configurar alertas/retries e impedir que uma falha se torne silenciosa. O hash e o motivo identificam inválidos; motivos possíveis incluem ID, tipo, hash e horários inválidos. Os valores arbitrários não são escritos na tabela de rejeições.

O cursor avança após a página inteira ter sido processada, incluindo registos rejeitados, pois estes ficam rastreáveis em `invalid_events`. Se for necessário corrigir um inválido, publique-o como novo evento corrigido com identidade de origem própria; não apague a trilha de rejeição.

## Consultas e isolamento

`getEventAggregates` recebe obrigatoriamente `tenantId`, `sourceId`, `startAt` e `endAt`. O intervalo é semiaberto `[startAt, endAt)`, validado antes da consulta e filtrado com parâmetros SQL. A consulta também exige igualdade simultânea de `tenant_id` e `source_id`, retornando contagens de eventos e sessões distintas por tipo. A partição temporal reduz leitura; clustering favorece os filtros por tenant/origem.

O chamador deve derivar tenant e origem de um contexto autenticado ou da integração persistida, nunca de parâmetros arbitrários do utilizador. A função aplica o escopo que recebe, mas não substitui a autorização da API. A consulta não oferece um caminho sem filtro de tenant/origem.

## Operação e validação

O teste comportamental `tests/bigquery.test.ts` usa um cliente em memória para validar `MERGE`, checkpoint, trilha de inválidos e escopo das consultas. Ele não comprova credenciais, permissões, criação do dataset, SQL executado no serviço nem carga real em BigQuery. Para homologar, configure um projeto/dataset autorizados, execute `ensureBigQuerySchema`, sincronize uma integração sintética, repita a página e confira os totais e rejeições no BigQuery. Limite o acesso e retenção de `invalid_events`, mesmo com sua projeção de campos limitada.

Não foram alterados `routes.ts` nem `schema.prisma`: a origem já persiste evento, tenant pela relação da integração e os dois horários; o checkpoint analítico pertence ao destino e é atualizado atomicamente com as tabelas analíticas.
