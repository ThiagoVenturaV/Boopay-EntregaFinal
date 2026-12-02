# Evidências RB-091 — “Abrir o app” abre a demo

## Clique

Playwright em `http://127.0.0.1:4311` (build de produção):

| Origem | Destino |
|---|---|
| Herói, desktop 1440×900 | `http://127.0.0.1:4311/demo` |
| Nav, mobile 390×844 | `http://127.0.0.1:4311/demo` |

Sete links com o nome “Abrir o app” (nav, herói, jornada, fechamento, rodapé e paywall). Todos com `href="/demo"`. Nenhum `href="/app"`.

Na página da demo, sem sessão, o formulário abre com e-mail e senha vazios (`""` / `""`). Sem texto de `.env` e sem credencial pré-preenchida.

## Screenshots

| | |
|---|---|
| Landing, botão “Abrir o app” | ![landing](./landing-abrir-o-app.png) |
| Depois do clique no herói (`/demo`) | ![demo](./demo-apos-clique.png) |
| Depois do clique no nav, mobile (`/demo`) | ![demo mobile](./demo-apos-clique-mobile.png) |

## Suíte

`npm run check:quality` no `web/`: typecheck, build e Playwright **15/15**, incluindo o cenário que clica “Abrir o app” e exige a URL `/demo`.
