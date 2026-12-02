export const checkoutProtocolVersions = { acp: '2026-04-17', ucp: '2026-04-08' } as const;
export type CheckoutProtocol = keyof typeof checkoutProtocolVersions;
