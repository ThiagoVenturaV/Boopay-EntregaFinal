# Curso Boopay — Do Produto à Operação em Produção

Este guia em formato de curso apresenta, módulo a módulo, como o **Boopay** funciona de ponta a ponta — da landing page multilíngue e da conversa de compra em `/app` (com CEP automático, cofre de dados e pagamento completo no chat) até busca híbrida com IA, WebMCP/`llms.txt`, catálogo WooCommerce/Shopify/VTEX, autenticação e operação em produção (Vercel + VPS + Neon PostgreSQL).

## Trilha de Módulos

| Módulo | Tema | Principais arquivos |
| --- | --- | --- |
| [Módulo 01](modulo-01-visao-produto-e-landing.md) | Visão do produto, Landing Page (`/`), i18n (`PT/EN/ES`) e Footer | `web/app/page.tsx`, `web/app/landing/*`, `web/app/i18n/*` |
| [Módulo 02](modulo-02-chat-e-vitrine-conversacional.md) | Chat de compra (`/app`), CEP automático, cofre e pagamentos no chat | `web/app/app/*` (`storefront-view.tsx`, `delivery-quote.tsx`, `order-confirmation.tsx`) |
| [Módulo 03](modulo-03-busca-hibrida-ia-e-graphrag.md) | Busca híbrida (`pg_trgm` + `pgvector`), Reranker, GraphRAG, Groq e WebMCP | `src/ai/*`, `src/chat/*`, `web/app/webmcp/*` |
| [Módulo 04](modulo-04-catalogo-woocommerce-e-checkout-acp-ucp.md) | Catálogo (128 SKUs), conectores e checkout ACP/UCP | `src/connectors/*`, `src/checkout/*`, `src/commerce/storefront-order.ts` |
| [Módulo 05](modulo-05-autenticacao-seguranca-e-portais.md) | Autenticação (`/cadastro`, `/shops`, `/admin`, `/demo`) e segurança | `src/http/buyer-auth-routes.ts`, `src/http/portal-auth-routes.ts` |
| [Módulo 06](modulo-06-infraestrutura-deploy-e-operacao.md) | Infraestrutura (VPS, Neon, Vercel), `receive-release` e verificação | `ops/vps/`, `web/next.config.ts`, `.github/workflows/` |

## Pré-requisitos para acompanhar

- Node.js 22+ e npm (`npm ci --ignore-scripts` na raiz e `npm --prefix web ci`).
- Banco PostgreSQL/Neon com extensões `pg_trgm`, `unaccent` e `vector` (`pgvector`).
- Variáveis configuradas conforme `.env.example`.

## Mapa rápido de rotas

- `/` (PT-BR), `/en` (EN), `/es` (ES) — Landing page institucional + planos Stripe (`#entrar`) + `hreflang`.
- `/app` (`/en/app`, `/es/app`) — Vitrine conversacional de compras (texto, voz, CEP, cofre e pagamentos).
- `/cadastro` (`/en/cadastro`, `/es/cadastro`) — Conta de comprador (Firebase Authentication).
- `/shops` — Portal do lojista (Google OIDC + `OperatorGrant`).
- `/admin` — Portal interno de operação Boopay.
- `/llms.txt`, `/.well-known/webmcp.json`, `/robots.txt`, `/sitemap.xml` — Descoberta para IA e SEO.
- `/demo/app`, `/demo/shops`, `/demo/admin` — Ambiente de demonstração com login demo.
