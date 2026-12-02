# Evidências RB-087

Pasta compartilhada por duas entregas no mesmo número RB (login premium + Mahoraga). O framing de produto sem “demo” ficou em **RB-088** (`docs/evidencias/RB-088/`).

## Login premium (histórico)

| | |
|---|---|
| Antes (card branco inline) | ![before](./before-desktop.png) |
| Depois desktop | ![after desktop](./after-desktop.png) |
| Depois mobile | ![after mobile](./after-mobile.png) |
| Erro de credencial | ![error](./after-desktop-error.png) |
| Login ok → console | ![success](./after-login-success.png) |

Gate alinhado ao mundo visual da landing (navy `#021526`, lime `#85FB2E`, Schibsted Grotesk). Auth e-mail/senha via `POST /api/auth/demo/login`. Sem OAuth inventado.

## Mahoraga (a11y + Libras)

Capturas locais em `next start` (porta 3000), viewport 1440×900.

| Arquivo | O quê |
| --- | --- |
| `landing-widget-dock.png` | Landing `/` com aba lateral Mahoraga (direita / baixo) |
| `landing-widget-libras.png` | Tradutor Libras aberto via Alt+L |
| `demo-widget-dock.png` | Console (`/demo` → `/app`) com o mesmo dock (não quebra o login) |

Upstream: [ThiagoVenturaV/mahoraga-accessibility-widget](https://github.com/ThiagoVenturaV/mahoraga-accessibility-widget) — build UMD vendored em `web/public/vendor/mahoraga/`.
