# Conciliação de pagamentos Stripe

## Identificadores e trilha

O checkout guarda o `PaymentIntent` exato em `CheckoutSession.paymentToken` (`stripe:<id>`). Ao concluir a sessão, o pedido e a tentativa são relacionados pelo mesmo `paymentIntentId`. Webhooks e rotas de operação não procuram pedido por e-mail, sessão aproximada ou metadado mutável.

- `StripeAttempt` representa o estado e os valores confirmados do pagamento.
- `ChatOrder.paymentStatus` representa o estado financeiro do pedido; `refundedCents` registra reembolso confirmado e `refundPendingCents`, o valor ainda pendente no provedor.
- `StripeEvent` guarda o recibo de cada evento. O ID do evento é único, então replay não reaplica a transição.
- `StripeOperation` guarda cancelamento/reembolso com referência UUID v4, estado, ID do objeto no Stripe e código de erro normalizado. A referência é única e compõe o `Idempotency-Key` enviado ao Stripe.

## Transições

| Sinal confirmado | Tentativa | Pedido |
| --- | --- | --- |
| `payment_intent.succeeded` | `succeeded` | `PAID_STRIPE` |
| `processing`, falha ou ação requerida antes de sucesso | Estado informado pelo provedor | Continua pendente; não conta como pago |
| `payment_intent.canceled` | `canceled`, sem regredir tentativa já confirmada | `CANCELED_STRIPE` somente se ainda estiver `PENDING_STRIPE` |
| Reembolso confirmado parcial | `partially_refunded` | `PARTIALLY_REFUNDED`; receita usa o valor líquido |
| Reembolso total confirmado | `refunded` | `REFUNDED`; receita líquida zero |
| Reembolso aguardando conclusão | Mantém o pagamento confirmado | `REFUND_PENDING`; valor confirmado e valor pendente aparecem separadamente |

Eventos repetidos são aceitos uma só vez. Eventos de falha/cancelamento atrasados não regridem pagamento confirmado ou cancelado. A reconciliação consulta o PaymentIntent e as páginas de reembolso no Stripe antes de persistir o estado mais recente. Se houver mais de 2.000 reembolsos na listagem (20 páginas de 100), a operação falha como resultado incerto; não grava um total parcial.

## Rotas

As rotas de reconciliação, cancelamento e reembolso exigem autorização de escrita da loja demo ou o token de admin:

- `POST /api/payments/stripe/reconcile` — corpo `{ "paymentIntentId": "pi_..." }`.
- `POST /api/payments/stripe/cancel` — corpo `{ "paymentIntentId": "pi_...", "reference": "<UUID v4>" }`.
- `POST /api/payments/stripe/refund` — corpo `{ "paymentIntentId": "pi_...", "reference": "<UUID v4>", "amountMinor": 100 }`.

As três rotas exigem `STRIPE_SECRET_KEY` de teste (`sk_test_`). A inicialização da compra sandbox também recusa chave `sk_live_`. O webhook usa `STRIPE_WEBHOOK_SECRET` e valida a assinatura sobre o corpo bruto.

Para repetir um cancelamento ou reembolso incerto, reutilize a mesma referência e os mesmos parâmetros. A API envia uma chave idempotente ao Stripe (`boopay_cancel_<referência>` ou `boopay_refund_<referência>`). Timeout, HTTP 408, HTTP 429 e erro 5xx mantêm a operação pendente para reconciliação/repetição segura. Rejeição explícita do provedor falha a operação e libera sua reserva. Não crie uma referência nova para tentar novamente um resultado incerto.

Cancelar `CheckoutSession` apenas encerra a sessão local. Não cancela PaymentIntent nem cria reembolso; essas ações precisam da rota de pagamento correspondente.

## Receita e privacidade

Pedido `PENDING_STRIPE` não entra em receita paga. Para reembolso parcial, o painel subtrai apenas reembolsos confirmados do valor pago e apresenta o saldo de reembolso pendente em separado. IDs de operação/evento e códigos normalizados são guardados para auditoria; resposta textual do Stripe, segredo e client secret não são persistidos pela trilha de reconciliação.

## Validação

Os testes locais usam PostgreSQL embutido descartável e um `fetch` falso para simular respostas do Stripe. Cobrem callback repetido/atrasado, associação PaymentIntent–pedido, reembolso parcial e total, retry idempotente, reserva de reembolso pendente, recusa do provedor e cancelamento. Eles não comprovam conectividade com a Stripe.

Com dependências instaladas, na raiz do repositório:

```powershell
npm run db:generate
npx tsx --test tests/reconciliation.test.ts
npm run check
npm run check:web
git diff --check
```

Uma validação no sandbox real exige credenciais de teste autorizadas, configuradas apenas no ambiente local como `STRIPE_SECRET_KEY=sk_test_...` e `STRIPE_WEBHOOK_SECRET`; não versione essas variáveis. Não houve operação em conta real nesta entrega.
