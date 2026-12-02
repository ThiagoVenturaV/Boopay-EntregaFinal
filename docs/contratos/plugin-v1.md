# Contrato plugin–API v1

Autoria inicial das rotas de catálogo: Pedro Lucas. Complementação de contrato, isolamento, segurança e testes: Thiago Ventura. Revisão humana pendente.

## Transporte e identidade

HTTPS obrigatório, origem da API autorizada pelo operador no servidor WordPress. Sem redirecionamentos; timeout 10 s; corpo máximo 1 MiB. Nunca enviar credenciais em querystring. O código temporário vale 5 minutos, uma utilização e uma URL de loja. A API devolve credenciais somente no pareamento, com `Cache-Control: no-store`.

| Método e caminho | Corpo | Autorização |
| --- | --- | --- |
| POST /v1/admin/connection-codes | tenant_id, merchant_id inteiro positivo, store_url HTTPS | Bearer administrativo, servidor apenas |
| POST /v1/integrations/connect | code, store_url | Código de uso único |
| POST /v1/integrations/disconnect | {} | Bearer da integração |
| POST /v1/admin/catalog/sync | version:1, merchant_id, event_id UUID, items | Bearer + HMAC |
| POST /v1/events | version:1, event_id UUID, kind, session_hash, product_id opcional, occurred_at ISO UTC, consent:true | Bearer + HMAC |
| POST /v1/storefront/order-status | version:1, reference UUID, order_id inteiro, status, paid booleano, occurred_at ISO UTC, tracking opcional | Bearer + HMAC |
| POST /v1/integrations/health | {} ou php_version opcional no formato X.Y.Z | Bearer + HMAC |
| GET /health | — | Público; apenas liveness |

HMAC SHA256 hexadecimal minúsculo sobre seis linhas, sem LF final: `v1`, método maiúsculo, caminho, timestamp Unix em segundos, nonce, SHA256 hexadecimal dos bytes exatos do corpo. Cabeçalhos: `Authorization: Bearer …`, `X-Boopay-Tenant`, `X-Boopay-Integration`, `X-Boopay-Timestamp`, `X-Boopay-Nonce`, `X-Boopay-Signature`. Desvio máximo ±300 s; nonce novo de 16–128 caracteres por tentativa, retido por 601 s. Repetição de transporte: 409 `replayed_request`; retry usa nonce novo e conserva event_id/corpo.

## Catálogo

Esquema executável: [catalog-contract.ts](../../src/http/catalog-contract.ts). Até 50 produtos por lote; plugin envia 20. Identidade: integração + source_id (ID do produto pai WooCommerce). SKU pode ser vazio ou igual ao de outra loja. Revisão inteira monotônica por produto, gerada no WordPress; vence somente a revisão maior. Exclusão mantém tombstone. Variações formam snapshot completo do pai: a remoção da última variação resulta em `variations:[]`.

Upsert exige source_id, revision, sku, name, type (`simple`/`variable`), price string decimal não negativa, stock inteiro não negativo ou null para estoque não gerenciado, in_stock, url HTTPS, images (até 20 URLs HTTPS), variations (até 100). Cada variação: source_id, sku, price, stock, in_stock, attributes objeto string→string. Tipos externos, preços vazios e produtos acima dos limites são falhas explícitas; não truncar variações silenciosamente. Delete exige apenas action, source_id e revision.

`event_id` identifica o lote: mesmo ID/corpo retorna duplicate:true; mesmo ID/corpo diferente retorna 409 `event_id_conflict`. Recibo e produtos são gravados em uma transação; erro não confirma escrita parcial. Resposta: status success, duplicate, applied, ignored. Lote vazio é sucesso. Campos desconhecidos são rejeitados.

O upsert aceita `barcode` opcional como texto de 8 a 14 dígitos no produto e em cada variação. O plugin usa o identificador cadastrado no WooCommerce 9.1 ou superior e preserva zeros iniciais. Instale a versão da API que aceita o campo antes de atualizar o plugin. Os catálogos antigos continuam pesquisáveis pelo SKU e pelo nome. [Referência WooCommerce](https://woocommerce.github.io/code-reference/classes/WC-Product.html#method_get_global_unique_id)

## Eventos e diagnóstico

Tipos: view, add_to_cart, exit_intent. Tracking desligado por padrão. O WordPress obtém consentimento explícito antes de criar sessão; pseudônimo SHA256 com salt da loja. Não aceitar email, endereço, cartão, URL da página ou conteúdo livre. Deduplicação por integração + event_id, conflito se o corpo mudar. Saúde autenticada retorna catalog_count e last_event (ID, tipo e instante recebido), sem token ou pseudônimo.

Erros JSON `{error:codigo}`: 400 invalid_payload/invalid_request, 401 invalid_connection_code/invalid_credentials/invalid_signature/expired_signature, 403 integration_mismatch/merchant_mismatch, 409 replayed_request/event_id_conflict, 413 invalid_request, 500 internal_error. Não expor stack, corpo remoto ou segredo.

O diagnóstico manual e o WP-Cron diário enviam a versão do PHP para a integração autenticada. O Boopay mantém a última leitura e a compara com a referência de patches de 19/11/2026. Leituras com mais de três dias aparecem como vencidas no painel. Atualizações aplicadas pelo fornecedor podem manter o número da versão original, por isso o aviso pede confirmação à hospedagem. A versão fica restrita aos operadores da loja e ao diagnóstico autenticado do plugin. [Avisos do PHP](https://www.php.net/archive/2026.php)

## Status do pedido WooCommerce

O plugin publica eventos de pedidos por transferência com a referência que o checkout Boopay gravou em `customer_note`. O formato v1 inclui a referência, o ID WooCommerce, o status, o indicativo de pagamento e o instante do evento. Os estados suportados são `pending`, `on-hold`, `processing`, `completed`, `cancelled`, `failed` e `refunded`. O indicador `paid` vem da data de pagamento do pedido.

O formato v2 acrescenta `proof`, `total` em reais como string decimal e `currency: BRL`. O plugin guarda a prova do cabeçalho `X-Boopay-Order-Proof` nos metadados privados do pedido WooCommerce. A API guarda o hash e, quando o ID está ausente, exige a mesma integração, referência, prova e total da revisão. O primeiro vínculo por evento exige `on-hold` ou `processing`/`completed` com pagamento confirmado. Eventos v1 seguem atualizando pedidos com ID já vinculado. [Processamento da Store API](https://woocommerce.github.io/code-reference/files/woocommerce-src-storeapi-utilities-checkouttrait.html) · [Gateway de transferência](https://woocommerce.github.io/code-reference/files/woocommerce-includes-gateways-bacs-class-wc-gateway-bacs.html)

A API aplica eventos em ordem de ocorrência, ignora duplicatas e retorna `503 order_link_pending` se o checkout acabou de começar e o vínculo ainda está sendo gravado. A fila mantém o corpo na retentativa e assina de novo com um nonce novo. Mantenha a prova fora dos logs de HTTP e dos relatórios de QA. [Esquema e aplicação do evento](../../src/commerce/storefront-order-status.ts)

As duas versões aceitam `tracking`, uma lista de até 20 objetos com `number` e `company` (texto ou `null`). Uma lista vazia remove o rastreio publicado. Eventos sem o campo mantêm o rastreio salvo. A extensão WooCommerce Shipment Tracking fornece os dados ao plugin. Atualize a API e aplique a migração `20261124030000_storefront_delivery_tracking` antes de instalar o plugin atualizado. [WooCommerce Shipment Tracking](https://woocommerce.com/document/shipment-tracking/)

## Exemplos e comprovação

[fixtures sintéticas](../../tests/fixtures/catalog-v1.json), [testes de contrato](../../tests/contracts.test.ts), [ingestão](../../tests/ingestion.test.ts), [assinatura](../../tests/signed-request.test.ts). Os testes validam simples, variável, vazio, exclusão, repetição, ordem, remoção de variações, isolamento e payload inválido.

O formato parcial anteriormente existente na main não é um cliente compatível com este contrato completo: exige atualizar backend e plugin juntos pela sequência de PRs. A tabela Product legada é preservada, mas não é fonte de verdade dos novos envios.
