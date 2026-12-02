# Evidências RB-088 — Produto completo (sem framing de demo)

## Screenshots

| | |
|---|---|
| Login desktop (campos vazios) | ![login desktop](./login-empty-desktop.png) |
| Login mobile | ![login mobile](./login-empty-mobile.png) |
| Landing CTA “Entrar” / sem “demo” | ![landing](./landing-entrar-cta.png) |

## O que mudou na UI

- Gate premium vira **Entrar** (sem “Entrar na demo”, sem hint de `.env` / `demo@boopay.local`).
- Campos de e-mail e senha começam **vazios**.
- Landing e paywall apontam para `/app` com CTAs de produto (“Entrar”, “Ver o produto”, “Abrir o console”).
- `/demo` redireciona para `/app` (rewrite interno mantém a rota técnica).
- Mensagens de erro não vazam nomes de variáveis de ambiente.

## Auth

Continua e-mail/senha via `POST /api/auth/demo/login` (backend). Sem botão Google inventado. `DEMO_MODE` pode permanecer no backend para local/dev, sem vazar no produto.

## Ordem de merge sugerida (Th)

1. **Este PR (RB-088)** — inclui o login premium de #191 já rebaseado em `main` + remoção do framing demo. Depois de mergear, fechar #191 como supersedido.
2. **#192 Mahoraga (RB-087 a11y)** — independente no layout/widget; pode ir antes ou depois deste, mas há sobreposição em `docs/evidencias/RB-087/README.md` (resolver no merge do #192).
