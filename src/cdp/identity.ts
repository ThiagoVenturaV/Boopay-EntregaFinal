export interface IdentityClaim {
  tenantId: string;
  conversationId: string;
  email?: string | null;
  phone?: string | null;
  verifiedSubject?: { provider: string; subject: string };
}

export interface IdentityResolution {
  tenantId: string;
  canonicalConversationId: string;
  linkedConversationIds: string[];
  refused: string[];
}

/** Contact details never identify a person unless a trusted verifier attests the subject. */
export function resolveIdentity(claims: IdentityClaim[], tenantId: string): IdentityResolution[] {
  const groups = new Map<string, IdentityClaim[]>();
  const refused: string[] = [];
  for (const claim of claims) {
    if (claim.tenantId !== tenantId) {
      refused.push(claim.conversationId);
      continue;
    }
    const provider = claim.verifiedSubject?.provider.trim().toLowerCase();
    const subject = claim.verifiedSubject?.subject.trim();
    const groupKey = provider && subject
      ? `verified:${JSON.stringify([provider, subject])}`
      : `conversation:${claim.conversationId}`;
    const bucket = groups.get(groupKey) || [];
    bucket.push(claim);
    groups.set(groupKey, bucket);
  }
  return [...groups.values()].map(bucket => ({
    tenantId,
    canonicalConversationId: bucket[0].conversationId,
    linkedConversationIds: bucket.map(item => item.conversationId),
    refused
  }));
}
