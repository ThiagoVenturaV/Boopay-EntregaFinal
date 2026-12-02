export const salesTopics = [
  'warranty', 'returns', 'availability', 'shipping', 'payment', 'dimensions', 'compatibility', 'care'
] as const;
export type SalesTopic = typeof salesTopics[number];

type CheckoutOpening = { [K in 'acp_create_checkout' | 'ucp_create_checkout']: { kind: K; seller?: string; groupNumber?: number } }['acp_create_checkout' | 'ucp_create_checkout'];
export type StorefrontIntent =
  | { kind: 'search'; query: string; maxPriceCents?: number; inStockOnly?: boolean; sort?: 'lowest_price' }
  | { kind: 'question'; reference: string; question: string; topic?: SalesTopic }
  | { kind: 'add'; reference: string; quantity: number }
  | { kind: 'remove'; reference: string }
  | CheckoutOpening
  | { kind: 'delivery'; postcode: string; city?: string; state?: string }
  | { kind: 'rate'; choices: number[] }
  | { kind: 'answer'; text: string }
  | { kind: 'checkout_summary' } | { kind: 'checkout_payment_options' } | { kind: 'checkout_cancel' }
  | { kind: 'deliveryHelp' } | { kind: 'orders' } | { kind: 'order_status' };

export type CheckoutPaymentOptions =
  | { status: 'missing' } | { status: 'submitted' }
  | { status: 'needs_delivery'; external: boolean }
  | { status: 'reviewed'; external: boolean; paymentMode: 'bank_transfer' | 'store_payment' | 'vtex_manual' | null };

export type OrderDeliveryTracking = { status: string | null; codes: { number: string; company: string | null }[] }[];
