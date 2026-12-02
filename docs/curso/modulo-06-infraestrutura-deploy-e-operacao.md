# Módulo 06 — Infraestrutura, Deploy e Operação

## Objetivo
Entender onde cada peça do Boopay roda em produção e qual é o fluxo seguro de entrega contínua (PR → `main` → fork Vercel → VPS).

---

## 1. Topologia de produção

| Camada | Onde roda | Observações |
| --- | --- | --- |
| **Frontend (`web/`)** | Vercel (`https://boopay.vercel.app`) | Projeto conectado ao fork `ThiagoVenturaV/Boopayfull` (`main`) com **Root Directory = `web`**. Rewrites em `web/next.config.ts` encaminham `/api/*` e `/health` para `BOOPAY_API_URL`. |
| **API (`src/`)** | VPS `108.174.146.26` (`boopay-api-1`) | Fastify na porta `3333`, gerenciado por `/opt/boopay/infra/compose.yml` com env em `/etc/boopay/boopay-api.env` (`format: raw`). |
| **Classificador IA local** | VPS (`boopay-laya`, `127.0.0.1:8090`) | Roda em CPU com swap de 4 GB (`/swapfile`, `vm.swappiness=10`). |
| **Loja WooCommerce** | VPS (`boopay-woo-wp` + `boopay-woo-db`) | Servida atrás do `boopay-nginx` em `/loja`. |
| **Banco de dados** | Neon PostgreSQL | `DATABASE_URL` (pooled `-pooler`) em runtime e `DIRECT_URL` para migrações Prisma (34 migrations). |

## 2. Fluxo de publicação

1. Toda mudança entra por **branch + Pull Request** em `KeyCoreSH/Boopay` (com exclusão automática da branch após squash-merge).
2. Após validação (`npm run check:docs`, `tsc`, `build`, testes unitários e Playwright):
   - Sincronizar o fork que alimenta a Vercel:
     ```bash
     gh repo sync ThiagoVenturaV/Boopayfull --branch main --force
     ```
   - Quando houver alteração de backend (`src/`), o workflow `.github/workflows/deploy-vps.yml` (ou envio manual via `/opt/boopay/infra/receive-release` usando `git archive` + SSH, conforme [docs/deploy-vps.md](../deploy-vps.md)) constrói a imagem `boopay-api:<SHA>`, aplica `prisma migrate deploy` e reinicia `boopay-api-1`.

## 3. Checklist rápido de verificação pós-deploy

- Landing (PT/EN/ES) e app: `https://boopay.vercel.app/`, `/en`, `/es` e `/app` → `200 OK`.
- Saúde da API e endpoints públicos: `/health`, `/api/storefront/payments/methods` e `/api/cep/01001000` → `200 OK`.
- Dados para IA e SEO: `/llms.txt`, `/.well-known/webmcp.json`, `/robots.txt` e `/sitemap.xml` → `200 OK`.
- Imagens de produtos: `https://boopay.vercel.app/products/rel-016.webp` → `200 OK`.
- Autenticação comprador e lojista: `GET /api/buyers/config` → `200 OK`; `GET /api/portal/auth/shops/start` → `302` para `accounts.google.com`.
