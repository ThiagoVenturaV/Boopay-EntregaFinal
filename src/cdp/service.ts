import { createHmac, randomBytes } from 'node:crypto';
import { CdpProfile, Prisma, PrismaClient } from '@prisma/client';
import { AccessError, equalSecret } from '../security/credentials';
import { CDP_POLICY, consentSchema, eventSchema, proofSchema, stableJson } from './contracts';

type Tx = Prisma.TransactionClient;
const DAY = 24 * 60 * 60 * 1000;

export class CdpService {
  constructor(
    private readonly db: PrismaClient,
    private readonly key: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  private hash(value: unknown, purpose: string) {
    return createHmac('sha256', this.key)
      .update(`boopay:cdp:${purpose}\0`)
      .update(stableJson(value))
      .digest('hex');
  }

  private async scoped<T>(tenantId: string, work: (tx: Tx, now: Date) => Promise<T>) {
    return this.db.$transaction(async tx => {
      // The lock returns PostgreSQL void; execute it without deserializing rows.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`;
      return work(tx, this.now());
    }, { maxWait: 10000, timeout: 20000 });
  }

  private async session(tx: Tx, tenantId: string, conversationId: string) {
    const conversation = await tx.conversation.findFirst({ where: { tenantId, id: conversationId } });
    if (!conversation) throw new AccessError(404, 'conversation_not_found');
    const legacyErasure = await tx.profileErasure.findUnique({
      where: { tenantId_conversationId: { tenantId, conversationId } }
    });
    let session = await tx.cdpSession.findUnique({
      where: { tenantId_conversationId: { tenantId, conversationId } },
      include: { profile: true }
    });
    if (!session) {
      const legacy = await tx.profileIdentity.findUnique({
        where: { tenantId_conversationId: { tenantId, conversationId } }
      });
      const profile = await tx.cdpProfile.create({
        data: {
          tenantId,
          erasedAt: legacyErasure?.erasedAt,
          consentProfiling: !legacyErasure && (legacy?.consentProfiling ?? false),
          consentMarketing: !legacyErasure && (legacy?.consentMarketing ?? false),
          consentAt: legacy?.updatedAt
        }
      });
      session = await tx.cdpSession.create({
        data: { tenantId, conversationId, profileId: profile.id },
        include: { profile: true }
      });
    }
    if (legacyErasure && !session.profile.erasedAt) {
      await this.eraseIn(tx, tenantId, conversationId, 'legacy-erasure', this.now());
      session = await tx.cdpSession.findUniqueOrThrow({
        where: { tenantId_conversationId: { tenantId, conversationId } },
        include: { profile: true }
      });
    }
    return session;
  }

  private audit(
    tx: Tx,
    tenantId: string,
    conversationId: string,
    actorId: string,
    action: string,
    details: unknown,
    now: Date
  ) {
    return tx.cdpAudit.create({
      data: { tenantId, conversationId, actorId, action, detailsJson: stableJson(details), createdAt: now }
    });
  }

  async consent(tenantId: string, conversationId: string, actorId: string, raw: unknown) {
    const input = consentSchema.parse(raw);
    return this.scoped(tenantId, async (tx, now) => {
      const { profile } = await this.session(tx, tenantId, conversationId);
      if (profile.erasedAt) throw new AccessError(410, 'profile_erased');
      const changed = profile.consentProfiling !== input.profiling
        || profile.consentAnalytics !== input.analytics
        || profile.consentMarketing !== input.marketing;
      if (changed) {
        await tx.cdpEvent.deleteMany({ where: { tenantId, profileId: profile.id } });
        const linked = await tx.cdpSession.findMany({ where: { tenantId, profileId: profile.id } });
        await tx.cdpSession.updateMany({
          where: { tenantId, profileId: profile.id },
          data: { observationHash: null }
        });
        await tx.profileIdentity.deleteMany({
          where: { tenantId, conversationId: { in: linked.map(item => item.conversationId) } }
        });
        await tx.cdpProfile.update({
          where: { tenantId_id: { tenantId, id: profile.id } },
          data: {
            consentProfiling: input.profiling,
            consentAnalytics: input.analytics,
            consentMarketing: input.marketing,
            consentVersion: { increment: 1 },
            consentAt: now
          }
        });
      }
      await this.audit(tx, tenantId, conversationId, actorId, 'consent', {
        profiling: input.profiling,
        analytics: input.analytics,
        marketing: input.marketing,
        policyVersion: input.policyVersion,
        evidenceRefHash: this.hash(input.evidenceRef, 'evidence-ref')
      }, now);
      const observationToken = input.profiling || input.analytics
        ? randomBytes(32).toString('base64url')
        : null;
      await tx.cdpSession.update({
        where: { tenantId_conversationId: { tenantId, conversationId } },
        data: { observationHash: observationToken ? this.hash(observationToken, 'observation') : null }
      });
      return {
        changed,
        observationToken,
        consent: {
          profiling: input.profiling,
          analytics: input.analytics,
          marketing: input.marketing
        }
      };
    });
  }

  async issueProof(tenantId: string, actorId: string, raw: unknown) {
    const input = proofSchema.parse(raw);
    return this.scoped(tenantId, async (tx, now) => {
      const { profile } = await this.session(tx, tenantId, input.conversationId);
      if (profile.erasedAt) throw new AccessError(410, 'profile_erased');
      if (!profile.consentProfiling) throw new AccessError(403, 'profiling_not_consented');
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);
      await tx.cdpProof.create({
        data: {
          tokenHash: this.hash(token, 'proof-token'),
          tenantId,
          conversationId: input.conversationId,
          provider: input.provider,
          subjectHash: this.hash([tenantId, input.provider, input.subject], 'verified-subject'),
          evidenceRefHash: this.hash(input.evidenceRef, 'evidence-ref'),
          actorId,
          expiresAt
        }
      });
      await this.audit(tx, tenantId, input.conversationId, actorId, 'proof_attested', {
        provider: input.provider,
        evidenceRefHash: this.hash(input.evidenceRef, 'evidence-ref')
      }, now);
      return { token, expiresAt: expiresAt.toISOString() };
    });
  }

  async link(tenantId: string, conversationId: string, actorId: string, token: string) {
    return this.scoped(tenantId, async (tx, now) => {
      const session = await this.session(tx, tenantId, conversationId);
      const proof = await tx.cdpProof.findUnique({ where: { tokenHash: this.hash(token, 'proof-token') } });
      if (!proof || proof.tenantId !== tenantId || proof.conversationId !== conversationId
        || proof.usedAt || proof.expiresAt <= now) {
        throw new AccessError(403, 'identity_proof_required');
      }
      if (session.profile.erasedAt) throw new AccessError(410, 'profile_erased');
      if (!session.profile.consentProfiling) throw new AccessError(403, 'profiling_not_consented');
      const identifierKey = { tenantId, provider: proof.provider, subjectHash: proof.subjectHash };
      const identifier = await tx.cdpIdentifier.findUnique({
        where: { tenantId_provider_subjectHash: identifierKey },
        include: { profile: true }
      });
      const target = identifier?.profile ?? session.profile;
      if (target.erasedAt) throw new AccessError(410, 'profile_erased');
      if (!target.consentProfiling) throw new AccessError(403, 'profiling_not_consented');
      const claims = await tx.cdpIdentifier.findMany({
        where: { tenantId, profileId: session.profileId }
      });
      if (target.id !== session.profileId && claims.length) {
        throw new AccessError(409, 'identity_collision');
      }
      if (claims.some(claim => claim.provider === proof.provider && claim.subjectHash !== proof.subjectHash)) {
        throw new AccessError(409, 'identity_collision');
      }
      if (target.id !== session.profileId) {
        const analytics = target.consentAnalytics && session.profile.consentAnalytics;
        const marketing = target.consentMarketing && session.profile.consentMarketing;
        const consentReduced = analytics !== target.consentAnalytics || marketing !== target.consentMarketing;
        if (consentReduced) {
          await tx.cdpSession.updateMany({
            where: { tenantId, profileId: target.id },
            data: { observationHash: null }
          });
          await tx.cdpEvent.deleteMany({ where: { tenantId, profileId: target.id } });
          await tx.cdpProfile.update({
            where: { tenantId_id: { tenantId, id: target.id } },
            data: {
              consentAnalytics: analytics,
              consentMarketing: marketing,
              consentAt: now,
              consentVersion: { increment: 1 }
            }
          });
        } else {
          await tx.cdpEvent.updateMany({
            where: {
              tenantId,
              profileId: session.profileId,
              consentVersion: session.profile.consentVersion,
              occurredAt: { gte: target.consentAt }
            },
            data: { profileId: target.id, consentVersion: target.consentVersion }
          });
        }
        await tx.cdpEvent.deleteMany({ where: { tenantId, profileId: session.profileId } });
        await tx.cdpSession.update({
          where: { tenantId_conversationId: { tenantId, conversationId } },
          data: {
            profileId: target.id,
            linkedAt: now,
            ...(consentReduced ? { observationHash: null } : {})
          }
        });
      }
      if (!identifier) {
        await tx.cdpIdentifier.create({
          data: { ...identifierKey, profileId: target.id, verifiedAt: now }
        });
      }
      await tx.cdpProof.update({
        where: { tokenHash: proof.tokenHash },
        data: { usedAt: now }
      });
      await this.audit(tx, tenantId, conversationId, actorId, 'link', {
        provider: proof.provider,
        evidenceRefHash: proof.evidenceRefHash,
        profileId: target.id
      }, now);
      return { profileId: target.id, linked: true };
    });
  }

  async unlink(tenantId: string, conversationId: string, actorId: string) {
    return this.scoped(tenantId, async (tx, now) => {
      const { profile } = await this.session(tx, tenantId, conversationId);
      if (profile.erasedAt) throw new AccessError(410, 'profile_erased');
      const fresh = await tx.cdpProfile.create({ data: { tenantId } });
      await tx.cdpEvent.deleteMany({ where: { tenantId, conversationId } });
      await tx.cdpProof.deleteMany({ where: { tenantId, conversationId } });
      await tx.cdpSession.update({
        where: { tenantId_conversationId: { tenantId, conversationId } },
        data: { profileId: fresh.id, linkedAt: now, observationHash: null }
      });
      await this.audit(tx, tenantId, conversationId, actorId, 'unlink', {
        previousProfileId: profile.id
      }, now);
      return { profileId: fresh.id, linked: false };
    });
  }

  async ingest(tenantId: string, raw: unknown) {
    const input = eventSchema.parse(raw);
    return this.scoped(tenantId, (tx, now) => this.ingestIn(tx, tenantId, input, now));
  }

  private async ingestIn(tx: Tx, tenantId: string, input: ReturnType<typeof eventSchema.parse>, now: Date) {
    const { profile } = await this.session(tx, tenantId, input.conversationId);
    const key = { tenantId, eventId: input.eventId };
    const payloadHash = this.hash(input, 'event-receipt');
    const receipt = await tx.cdpReceipt.findUnique({ where: { tenantId_eventId: key } });
    if (receipt) {
      if (receipt.payloadHash !== payloadHash) throw new AccessError(409, 'event_id_conflict');
      const active = await tx.cdpEvent.findUnique({ where: { tenantId_eventId: key } });
      return { duplicate: true, projected: Boolean(active && active.expiresAt > now && !profile.erasedAt) };
    }
    const occurredAt = new Date(input.occurredAt);
    if (occurredAt > now || occurredAt.getTime() < now.getTime() - CDP_POLICY.retentionDays * DAY) {
      throw new AccessError(400, 'event_outside_retention');
    }
    await tx.cdpReceipt.create({ data: { ...key, payloadHash, receivedAt: now } });
    const projected = !profile.erasedAt
      && (profile.consentAnalytics || profile.consentProfiling)
      && occurredAt >= profile.consentAt;
    if (projected) {
      await tx.cdpEvent.create({
        data: {
          ...key,
          profileId: profile.id,
          conversationId: input.conversationId,
          source: input.source,
          kind: input.kind,
          channel: profile.consentAnalytics && input.kind !== 'attributes' ? input.channel : null,
          attributesJson: profile.consentProfiling ? stableJson(input.attributes) : null,
          consentVersion: profile.consentVersion,
          occurredAt,
          receivedAt: now,
          expiresAt: new Date(occurredAt.getTime() + CDP_POLICY.retentionDays * DAY)
        }
      });
    }
    return { duplicate: false, projected };
  }

  async observe(
    conversationId: string,
    eventId: string,
    source: 'storefront' | 'chat' | 'checkout',
    kind: 'view' | 'conversation' | 'checkout',
    occurredAt: Date,
    observationToken?: string
  ) {
    if (!observationToken || !/^[A-Za-z0-9_-]{43}$/.test(observationToken)) return;
    const conversation = await this.db.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) return;
    return this.scoped(conversation.tenantId, async (tx, now) => {
      const session = await tx.cdpSession.findUnique({
        where: { tenantId_conversationId: { tenantId: conversation.tenantId, conversationId } }
      });
      if (!session?.observationHash || !equalSecret(session.observationHash, this.hash(observationToken, 'observation'))) return;
      if (await tx.cdpReceipt.findUnique({
        where: { tenantId_eventId: { tenantId: conversation.tenantId, eventId } }
      })) return;
      return this.ingestIn(tx, conversation.tenantId, {
        eventId,
        conversationId,
        source,
        kind,
        channel: source === 'chat' ? 'chat' : 'direct',
        occurredAt: occurredAt.toISOString(),
        attributes: {}
      }, now);
    });
  }

  async erase(tenantId: string, conversationId: string, actorId: string) {
    return this.scoped(tenantId, async (tx, now) => {
      await this.session(tx, tenantId, conversationId);
      await this.eraseIn(tx, tenantId, conversationId, actorId, now);
      return { status: 'erased' };
    });
  }

  private async eraseIn(tx: Tx, tenantId: string, conversationId: string, actorId: string, now: Date) {
    const session = await tx.cdpSession.findUniqueOrThrow({
      where: { tenantId_conversationId: { tenantId, conversationId } }
    });
    const sessions = await tx.cdpSession.findMany({
      where: { tenantId, profileId: session.profileId }
    });
    const ids = sessions.map(item => item.conversationId);
    await tx.cdpProfile.update({
      where: { tenantId_id: { tenantId, id: session.profileId } },
      data: {
        erasedAt: now,
        consentProfiling: false,
        consentAnalytics: false,
        consentMarketing: false,
        consentVersion: { increment: 1 }
      }
    });
    await tx.cdpEvent.deleteMany({ where: { tenantId, profileId: session.profileId } });
    await tx.cdpIdentifier.deleteMany({ where: { tenantId, profileId: session.profileId } });
    await tx.cdpSession.updateMany({
      where: { tenantId, profileId: session.profileId },
      data: { observationHash: null }
    });
    await tx.cdpProof.deleteMany({ where: { tenantId, conversationId: { in: ids } } });
    await tx.profileIdentity.deleteMany({
      where: { tenantId, conversationId: { in: ids } }
    });
    await tx.conversation.updateMany({
      where: { tenantId, id: { in: ids } },
      data: { customerName: null, customerCep: null, preferencesJson: null }
    });
    await tx.conversationTurn.deleteMany({ where: { conversationId: { in: ids } } });
    await tx.cartLine.deleteMany({ where: { conversationId: { in: ids } } });
    await tx.cartMutation.deleteMany({ where: { conversationId: { in: ids } } });
    const checkoutSessions = await tx.checkoutSession.findMany({
      where: { tenantId, conversationId: { in: ids } },
      select: { id: true }
    });
    const checkoutSessionIds = checkoutSessions.map(item => item.id);
    await tx.checkoutSession.updateMany({
      where: { tenantId, id: { in: checkoutSessionIds } },
      data: { addressJson: null, cep: null, paymentToken: null }
    });
    await tx.chatOrder.updateMany({
      where: { tenantId, conversationId: { in: ids } },
      data: { addressJson: '{}' }
    });
    if (checkoutSessionIds.length > 0) {
      await tx.stripeAttempt.updateMany({
        where: { tenantId, sessionId: { in: checkoutSessionIds } },
        data: { email: '' }
      });
    }
    for (const id of ids) {
      await tx.profileErasure.upsert({
        where: { tenantId_conversationId: { tenantId, conversationId: id } },
        create: { tenantId, conversationId: id, erasedAt: now },
        update: { erasedAt: now }
      });
    }
    await this.audit(tx, tenantId, conversationId, actorId, 'erase', {
      linkedSessionCount: ids.length
    }, now);
  }

  private activeEvents(tx: Tx, tenantId: string, profile: CdpProfile, now: Date) {
    if (profile.erasedAt) return [];
    return tx.cdpEvent.findMany({
      where: {
        tenantId,
        profileId: profile.id,
        consentVersion: profile.consentVersion,
        expiresAt: { gt: now }
      },
      orderBy: [{ occurredAt: 'asc' }, { eventId: 'asc' }]
    });
  }

  async profile(tenantId: string, conversationId: string) {
    return this.scoped(tenantId, async (tx, now) => {
      const { profile } = await this.session(tx, tenantId, conversationId);
      const events = await this.activeEvents(tx, tenantId, profile, now);
      const fields: Record<string, { value: string; source: string; eventId: string; occurredAt: string }> = {};
      const priority: Record<string, number> = { storefront: 0, chat: 1, checkout: 2 };
      const sorted = [...events].sort((a, b) =>
        a.occurredAt.getTime() - b.occurredAt.getTime()
        || priority[a.source] - priority[b.source]
        || a.eventId.localeCompare(b.eventId)
      );
      if (profile.consentProfiling) {
        for (const event of sorted) {
          const attributes = JSON.parse(event.attributesJson ?? '{}') as Record<string, string>;
          for (const [field, value] of Object.entries(attributes)) {
            fields[field] = {
              value,
              source: event.source,
              eventId: event.eventId,
              occurredAt: event.occurredAt.toISOString()
            };
          }
        }
      }
      const linked = profile.consentProfiling && !profile.erasedAt
        ? await tx.cdpSession.findMany({
          where: { tenantId, profileId: profile.id },
          orderBy: { conversationId: 'asc' }
        })
        : [];
      const orders = linked.length
        ? await tx.chatOrder.findMany({
          where: {
            tenantId,
            conversationId: { in: linked.map(item => item.conversationId) },
            paymentStatus: {
              in: ['PAID_SANDBOX', 'PAID_STRIPE', 'PARTIALLY_REFUNDED', 'REFUND_PENDING', 'REFUNDED']
            },
            status: { not: 'CANCELADO' },
            confirmedAt: {
              gte: new Date(Math.max(profile.consentAt.getTime(), now.getTime() - CDP_POLICY.retentionDays * DAY)),
              lte: now
            }
          },
          orderBy: { confirmedAt: 'asc' }
        })
        : [];
      const timeline = profile.consentProfiling ? [
        ...events.map(event => ({
          eventId: event.eventId,
          source: event.source,
          kind: event.kind,
          occurredAt: event.occurredAt.toISOString(),
          updatedAt: event.receivedAt.toISOString()
        })),
        ...orders.map(order => ({
          eventId: `order:${order.id}`,
          source: 'checkout',
          kind: 'order',
          occurredAt: order.confirmedAt.toISOString(),
          updatedAt: order.updatedAt.toISOString()
        }))
      ].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.eventId.localeCompare(b.eventId)) : [];
      return {
        profileId: profile.id,
        status: profile.erasedAt ? 'erased' as const : 'available' as const,
        calculatedAt: now.toISOString(),
        consent: {
          profiling: profile.consentProfiling,
          analytics: profile.consentAnalytics,
          marketing: profile.consentMarketing,
          version: profile.consentVersion,
          updatedAt: profile.consentAt.toISOString()
        },
        fields,
        linkedConversationIds: linked.map(item => item.conversationId),
        orderIds: orders.map(order => order.id),
        timeline,
        policy: CDP_POLICY
      };
    });
  }

  async auditTrail(tenantId: string, conversationId: string) {
    return this.scoped(tenantId, async (tx) => {
      await this.session(tx, tenantId, conversationId);
      return tx.cdpAudit.findMany({
        where: { tenantId, conversationId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { action: true, actorId: true, detailsJson: true, createdAt: true }
      });
    });
  }

  async purge(tenantId: string) {
    return this.scoped(tenantId, async (tx, now) => {
      const [events, proofs] = await Promise.all([
        tx.cdpEvent.deleteMany({ where: { tenantId, expiresAt: { lte: now } } }),
        tx.cdpProof.deleteMany({ where: { tenantId, expiresAt: { lte: now } } })
      ]);
      return { expiredEvents: events.count, expiredProofs: proofs.count };
    });
  }
}
