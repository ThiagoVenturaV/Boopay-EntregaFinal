# Contrato de Integração — VTEX Checkout Core (RB-038)

## 1. Visão Geral

Este documento define o contrato de integração entre o motor de Checkout do Boopay e a **VTEX Commerce Cloud**, cobrindo simulação autoritativa de carrinho, cálculo de frete logístico, geração de cotação assinada SHA-256 (`quoteHash`) e colocação de pedidos idempotente.

---

## 2. Endpoints e Mapeamento VTEX

### 2.1 Simulação de Carrinho e Frete
- **Método / Rota:** `POST /api/checkout/pub/orderForms/simulation`
- **Cabeçalhos:**
  - `Accept: application/json`
  - `Content-Type: application/json`
  - `X-VTEX-API-AppKey: {appKey}` (quando em modo autenticado)
  - `X-VTEX-API-AppToken: {appToken}` (quando em modo autenticado)

#### Payload de Envio (Boopay -> VTEX):
```json
{
  "items": [
    {
      "id": "prod-backpack",
      "quantity": 1,
      "seller": "1"
    }
  ],
  "postalCode": "01310-100",
  "country": "BRA"
}
```

#### Resposta Esperada (VTEX -> Boopay):
```json
{
  "items": [
    {
      "id": "prod-backpack",
      "requestIndex": 0,
      "price": 28990,
      "listPrice": 34990,
      "sellingPrice": 28990,
      "availability": "available"
    }
  ],
  "logisticsInfo": [
    {
      "itemIndex": 0,
      "slas": [
        {
          "id": "standard",
          "name": "PAC / Entrega Normal",
          "price": 1990,
          "shippingEstimate": "4bd"
        },
        {
          "id": "express",
          "name": "Sedex / Expressa",
          "price": 3490,
          "shippingEstimate": "1bd"
        }
      ],
      "selectedSla": "standard"
    }
  ],
  "totals": [
    { "id": "Items", "name": "Total dos Itens", "value": 34990 },
    { "id": "Discounts", "name": "Descontos", "value": -6000 },
    { "id": "Shipping", "name": "Frete", "value": 1990 },
    { "id": "Tax", "name": "Taxas", "value": 0 }
  ]
}
```

---

### 2.2 Criação e fechamento de pedido

Para implementar a colocação, use `POST /api/checkout/pub/orderForm/{orderFormId}/transaction` com um carrinho existente, ou `PUT /api/checkout/pub/orders` com um carrinho montado pelo integrador. Preserve as referências de pedido e transação retornadas. A conclusão exige enviar o pagamento ao gateway e chamar o processamento do pedido de acordo com o método escolhido. Uma referência gerada no Boopay precisa servir de correlação interna. A prevenção de duplicatas exige guardar a tentativa e reconciliar uma resposta inconclusiva antes de repetir a criação. [Checkout VTEX](https://developers.vtex.com/docs/guides/headless-cart-and-checkout)

A jornada em `/app` cota por CEP e revalida a tarifa por SKU e seller. O piloto de nota promissória usa o carrinho existente, o gateway da conta e a confirmação explícita dentro do chat. [Configuração do piloto](../connectors/vtex.md#confirmar-o-pedido-por-nota-promissória)

---

## 3. Cotação Autoritativa e Integridade (SHA-256)

Toda cotação originada do adaptador VTEX gera um `quoteHash` determinístico utilizando os seguintes parâmetros canônicos:
- `source`: `"vtex"`
- `lines`: array ordenado de `{ productRef, priceCents, qty }`
- `subtotalCents`: soma dos preços cheios (`listPrice`)
- `discountCents`: total de descontos autorizados
- `shippingCents`: custo do SLA selecionado
- `totalCents`: valor final
- `deliveryType`: `"express" | "standard" | "pickup"`
- `cep`: código postal normalizado

Qualquer alteração em preço, frete ou itens invalida a cotação e exige nova confirmação explícita do comprador antes do faturamento.
