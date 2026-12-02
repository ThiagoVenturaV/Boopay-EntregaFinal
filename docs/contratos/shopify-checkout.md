# Contrato Técnico — Shopify Checkout Adapter

Especificação técnica da interface e contratos de cotação e fechamento de pedidos pelo conector Shopify do Boopay.

Este documento descreve a interface histórica do motor de demonstração. Para a jornada de comprador em `/app`, consulte a [integração Shopify do piloto](../connectors/shopify.md#criar-pedido-com-pagamento-pendente-no-chat). Nesse fluxo, a confirmação usa o ID devolvido pela Admin API e a consulta mostra o número e o estado registrados pela loja.

## 1. Visão Geral

O conector `ShopifyCommerceAdapter` implementa a interface unificada `CommerceAdapter` do Boopay, permitindo que a inteligência conversacional consulte produtos, calcule fretes/descontos autoritativamente e crie pedidos na Shopify via Storefront API e Draft Orders.

## 2. Métodos e Assinaturas

### 2.1 Simulação de Carrinho (`simulateCart`)
- **Entrada**:
  ```ts
  {
    lines: Array<{ id: string; quantity: number }>;
    postalCode?: string;
    country?: string;
  }
  ```
- **Saída**:
  ```ts
  {
    lines: Array<{
      id: string;
      productTitle: string;
      quantity: number;
      priceCents: number;
      originalPriceCents?: number;
      available: boolean;
    }>;
    shippingOptions: Array<{
      handle: string;
      title: string;
      priceCents: number;
      deliveryDaysEstimate: number;
    }>;
    subtotalCents: number;
    discountCents: number;
    shippingCents: number;
    taxCents: number;
    totalCents: number;
  }
  ```

### 2.2 Cotação Autoritativa (`quote`)
- Retorna `AuthoritativeQuote` com `source: 'shopify'`, linhas consolidadas, totalização precisa e assinatura `quoteHash` SHA-256.

### 2.3 Criação Idempotente de Pedido (`createOrder`)
- **Entrada**: `{ orderId: string; quote: AuthoritativeQuote; delivery: DeliverySelection; paymentMethod: string }`
- **Garantia de Idempotência**: Se invocado múltiplas vezes com o mesmo `orderId`, retorna sempre o mesmo identificador `SHOPIFY-{orderId}`, sem duplicar o pedido no lojista.
