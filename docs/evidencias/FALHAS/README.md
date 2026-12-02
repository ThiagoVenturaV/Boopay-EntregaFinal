# Falhas, idempotência e recuperação

Comando:

```powershell
npx tsx --test tests/failure-recovery.test.ts
```

Resultado em 5/11/2026, America/Fortaleza, Node v24.22.1: 1 teste, 0 falhas.

Coberto com doubles locais, sem PSP real:

- compra sem confirmação humana é recusada na jornada
- cotação com hash errado é recusada
- Stripe sem chave responde 503 `stripe_not_configured`
- webhook com valor diferente do pedido responde 409 e não marca pago
- o mesmo evento, com assinatura válida, marca `PAID_STRIPE` uma vez e a repetição volta `duplicate: true`
- webhook sem segredo responde 401

Não coberto: timeout de rede, rate limit, banco indisponível e concorrência entre dois processos. Não houve cobrança na Stripe.

## Repetição em 5/11/2026 à noite

Commit `c758b0d6694f0a30b7127881126632d3a9d08f38`, Node v24.22.1, America/Fortaleza. O teste de falhas passou na mesma execução da jornada: 1 teste, 0 falhas, 21244.1719 ms. Comando conjunto: `npx tsx --test tests/journey-e2e.test.ts tests/failure-recovery.test.ts`. Saída geral: 2 testes, 0 falhas, duration_ms 22294.1421.

O limite explícito que o teste prova é um evento Stripe gravado: a repetição volta `duplicate: true` e não cria outro pagamento. Timeout, rate limit, concorrência e banco fora do ar continuam sem injeção.
