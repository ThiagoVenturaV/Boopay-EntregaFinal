# Recuperação de catálogo (RB-044)

## Modelo
- `boopay-local-v1`: embedding determinístico em 64 dimensões a partir de SKU/nome/tipo/preço.
- Persistência: tabela `CatalogEmbedding` (Postgres), campo `vectorJson`.
- Sem dependência de pgvector ou API externa nesta fatia.

## Ciclo de vida
1. `/v1/admin/catalog/sync` upsert/delete de `CatalogItem` também indexa/marca `CatalogEmbedding`.
2. `/v1/catalog/search` (assinado pela integração) embute a query, compara cosine e devolve candidatos elegíveis da mesma integração/tenant.
3. Itens `deleted` ou sem preço válido não entram no resultado.

## Limites
Sandbox/MVP. Para produção com catálogo grande, avaliar índice vetorial dedicado e provedor de embeddings configurável sem mudar a chave `(integrationId, sourceId, model)`.
