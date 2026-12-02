# Boopay

> **Produto finalizado — Residência Tecnológica (Squad 45 · KeyCore Tech Hub)**  
> Checkout conversacional com IA que leva o comprador da descoberta à confirmação do pedido e acompanhamento de entrega na mesma conversa, conectado às lojas reais via **WooCommerce**, **Shopify**, **VTEX** e protocolos **ACP/UCP**.

- **Produção (Web):** [https://boopay.vercel.app](https://boopay.vercel.app) ([EN](https://boopay.vercel.app/en) · [ES](https://boopay.vercel.app/es))
- **Vitrine conversacional:** [`/app`](https://boopay.vercel.app/app) ([EN](https://boopay.vercel.app/en/app) · [ES](https://boopay.vercel.app/es/app))
- **Cadastro / Conta do comprador:** [`/cadastro`](https://boopay.vercel.app/cadastro) ([EN](https://boopay.vercel.app/en/cadastro) · [ES](https://boopay.vercel.app/es/cadastro))
- **Portais:** [`/shops`](https://boopay.vercel.app/shops) (lojista) · [`/admin`](https://boopay.vercel.app/admin) (operação Boopay)
- **API & OpenAPI (Swagger):** [`/api/docs`](https://boopay.vercel.app/api/docs) · [`/health`](https://boopay.vercel.app/health)
- **Quadro do projeto:** [KeyCoreSH/projects/7](https://github.com/orgs/KeyCoreSH/projects/7)

---

## Principais funcionalidades entregues

- **Descoberta conversacional & voz (`/app`):** chat com IA (Groq / `qwen/qwen3.8-27b`), histórico cronológico completo, sugestão interativa, ditado por microfone e modo mãos livres via Web Speech API + `speechSynthesis`.
- **Busca híbrida + catálogo visual:** combinação BM25 (`ts_rank_cd`), `pg_trgm`, `pgvector` (embeddings híbridos + RRF), cliente Laya e **128 fotos exclusivas** de produtos em `.webp`/`.png` no catálogo da loja.
- **Frete, cofre de dados e pagamento completo no chat:**
  - Cotação de frete com **autopreenchimento automático de CEP** (`/api/cep/:cep` via ViaCEP), mantendo todos os campos editáveis.
  - **Cofre de dados do comprador** em 3 etapas fora do histórico de mensagens, com token temporário assinado.
  - **Seletor inteligente de pagamentos na conversa:** **Pix** (QR Code + Copia e Cola), **Cartão** (Visa/Mastercard até 12x), **Apple Pay**, **Google Pay** e **Transferência bancária**, sem tirar o comprador do chat.
  - **Acompanhamento de pedidos:** botão *"Atualizar status"* com retorno em tempo real e consulta por mensagem (*"Acompanhar pedido"*).
- **SEO & Multilíngue (`PT-BR / EN / ES`):** rotas prefixadas (`/`, `/en`, `/es`, `/app`, `/en/app`, `/es/app`, `/cadastro`, `/en/cadastro`, `/es/cadastro`), detecção por `Accept-Language`, seletor `PT | EN | ES` e tags `canonical` + `hreflang`.
- **Autenticação & Segurança:**
  - Compradores em `/cadastro` via **Firebase Authentication** (e-mail/senha verificados + login com Google) trocados por cookie `HttpOnly` de 5 dias, exibindo o nome do usuário logado na interface.
  - Lojistas (`/shops`) e operação (`/admin`) via **Google OIDC** com isolamento por integração/tenant.
- **Playbooks de atendimento e integrações:** treinamento publicado por loja (`/shops` e `/operator`), **Plugin WooCommerce v1** com pedidos e webhooks assinados (`plugin/boopay/`), conectores **Shopify** e **VTEX** e adaptadores **ACP/UCP**.

---

## Frentes do repositório

| Frente | Onde vive | Descrição |
| --- | --- | --- |
| Vitrine & Landing (Next.js) | `web/` | Landing page (`/`), chat conversacional (`/app`), conta do comprador (`/cadastro`), portais (`/shops`, `/admin`, `/dashboard`, `/perfil`) e i18n (`PT-BR / EN / ES`). |
| Demonstração Sandbox | `web/app/demo/` | Catálogo sintético e checkout demo (`/demo/app`, `/demo/shops`, `/demo/admin`) com Stripe em modo de teste. |
| API & Motor Conversacional | `src/` | Fastify + TypeScript + Prisma (`src/server.ts`), busca híbrida (`src/commerce/discovery.ts`), IA (`src/chat/`), cofre/pedidos (`src/commerce/storefront-order.ts`) e auth. |
| Plugin WooCommerce | `plugin/boopay/` | Sincronização de catálogo, assinatura de requisições, webhooks de status e suporte ao checkout nativo (`WooCommerce 10.2+`, `PHP 8.3+`). |
| Banco & Migrações | `prisma/` | Schema PostgreSQL + Neon (`pgvector` / `pg_trgm`) gerenciado via Prisma. |
| Documentação | `docs/` | Arquitetura, manuais, RFCs, guias de operação e evidências da residência. |

---

## Arquitetura de produção

```text
Browser ──► Vercel (Next.js em web/)
              │  rewrite same-origin: /api/* e /health
              ▼
            VPS (nginx TLS → 127.0.0.1:3333 Docker boopay-api)
              │
              ├──► Neon PostgreSQL (DATABASE_URL pooled / DIRECT_URL migrate)
              ├──► Groq API (qwen/qwen3.8-27b)
              ├──► Firebase Authentication (compradores) + Google OIDC (portais)
              └──► Lojas conectadas (WooCommerce / Shopify / VTEX)
```

| Camada | Host / Configuração | Observações |
| --- | --- | --- |
| **Frontend (`web/`)** | Vercel (`Root Directory = web`) | Requer `BOOPAY_API_URL` apontando para a origem HTTPS da API na VPS. |
| **Backend (`src/`)** | VPS Docker (`108.174.146.26`) via nginx | Deploy automatizado via `/opt/boopay/infra/receive-release` (ver [guia da VPS](docs/deploy-vps.md)). |
| **Banco de dados** | Neon PostgreSQL | `DATABASE_URL` (`-pooler`) no runtime e `DIRECT_URL` para `prisma migrate`. |

---

## Documentação

- **Visão e escopo:** [Visão do produto](docs/visao-produto.md) · [Arquitetura](docs/arquitetura.md) · [Backlog (85 tarefas)](docs/backlog.md) · [Definition of Done](docs/definition-of-done.md)
- **Entrega Final — IA & Prompts:** [Integrações de IA e Engenharia de Prompt](docs/ai/integracoes-e-engenharia-de-prompt.md) · [Repositório de Prompts (Prompt Ops)](docs/prompt-ops/README.md) · [Prompts que Falharam](docs/prompt-ops/prompts-que-falharam.md)
- **Operação, segurança e plugin:** [Guia de homologação e piloto](docs/piloto-seguranca.md) · [Deploy na VPS](docs/deploy-vps.md) · [Índice do plugin WooCommerce](docs/entregas/INDICE-PLUGIN.md) · [Ambiente do plugin](docs/entregas/AMBIENTE-PLUGIN.md)
- **Protocolos & Conectores:** [Manual ACP](docs/manuais/RB-053.md) · [Manual UCP](docs/manuais/RB-054.md) · [Shopify](docs/connectors/shopify.md) · [VTEX](docs/connectors/vtex.md)
- **Retrospectiva:** [Contribuições e retrospectiva](docs/entregas/contribuicoes-retrospectiva.md)

---

## Como executar localmente

Requer **Node.js 22+**, **PostgreSQL** (local via `docker compose up -d postgres` ou Neon) e **PHP 8.3+** (opcional, para checks do plugin).

1. Copie `.env.example` para `.env` na raiz e preencha `DATABASE_URL`, `DIRECT_URL`, `BOOPAY_CREDENTIAL_KEY`, `BOOPAY_ADMIN_TOKEN` e `GROQ_API_KEY`.
2. Instale dependências e aplique migrações:

```bash
npm ci --ignore-scripts
npm --prefix web ci
npm run db:generate
npm run db:migrate
```

3. Suba a API e o frontend em dois terminais:

```bash
# Terminal 1 — API Fastify (http://127.0.0.1:3333)
node --env-file=.env --import tsx --watch src/server.ts

# Terminal 2 — Next.js (http://localhost:3000)
npm run dev:web
```

---

## Quality gates e testes

| Comando | Escopo |
| --- | --- |
| `npm run check:docs` | Valida todos os links relativos em `README.md`, `CONTRIBUTING.md` e `docs/`. |
| `npm test` | Executa a suíte de testes unitários e de integração Node em `tests/`. |
| `npm run check` | Regressão completa do backend + validações PHP/JS/docs. |
| `npm --prefix web run check:quality` | Typecheck (`tsc --noEmit`), build Next.js e Playwright (desktop + mobile + Axe WCAG). |
| `npm run test:e2e` | Sobe Fastify + PostgreSQL descartável + Next.js e testa `/app` fim a fim com ACP e UCP. |

---

<details>
<summary>Rotina de contribuição e referência do time (Git, branches e PRs)</summary>

Consulte o [guia de contribuição](CONTRIBUTING.md), o [acordo de trabalho](docs/acordo-trabalho.md), os [manuais das issues](docs/manuais/README.md) e o [modelo de entrega](docs/entregas/MODELO.md).

- Fluxo padrão: `issue → branch → implementação/docs → validação → PR → revisão → merge na main → Done`.
- Convenção de branches: `feat/...`, `fix/...`, `docs/...`.
- Nunca commitar arquivos `.env`, chaves privadas ou artefatos temporários de teste.

</details>
#   B o o p a y - E n t r e g a F i n a l  
 