# Arquitetura do Boopay

> **Estado:** Produto finalizado da Residência Tecnológica (atualizado em **26/11/2026**).  
> O [guia de segurança e piloto](piloto-seguranca.md) detalha permissões, isolamento por loja e critérios de homologação; o [guia da VPS](deploy-vps.md) documenta a operação em produção.

## Visão geral em produção

```mermaid
flowchart LR
    USER[Comprador / Lojista] --> VERCEL["Vercel Next.js (web/)"]
    VERCEL -->|rewrite /api/* e /health| NGINX["VPS Nginx TLS + Docker (boopay-api)"]
    NGINX --> DB["Neon PostgreSQL (Prisma + pgvector + pg_trgm)"]
    NGINX --> GROQ["Groq API (qwen/qwen3.8-27b) + Laya"]
    NGINX --> AUTH["Firebase Auth (compradores) + Google OIDC (portais)"]
    NGINX --> WC["Plugin WooCommerce v1"]
    NGINX --> SH["Conector Shopify"]
    NGINX --> VT["Conector VTEX"]
    NGINX --> CEP["ViaCEP (/api/cep/:cep)"]
```

| Camada / Componente | Onde vive | Responsabilidade e estado atual |
| --- | --- | --- |
| **Frontend & Vitrine (`web/`)** | `web/app/` (Next.js 16) | Landing (`/`), chat/vitrine conversacional (`/app`), conta do comprador (`/cadastro`), portais (`/shops`, `/admin`, `/dashboard`, `/perfil`), demo (`/demo/*`) e rotas SEO i18n (`PT-BR`, `/en/*`, `/es/*`). |
| **API Fastify** | `src/app.ts`, `src/http/` | Validação Zod, autenticação, limites de payload, busca híbrida, chat conversacional, cofre de dados, checkout ACP/UCP e OpenAPI (`/api/docs`). |
| **Persistência transacional** | `prisma/schema.prisma`, Neon PostgreSQL | 34 migrations aplicadas em PostgreSQL com `pgvector` e `pg_trgm` para catálogo, cotações, pedidos, sessões, playbooks e eventos. |
| **Camada de IA & Busca híbrida** | `src/chat/`, `src/commerce/discovery.ts`, `src/ai/laya-client.ts` | Groq (`qwen/qwen3.8-27b`) para intenção/narração, busca híbrida BM25 (`ts_rank_cd`) + `pg_trgm` + `pgvector` (embeddings híbridos + RRF), cliente fail-open Laya e 128 fotos exclusivas em `web/public/products/`. |
| **Checkout Core & Pagamentos** | `src/checkout/`, `src/commerce/storefront-order.ts`, `src/payments/stripe.ts` | Cotações com hash (`quoteHash`), autopreenchimento de CEP (`/api/cep/:cep`), cofre de dados em 3 etapas, seletor de pagamentos no chat (Pix, Cartão até 12x, Apple Pay, Google Pay e Transferência via `/api/storefront/payments/methods`), além de Stripe em sandbox no `/demo`. |
| **Adaptadores ACP / UCP** | `src/commerce/protocol-checkout.ts`, `src/http/ucp-checkout-routes.ts` | Traduzem contratos externos ACP e UCP para o mesmo core comercial sem duplicar regras. |
| **Plugin WooCommerce v1** | `plugin/boopay/` | Sincronização de catálogo, criação de pedidos nativos e webhooks assinados (`WooCommerce 10.2+`, `PHP 8.3+`). |
| **Conectores Shopify & VTEX** | `src/connectors/shopify/`, `src/connectors/vtex/` | Ingestão de ofertas por loja, cotação de frete e fluxo de checkout/pedidos com isolamento por tenant. |
| **Identidade & Portais** | `src/http/buyer-auth-routes.ts`, `src/http/portal-auth-routes.ts` | Compradores autenticados via Firebase (`email/senha` verificados + Google) com cookie `HttpOnly` de 5 dias; lojistas (`/shops`) e operação (`/admin`) via Google OIDC. |

## Fontes de verdade

| Dado | Autoridade | Cópia / garantia |
| --- | --- | --- |
| Produto, variante e estoque | Plataforma da loja | Snapshot sincronizado no PostgreSQL Boopay para busca com ID de origem e revisão. |
| Preço, frete e total | Cotação autoritativa da loja | Core grava revisão e `quoteHash` SHA-256 do resumo confirmado pelo comprador. |
| Confirmação | Ação explícita do comprador vinculada ao cofre | Texto do LLM nunca substitui autorização do comprador. |
| Dados pessoais do comprador | Cofre temporário assinado (`/vault`) | Dados ficam fora do histórico de mensagens e expiram com a cotação. |
| Pedido e status | Registro comercial da loja + vínculo Boopay | Referência persistida antes do efeito; atualização via consulta direta e webhooks assinados. |
| Playbook de vendas | Cadastro publicado em `/shops` / `/operator` | Respostas versionadas e isoladas por loja (`tenantId`). |

## Principais interfaces da API

O [contrato plugin–API](contratos/plugin-v1.md) define payloads, assinaturas HMAC e limites de integração.

| Rota | Uso |
| --- | --- |
| `GET /health` | Liveness público (`{"status":"ok","api":"Boopay API"}`). |
| `GET /api/docs` | Documentação interativa Swagger / OpenAPI (`/api/docs/json`). |
| `POST /api/storefront/chat/turn` | Turno conversacional do `/app` com seleção de ferramentas e busca híbrida. |
| `GET /api/cep/:cep` | Consulta de endereço (ViaCEP + fallback) para autopreenchimento de frete e cofre. |
| `GET /api/storefront/payments/methods` | Lista meios de pagamento suportados no chat e indica se Stripe está ativo. |
| `POST /api/storefront/quotes/:id/vault` e `/order` | Proteção temporária dos dados do comprador e registro do pedido com forma de pagamento. |
| `GET/POST/DELETE /api/buyers/session` | Sessão do comprador via Firebase Authentication (retornando `email` e `name`). |
| `POST /v1/admin/connection-codes`, `/v1/integrations/connect`, `/v1/admin/catalog/sync`, `/v1/events` | Fluxo autenticado de conexão, catálogo e eventos do plugin WooCommerce. |

## Decisões e segurança

1. **Um core comercial único:** chat, ACP, UCP e portais compartilham as mesmas regras de cotação, hash e confirmação.
2. **Rewrite same-origin na Vercel:** o browser chama `/api/*` e `/health` na própria origem (`boopay.vercel.app`), evitando CORS aberto e exposição direta da VPS.
3. **Isolamento por loja e sessão:** sessões de comprador, operadores e administradores usam cookies/tokens separados e escopados por `integrationId` / `tenantId`.
4. **CSP e COOP em produção:** `web/next.config.ts` aplica `Content-Security-Policy` em `/app` (e `/en/app`, `/es/app`) e `Cross-Origin-Opener-Policy: same-origin-allow-popups` em `/cadastro` para popups Google.
