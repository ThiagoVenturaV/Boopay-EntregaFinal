# Módulo 01 — Visão do Produto, Landing Page (`/`) e i18n

## Objetivo
Entender a tese central do Boopay e como a landing page (`/`), construída em Next.js App Router + CSS próprio + GSAP, apresenta essa proposta em três idiomas (`PT-BR`, `EN`, `ES`) sem depender de bibliotecas pesadas de UI.

---

## 1. A tese do Boopay

1. **A loja é dona do preço e do estoque:** o catálogo exibido na conversa vem diretamente da plataforma da loja (WooCommerce, Shopify ou VTEX).
2. **Uma conversa, uma revisão:** o comprador descreve o que precisa, compara ofertas, tira dúvidas com base no playbook da loja e só confirma o pedido depois de revisar itens, frete e total.
3. **Sem surpresas no pagamento:** o pedido só entra no sistema da loja após confirmação explícita do comprador.

## 2. Arquitetura da Landing (`web/app/page.tsx`, `web/app/landing/`, `web/app/i18n/`)

| Arquivo | Responsabilidade |
| --- | --- |
| `web/app/page.tsx` e `web/app/[locale]/page.tsx` | Server Components que renderizam `LandingView` em `pt-BR` (`/`), `en` (`/en`) e `es` (`/es`) com tags `canonical` e `hreflang`. |
| `web/app/landing/landing-view.tsx` | Monta navbar flutuante, seletor `PT \| EN \| ES` (`LocaleSwitcher`), Hero com mascote Boo (`boo-ghost.svg`), ícones oficiais Simple Icons sem fundo branco extra (`Pix`, `Visa`, `Mastercard`, `Apple Pay`, `Google Pay`) e footer multi-coluna com links para `/llms.txt`, `/.well-known/webmcp.json` e `/api/docs`. |
| `web/app/landing/hero-stage.tsx` | Palco da Hero com o Boo interativo e brilho radial suave. |
| `web/app/landing/journey-stage.tsx` | Seção `#jornada` em 3 atos interativos (`01 Descrever`, `02 Escolher`, `03 Revisar`) com avanço por clique ou scroll. |
| `web/app/landing/merchant-film.tsx` | Seção `#lojas` em bento arquitetural com vídeo `stock-room.mp4`, plataformas compatíveis e controles da equipe. |
| `web/app/landing/paywall-section.tsx` | Seção `#entrar` com alternância `Mensal` / `Anual` (`-17%`), planos (`Uma loja` e `Várias lojas`) e checkout Stripe (`/api/billing/checkout`). |
| `web/app/landing/landing-motion.tsx` | Orquestração GSAP/ScrollTrigger: acompanhamento do cursor e piscar do Boo, parallax suave e `prefers-reduced-motion`. |
| `web/app/landing/landing.css` | Tokens (`#021526`, `#032642`, `#85fb2e`, `#e7f2df`), tipografia `Schibsted Grotesk` e transições `ease-out` compositor-only. |
| `web/middleware.ts` | Detecta `Accept-Language` e cookie `boopay_locale` para redirecionar `/` → `/en` ou `/es` respeitando a escolha manual do usuário. |

## 3. Contratos de QA (Playwright)

Os testes em `web/quality/journeys.spec.ts` garantem na landing:
- Todos os links `"Abrir o app"` apontam para `/app` (ou `/en/app`, `/es/app` conforme o idioma).
- A alternância `Mensal` / `Anual` atualiza `aria-pressed` e exibe `/ano · take rate`.
- O botão `Desbloquear` do segundo plano envia `{ plan: 'escala', period: 'anual', successPath: '/app?billing=success', cancelPath: '/#entrar' }`.
- Zero erros de JavaScript, zero violações WCAG (`AxeBuilder`) e zero overflow horizontal no desktop (`1440×900`) e no mobile (`390×844`).

> **Próximo módulo:** [Módulo 02 — Chat e Vitrine Conversacional](modulo-02-chat-e-vitrine-conversacional.md)
