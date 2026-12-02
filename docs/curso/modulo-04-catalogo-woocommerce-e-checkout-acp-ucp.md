# Módulo 04 — Catálogo, Conectores e Checkout ACP/UCP

## Objetivo
Entender como os produtos das lojas chegam ao Boopay, como o catálogo da `Casa Boopay` está estruturado e como o checkout fecha com segurança dentro da conversa.

---

## 1. Catálogo `Casa Boopay` (128 SKUs)

- A loja demo real roda em WooCommerce na VPS (`boopay-woo-wp`) com 128 produtos publicados em `BRL`, sincronizados para `CatalogItem` e `Offer` no Neon PostgreSQL.
- Todos os **128 SKUs** possuem foto de estúdio exclusiva em `web/public/products/` (`512×512 .webp` / `.png`), servida via `https://boopay.vercel.app/products/<sku>.webp` e vinculada a `CatalogItem.snapshot.images`.

## 2. Conectores (`src/connectors/`) e Playbook

- **WooCommerce:** plugin em `plugin/boopay/` envia atualizações de catálogo e eventos/pedidos com assinatura HMAC.
- **Shopify e VTEX:** adaptadores específicos para leitura de catálogo, cálculo de frete e criação de pedido/checkout.
- **Playbook de atendimento:** cada lojista define orientações de venda e políticas de troca/frete em `/shops` que o assistente consulta ao responder perguntas sobre um produto (`OfferQuestion`).

## 3. Cotação (`quoteHash`), Cofre e Pagamento no Chat (`src/commerce/storefront-order.ts`)

- Ao revisar a sacola (`POST /api/storefront/quotes`), o backend (`src/checkout/checkout-service.ts`) recalcula valores e estoque junto à loja e gera um `quoteHash` (SHA-256 truncado para 24 hex).
- A confirmação exige `confirmation: true`, `vaultToken` válido (cifrado em AES-256-GCM) e `expectedTotalCents` exato; se preço, frete ou estoque mudar no meio do caminho, a API retorna `409`.
- `POST /api/storefront/quotes/:id/order` aceita `paymentMethod` (`pix`, `card`, `apple_pay`, `google_pay`, `bacs`) e `installments` opcionais, registrando a opção escolhida na nota do pedido WooCommerce (`customer_note`), enquanto `GET /api/storefront/payments/methods` informa as opções disponíveis sem tirar o comprador da conversa.
- A revisão conversacional suporta os adaptadores **ACP** e **UCP**, mantendo o redirecionamento externo (`externalCheckoutAvailable`) restrito apenas às lojas que optarem por ele.

> **Próximo módulo:** [Módulo 05 — Autenticação, Segurança e Portais](modulo-05-autenticacao-seguranca-e-portais.md)
