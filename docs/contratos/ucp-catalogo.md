# Catálogo externo UCP

O piloto usa o contrato REST de catálogo da revisão `2026-04-08`. O perfil do domínio provisionado anuncia busca (`dev.ucp.shopping.catalog.search`) e consulta por identificador (`dev.ucp.shopping.catalog.lookup`). A busca retorna produtos publicados em BRL e a variante mais relevante de cada produto. Ela aceita termo de catálogo, faixa de preço em BRL e cursor de paginação. [Catálogo REST](https://ucp.dev/2026-04-08/specification/catalog/rest/) · [Busca](https://ucp.dev/2026-04-08/specification/catalog/search/)

A consulta em lote recebe até 20 IDs de produtos ou variantes devolvidos pela busca. A resposta agrupa os resultados por produto e informa em `inputs` quais IDs resolveram cada variante. O detalhe recebe um ID e pode refinar as opções escolhidas. Ele informa quais combinações existem e quais têm estoque no catálogo sincronizado. Se o ID apontar para uma variante, as opções dela prevalecem. Quando o ID da variante contém uma revisão anterior, a consulta devolve a revisão publicada mais recente para a mesma variante. [Consulta UCP](https://ucp.dev/2026-04-08/specification/catalog/lookup/)

## Provisionamento por loja

Configure `BOOPAY_UCP_CATALOG_STORES` no backend como uma lista JSON. Cada item contém a origem HTTPS da loja, o ID interno do lojista e as plataformas autorizadas. Em produção, publique `/.well-known/ucp`, `/ucp/catalog/search`, `/ucp/catalog/lookup` e `/ucp/catalog/product` no domínio provisionado e preserve o cabeçalho `Host` no proxy. A origem publicada é lida da configuração. O backend ignora `X-Forwarded-Host` na seleção da loja.

```json
[
  {
    "origin": "https://catalogo.loja.example",
    "merchantId": 42,
    "platforms": [{
      "url": "https://plataforma.example/perfil-ucp.json",
      "bearerSha256": "<hash SHA-256 hexadecimal de um token aleatório exclusivo>",
      "validUntil": "<vencimento do perfil verificado em ISO UTC>",
      "profile": {
        "ucp": {
          "version": "2026-04-08",
          "services": {},
          "payment_handlers": {},
          "capabilities": {
            "dev.ucp.shopping.catalog.search": [{ "version": "2026-04-08" }],
            "dev.ucp.shopping.catalog.lookup": [{ "version": "2026-04-08" }]
          }
        }
      }
    }]
  }
]
```

Provisione o documento do perfil obtido da plataforma autorizada. Renove a cópia antes do vencimento. A requisição deve enviar o token em `Authorization: Bearer …` e a URI do perfil em `UCP-Agent: profile="…"`. A busca valida a credencial, a revisão e a capacidade contra a cópia provisionada. A URI recebida serve apenas para identificar essa cópia. O servidor não a acessa. [Negociação UCP](https://ucp.dev/2026-04-08/specification/overview/#negotiation-protocol)

## Verificação

1. Leia `GET /.well-known/ucp` no domínio provisionado e confira a origem anunciada e as capacidades de catálogo.
2. Envie `POST /ucp/catalog/search` com os dois cabeçalhos e um termo conhecido. Confira o produto publicado, o preço em centavos e o indicador de disponibilidade.
3. Repita a busca no domínio de outro lojista com o mesmo token. A API recusa o acesso. Verifique também que o cursor é válido somente para os critérios e a plataforma daquela busca.
4. Use os IDs retornados na busca em `POST /ucp/catalog/lookup` com `{ "ids": ["<id>"] }` e `POST /ucp/catalog/product` com `{ "id": "<id>" }`. Confira a correlação, as opções e a disponibilidade de cada variante. IDs sem acesso ou fora de publicação retornam resultados vazios no lote e `ucp.status: "error"` no detalhe.

A integração foi exercitada localmente com perfis e catálogos sintéticos. O filtro publicado neste piloto é a faixa de preço em BRL.

## Prévia de sessões de checkout

Para uma homologação controlada, acrescente ao objeto do domínio a propriedade `"checkout": { "termsUrl": "<URL HTTPS dos termos>", "privacyUrl": "<URL HTTPS da política>" }`. No objeto da plataforma, configure `checkoutApiKeySha256` com o hash SHA-256 hexadecimal de uma chave aleatória exclusiva. Provisione a capacidade `dev.ucp.shopping.checkout` da revisão `2026-04-08` na cópia verificada do perfil daquela plataforma. Aplique a migração `20261124060000_storefront_checkout_replay` antes de ativar a prévia.

Cada chamada usa `UCP-Agent` e a chave exclusiva em `X-API-Key`. Use `POST /ucp/checkout-sessions` com uma `Idempotency-Key` por abertura e com `line_items` no formato `{ "item": { "id": "<ID da variante>" }, "quantity": 1 }`. A API revalida publicação, versão, estoque e preço da loja. A resposta contém o subtotal e a situação `incomplete`. Consulte a sessão em `GET /ucp/checkout-sessions/:id` e cancele em `POST /ucp/checkout-sessions/:id/cancel`. A sessão pertence à loja, ao domínio e à plataforma que a criou.

A abertura recebe apenas os itens. Ela publica o subtotal e os links legais da loja, com validade de 15 minutos para o rascunho. O perfil público segue anunciando busca e consulta de catálogo. Pagamento, conclusão do pedido pelo canal e homologação externa seguem pendentes. [UCP Checkout REST](https://ucp.dev/2026-04-08/specification/checkout-rest/)

### Cotação e seleção de entrega

Aplique `20261124070000_ucp_checkout_delivery` e inclua `dev.ucp.shopping.fulfillment` da revisão `2026-04-08` no perfil provisionado da plataforma. Para usar cotações com vários pacotes, configure `supports_multi_group: true` nessa capacidade do perfil. A prévia usa os conectores WooCommerce, Shopify e VTEX habilitados na loja.

Envie `PUT /ucp/checkout-sessions/:id` com os mesmos `line_items` e um método `shipping` em `fulfillment.methods`. Informe `postal_code`, `address_country: "BR"` e, para Shopify e WooCommerce, `address_region` e `address_locality` na primeira entrada de `destinations`. Para selecionar o frete, envie `selected_destination_id: "destination"` e um `selected_option_id` por grupo retornado. O Boopay revalida as opções com o lojista e inclui o frete e o total em centavos na resposta.

A consulta da sessão retorna a última seleção. O contexto do destino fica criptografado e é removido do rascunho no cancelamento. A API de cotação recebe apenas CEP, estado e cidade. Nome, CPF, e-mail, rua e número ficam fora dessa etapa. Use `Idempotency-Key` se precisar repetir uma atualização com segurança. O checkout continua em `incomplete` depois da escolha do frete. [Extensão de entrega UCP](https://ucp.dev/2026-04-08/specification/fulfillment/)
