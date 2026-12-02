import { z } from 'zod';

export const conversationIdSchema = z.string().min(8).max(80);

export const consentSchema = z.object({
  profiling: z.boolean(),
  analytics: z.boolean(),
  marketing: z.boolean(),
  policyVersion: z.string().min(1).max(80),
  evidenceRef: z.string().min(1).max(120)
}).strict();

export const proofSchema = z.object({
  conversationId: conversationIdSchema,
  provider: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  subject: z.string().min(1).max(200),
  evidenceRef: z.string().min(1).max(120)
}).strict();

export const eventSchema = z.object({
  eventId: z.string().min(1).max(120),
  conversationId: conversationIdSchema,
  source: z.enum(['storefront', 'chat', 'checkout']),
  kind: z.enum(['view', 'conversation', 'checkout', 'attributes']),
  channel: z.enum(['direct', 'organic_search', 'paid_search', 'email', 'referral', 'chat']).default('direct'),
  occurredAt: z.string().datetime({ offset: true }),
  attributes: z.object({
    displayName: z.string().min(1).max(100).optional(),
    email: z.string().email().max(254).optional(),
    phone: z.string().min(8).max(25).optional()
  }).strict().default({})
}).strict();

export type EventInput = z.infer<typeof eventSchema>;
export type ConsentInput = z.infer<typeof consentSchema>;
export type ProofInput = z.infer<typeof proofSchema>;

export const CDP_POLICY = Object.freeze({
  version: 'cdp-v1',
  retentionDays: 90
});

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + stableJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}
