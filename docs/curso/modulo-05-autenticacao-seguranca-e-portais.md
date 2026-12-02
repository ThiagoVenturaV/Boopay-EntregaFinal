# Módulo 05 — Autenticação, Segurança e Portais

## Objetivo
Entender os mecanismos de autenticação do Boopay, o isolamento entre sessões e as barreiras de segurança aplicadas no frontend e no backend.

---

## 1. Visão geral dos fluxos de login

| Rota | Público | Mecanismo | Origem da sessão |
| --- | --- | --- | --- |
| `/cadastro` (`/en/cadastro`, `/es/cadastro`) e `/perfil` | Compradores | Firebase Auth (E-mail/senha verificados + Google) | Cookie `HttpOnly` (`__Host-boopay_account` em produção, retorna `email` e `name`) |
| `/shops` | Lojistas | Google OIDC (`openid-client` + PKCE) | Cookie `HttpOnly` (`boopay_portal`) + `OperatorGrant` no banco |
| `/admin` | Equipe Boopay | Google OIDC + `BOOPAY_OIDC_ADMIN_SUBJECT` (ou `BOOPAY_OIDC_ADMIN_ACR`) | Cookie `HttpOnly` (`boopay_portal`) + `Operator.platformAdmin = true` |
| `/demo/app`, `/demo/shops`, `/demo/admin` | Demonstração / QA | Usuário demo (`DEMO_MODE=true`) | Bearer token em `sessionStorage` |

## 2. Conta do comprador (`/cadastro` — Firebase Auth)

- Definida em `src/http/buyer-auth-routes.ts` e `web/app/cadastro/buyer-account.tsx`.
- `buyerProfile` extrai `email` e `name` das claims verificadas do Firebase para que `/app` e `/cadastro` exibam o nome real do usuário autenticado.
- Exige as 5 variáveis no backend (`boopay-api-1`):
  - `BOOPAY_BUYER_FIREBASE_API_KEY`, `BOOPAY_BUYER_FIREBASE_AUTH_DOMAIN`, `BOOPAY_BUYER_FIREBASE_PROJECT_ID` (expostas em `GET /api/buyers/config` para inicializar o SDK no browser).
  - `BOOPAY_BUYER_FIREBASE_CLIENT_EMAIL` e `BOOPAY_BUYER_FIREBASE_PRIVATE_KEY` (usadas pelo `firebase-admin` para validar o `idToken` e emitir o cookie de sessão).

## 3. Portais `/shops` e `/admin` (Google OIDC) e Blindagens

- Definidos em `src/http/portal-auth-routes.ts` e `src/http/portal-routes.ts`, com PKCE + `state` + `nonce` na tabela `PortalLogin` (validade de 5 minutos).
- **Isolamento por sessão e loja (anti-IDOR):** cotações, cofres e pedidos exigem `buyerSessionHash` proprietário; `/shops` valida `OperatorGrant` por `merchantId`; `/admin` exige `platformAdmin = true`.
- **Headers e dados:** `web/next.config.ts` aplica `Content-Security-Policy` em `/app` (`/:locale(en|es)/app`) e `Cross-Origin-Opener-Policy: same-origin-allow-popups` em `/cadastro`. Nenhuma chave secreta (`GROQ_API_KEY`, `BOOPAY_ADMIN_TOKEN`, `DATABASE_URL`) vai para o bundle do navegador, e todas as queries raw no Postgres usam tagged templates parametrizados (`Prisma.sql`).

> **Próximo módulo:** [Módulo 06 — Infraestrutura, Deploy e Operação](modulo-06-infraestrutura-deploy-e-operacao.md)
