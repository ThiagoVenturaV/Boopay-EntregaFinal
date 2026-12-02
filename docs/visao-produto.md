# Visão e objetivo do Boopay

Versão de planejamento original: 14/10/2026 · **Status final da Residência: 26/11/2026 (Produto finalizado e em produção).**

## Problema e usuários
Lojistas precisam disponibilizar catálogo e operações comerciais aos agentes de IA sem perder controle de preço, estoque, identidade, pedidos e resultados. Compradores precisam encontrar produtos, tirar dúvidas, cotar entrega e concluir a compra na mesma conversa, com transparência e confirmação explícita. Operadores autorizados precisam administrar lojas, playbooks e integrações com isolamento por tenant.

## Proposta de valor e Product Goal
Conectar lojas e agentes para transformar uma conversa em uma compra rastreável de ponta a ponta — da descoberta à confirmação do pedido e acompanhamento de entrega.

## Escopo entregue na Residência
- **Vitrine conversacional (`/app`):** busca híbrida (BM25 + `pg_trgm` + `pgvector` RRF + Laya), histórico cronológico completo, voz/ditado, 128 fotos exclusivas de produtos, cotação de frete com autopreenchimento de CEP, cofre de dados em 3 etapas, seletor completo de pagamentos no chat (Pix com QR/Copia e Cola, Cartão até 12x, Apple Pay, Google Pay e Transferência) e consulta de status do pedido.
- **Multilíngue e SEO:** rotas `PT-BR` na raiz, `/en/*` e `/es/*` com detecção por `Accept-Language`, seletor `PT | EN | ES` e tags `canonical` + `hreflang`.
- **Autenticação e Portais:** conta do comprador via Firebase (`/cadastro` com e-mail/senha + Google) e portais `/shops` e `/admin` via Google OIDC.
- **Integrações e Protocolos:** Plugin WooCommerce v1 assinado, conectores Shopify e VTEX, e adaptadores ACP/UCP.
- **Produção e Qualidade:** frontend na Vercel ([`boopay.vercel.app`](https://boopay.vercel.app)), API Fastify em Docker na VPS, PostgreSQL no Neon (34 migrations), testes unitários/integrados Node e suíte Playwright (desktop + mobile + Axe WCAG).

## Itens de evolução futura (Backlog pós-residência)
Os **8 itens** mantidos em `Backlog` no quadro [KeyCoreSH/projects/7](https://github.com/orgs/KeyCoreSH/projects/7) cobrem evolução futura fora do escopo da entrega da residência:
- **#21 (`RB-085`):** homologação e publicação em superfícies externas oficiais (ChatGPT / Gemini).
- **#160–#166 (`[Futuro]`):** suíte avançada de agentes para lojistas (perfil comercial, guidelines, preview rotulado, insights de descoberta e feeds Business Hub).

Toda entrega seguiu os critérios da [Definition of Done](definition-of-done.md) e do [backlog rastreável](backlog.md).
