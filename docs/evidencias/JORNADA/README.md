# Jornada sandbox

Prova local da compra em sandbox, sem cobrança real na Stripe.

Comando:

```powershell
npx tsx --test tests/journey-e2e.test.ts
```

Resultado em 5/11/2026, America/Fortaleza, Node v24.22.1: 1 teste, 0 falhas. Não havia `STRIPE_SECRET_KEY` no ambiente, então a inicialização respondeu `stripe_not_configured` e o pedido ficou `PENDING_STRIPE`.

O registro desta execução cobre o adaptador `demo`. Os descritores internos de ACP e UCP ficam em `/api/demo/protocols/:protocol` e exigem acesso de operador. O relatório de integração com lojas reais deve registrar uma execução separada por plataforma.

## Repetição em 5/11/2026 à noite

Commit `c758b0d6694f0a30b7127881126632d3a9d08f38`, Node v24.22.1, America/Fortaleza.

```powershell
npx tsx --test tests/journey-e2e.test.ts tests/failure-recovery.test.ts
```

Saída: 2 testes, 0 falhas, duration_ms 22294.1421. A jornada sozinha levou 21102.8544 ms. Continua sem `STRIPE_SECRET_KEY` e sem loja WooCommerce, Shopify ou VTEX.
