# Evidências RB-092 — app no design da landing, login real

A conversa é o app. O endereço público é `/app`. Os botões “Abrir o app” apontam para `/app`. `/demo` redireciona para `/app`.

Esta branch inclui o commit do PR #197 e troca o destino de volta para `/app`, para não ficarem dois hrefs em aberto.

## Login

O formulário abre vazio. O envio vai para `POST /api/auth/demo/login` (o Next encaminha para `BOOPAY_API_URL` ou `http://127.0.0.1:3333`).

| Tentativa | Resposta |
|---|---|
| Senha errada | `401` `invalid_demo_credentials` — a tela mostra “E-mail ou senha inválidos.” |
| Senha do operador semeado | `200` com bearer. A sessão seguinte passa por `GET /api/auth/demo/me`. |

Não há login simulado nem OAuth do Google. Cobrança Stripe ao vivo no chat não foi ligada: o painel continua marcado como sandbox. O paywall da landing segue no Checkout hospedado quando o Stripe está configurado.

## Antes

Checkout claro, sidebar com “Desbloquear premium”, CEP de Fortaleza, iniciais `MS` e conectores Boopay / Woo / Shopify / VTEX.

![Antes, login](./antes-login.png)

![Antes, conversa](./antes-conversa.png)

## Depois

Noite `#021526`, lima `#85fb2e`, Schibsted Grotesk. Sem assinante fictício, sem e-mail pré-preenchido, sem pino de endereço falso e sem conectores decorativos.

![Login vazio](./depois-login.png)

![Login recusado de verdade](./depois-login-erro.png)

![Conversa](./depois-conversa.png)

![Conversa, mobile](./depois-conversa-mobile.png)

![`/demo` cai em `/app`](./depois-demo-redireciona.png)

![Landing, Abrir o app](./depois-landing.png)
