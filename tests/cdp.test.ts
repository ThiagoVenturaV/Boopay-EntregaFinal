import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { resolveIdentity } from '../src/cdp/identity';
import { stableJson } from '../src/cdp/contracts';
import { CdpService } from '../src/cdp/service';
import { buildApp } from '../src/app';
import { migrateDeploy } from './helpers/test-database';

test('contatos informados não resolvem identidade sem prova verificada', () => {
  const claims = [
    { tenantId: 'store-a', conversationId: 'conversation-a', email: 'same@example.invalid', phone: '+5511999999999' },
    { tenantId: 'store-a', conversationId: 'conversation-b', email: 'same@example.invalid', phone: '+5511999999999' }
  ];
  assert.equal(resolveIdentity(claims, 'store-a').length, 2);
  assert.equal(resolveIdentity([
    { tenantId: 'store-a', conversationId: 'case-a', verifiedSubject: { provider: 'login', subject: 'Subject' } },
    { tenantId: 'store-a', conversationId: 'case-b', verifiedSubject: { provider: 'login', subject: 'subject' } }
  ], 'store-a').length, 2);
  assert.equal(stableJson({ b: 2, a: 1 }), stableJson({ a: 1, b: 2 }));
});

const databaseUrl = process.env.TEST_DATABASE_URL;
test('CDP persistente: vínculo, linhagem, consentimento, isolamento e exclusão', {
  skip: !databaseUrl,
  timeout: 180000
}, async () => {
  const schema = 'cdp_' + randomUUID().replaceAll('-', '');
  const url = new URL(databaseUrl!);
  url.searchParams.set('schema', schema);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  let now = new Date('2026-11-01T10:00:00.000Z');
  const secret = '1'.repeat(64);
  const cdp = new CdpService(db, secret, () => now);
  const app = buildApp({ db, credentialKey: secret, adminToken: 'a'.repeat(40), now: () => new Date() });
  const tenantId = 'cdp-store-a';
  const otherTenantId = 'cdp-store-b';
  const conversation = (tenantId: string, id = randomUUID()) =>
    db.conversation.create({ data: { id, tenantId } });
  const consent = (tenant: string, id: string, profiling = true, analytics = true) =>
    cdp.consent(tenant, id, 'synthetic-operator', {
      profiling,
      analytics,
      marketing: false,
      policyVersion: 'consent-v1',
      evidenceRef: 'synthetic-evidence'
    });
  const proof = (tenant: string, id: string, subject: string) =>
    cdp.issueProof(tenant, 'synthetic-verifier', {
      conversationId: id,
      provider: 'test_login',
      subject,
      evidenceRef: 'synthetic-login'
    });
  const event = (id: string, eventId: string, source: 'chat' | 'checkout', displayName: string) => ({
    eventId,
    conversationId: id,
    source,
    kind: 'attributes',
    channel: source === 'chat' ? 'chat' : 'direct',
    occurredAt: now.toISOString(),
    attributes: { displayName }
  });

  try {
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    migrateDeploy(url.toString());

    const first = await conversation(tenantId);
    const second = await conversation(tenantId);
    const otherStore = await conversation(otherTenantId);
    await consent(tenantId, first.id);
    await consent(tenantId, second.id);
    await consent(otherTenantId, otherStore.id);
    const consentAudit = await cdp.auditTrail(tenantId, first.id);
    assert.equal(consentAudit.length, 1);
    assert.equal(consentAudit[0].actorId, 'synthetic-operator');
    const consentDetails = JSON.parse(consentAudit[0].detailsJson) as {
      profiling: boolean;
      policyVersion: string;
      evidenceRefHash: string;
    };
    assert.equal(consentDetails.profiling, true);
    assert.equal(consentDetails.policyVersion, 'consent-v1');
    assert.notEqual(consentDetails.evidenceRefHash, 'synthetic-evidence');

    const firstLink = await cdp.link(tenantId, first.id, 'operator-a', (await proof(tenantId, first.id, 'subject-1')).token);
    await cdp.ingest(tenantId, event(second.id, 'chat-event', 'chat', 'Nome do chat'));
    const secondProof = await proof(tenantId, second.id, 'subject-1');
    await assert.rejects(cdp.link(tenantId, first.id, 'operator-a', secondProof.token), /identity_proof_required/);
    const secondLink = await cdp.link(tenantId, second.id, 'operator-a', secondProof.token);
    assert.equal(firstLink.profileId, secondLink.profileId);
    await assert.rejects(cdp.link(tenantId, second.id, 'operator-a', secondProof.token), /identity_proof_required/);

    const latest = event(first.id, 'checkout-event', 'checkout', 'Nome do checkout');
    assert.deepEqual(await Promise.all([
      cdp.ingest(tenantId, latest),
      cdp.ingest(tenantId, latest)
    ]).then(results => results.map(result => result.duplicate).sort()), [false, true]);
    await assert.rejects(
      cdp.ingest(tenantId, { ...latest, attributes: { displayName: 'Conflito' } }),
      /event_id_conflict/
    );
    const paymentSession = await db.checkoutSession.create({
      data: {
        conversationId: second.id,
        tenantId,
        status: 'requires_information',
        cep: '12345-678',
        addressJson: JSON.stringify({ street: 'Rua Sintética, 10', cep: '12345-678' }),
        paymentToken: 'synthetic-payment-token',
        totalCents: 5000
      }
    });
    const paymentIntentId = `pi_${randomUUID().replaceAll('-', '')}`;
    await db.stripeAttempt.create({
      data: {
        paymentIntentId,
        sessionId: paymentSession.id,
        tenantId,
        email: 'buyer@example.invalid',
        amountMinor: 5000,
        currency: 'brl'
      }
    });
    await db.chatOrder.create({
      data: {
        id: 'CDP-ORDER-1',
        tenantId,
        conversationId: second.id,
        checkoutSessionId: paymentSession.id,
        source: 'demo',
        deliveryType: 'pickup',
        addressJson: JSON.stringify({ street: 'Rua Sintética, 10', cep: '12345-678' }),
        paymentMethod: 'pix_sandbox',
        paymentStatus: 'PAID_SANDBOX',
        subtotalCents: 5000,
        shippingCents: 0,
        totalCents: 5000,
        itemsJson: '[]',
        quoteHash: 'synthetic-quote',
        confirmedAt: now
      }
    });
    const profile = await cdp.profile(tenantId, first.id);
    assert.equal(profile.fields.displayName.value, 'Nome do checkout');
    assert.deepEqual(profile.linkedConversationIds.sort(), [first.id, second.id].sort());
    assert.deepEqual(profile.timeline.map(item => item.eventId).sort(), ['chat-event', 'checkout-event', 'order:CDP-ORDER-1'].sort());

    const tenantScopedIdentifier = await cdp.link(
      otherTenantId,
      otherStore.id,
      'operator-b',
      (await proof(otherTenantId, otherStore.id, 'subject-1')).token
    );
    assert.notEqual(tenantScopedIdentifier.profileId, profile.profileId);
    await cdp.ingest(otherTenantId, event(otherStore.id, 'chat-event', 'chat', 'Outra loja'));
    assert.equal((await cdp.profile(otherTenantId, otherStore.id)).timeline.length, 1);
    assert.equal((await cdp.profile(tenantId, first.id)).timeline.length, 3);

    const merchant = await db.merchant.create({
      data: {
        nome: 'Loja CDP',
        razao_social: 'Loja sintética',
        email: `${randomUUID()}@example.invalid`,
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId,
        status: 'ativo'
      }
    });
    const { token } = await app.tenantAccess.provision({
      display_name: 'Leitor CDP',
      grants: [{ merchant_id: merchant.id, role: 'reader' }]
    });
    const writer = await app.tenantAccess.provision({
      display_name: 'Escritor CDP',
      grants: [{ merchant_id: merchant.id, role: 'writer' }]
    });
    const journeyConversation = await conversation(tenantId);
    const buyerConsentResponse = await app.app.inject({
      method: 'POST',
      url: `/api/conversations/${journeyConversation.id}/consent`,
      payload: { profiling: true, analytics: true, marketing: false }
    });
    assert.equal(buyerConsentResponse.statusCode, 200);
    assert.equal(buyerConsentResponse.headers['cache-control'], 'no-store');
    const observationToken = buyerConsentResponse.json<{ observationToken: string }>().observationToken;
    assert.equal(typeof observationToken, 'string');
    const catalogResponse = await app.app.inject({
      method: 'GET',
      url: `/api/catalog/products?conversationId=${journeyConversation.id}&source=demo`,
      headers: { 'x-boopay-session': observationToken }
    });
    assert.equal(catalogResponse.statusCode, 200);
    const checkoutResponse = await app.app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      headers: { 'x-boopay-session': observationToken },
      payload: { conversationId: journeyConversation.id }
    });
    assert.equal(checkoutResponse.statusCode, 200);
    const journeyEvents = await db.cdpEvent.findMany({
      where: { tenantId, conversationId: journeyConversation.id },
      select: { source: true }
    });
    assert.deepEqual(journeyEvents.map(item => item.source).sort(), ['checkout', 'storefront']);

    const revocationResponse = await app.app.inject({
      method: 'POST',
      url: `/api/conversations/${journeyConversation.id}/consent`,
      payload: { profiling: false, analytics: false, marketing: false }
    });
    assert.equal(revocationResponse.statusCode, 200);
    assert.equal(revocationResponse.json<{ observationToken: string | null }>().observationToken, null);
    await app.app.inject({
      method: 'GET',
      url: `/api/catalog/products?conversationId=${journeyConversation.id}&source=demo`,
      headers: { 'x-boopay-session': observationToken }
    });
    assert.equal(await db.cdpEvent.count({ where: { tenantId, conversationId: journeyConversation.id } }), 0);

    const profile360Response = await app.app.inject({
      method: 'GET',
      url: `/api/profile/${first.id}`,
      headers: { authorization: `Bearer ${writer.token}` }
    });
    assert.equal(profile360Response.statusCode, 200);
    assert.equal(profile360Response.json().monetaryCents, 5000);
    assert.equal(profile360Response.json().carts.open, 1);
    assert.equal(profile360Response.json().cdp.timeline.length, 3);
    const base = `/v1/operator/stores/${merchant.id}/cdp`;
    const proofPayload = {
      conversationId: first.id,
      provider: 'test_login',
      subject: 'subject-1',
      evidenceRef: 'synthetic-login'
    };
    const forbiddenProof = await app.app.inject({
      method: 'POST',
      url: base + '/proofs',
      headers: { authorization: `Bearer ${token}` },
      payload: proofPayload
    });
    assert.equal(forbiddenProof.statusCode, 403);
    const issuedProof = await app.app.inject({
      method: 'POST',
      url: base + '/proofs',
      headers: { authorization: `Bearer ${writer.token}` },
      payload: proofPayload
    });
    assert.equal(issuedProof.statusCode, 200);
    const route = await app.app.inject({
      method: 'GET',
      url: base + `/profiles/${first.id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(route.statusCode, 200);
    assert.equal(route.headers['cache-control'], 'no-store');
    const otherMerchant = await db.merchant.create({
      data: {
        nome: 'Outra loja CDP',
        razao_social: 'Loja sintética',
        email: `${randomUUID()}@example.invalid`,
        consumer_key: 'unused',
        consumer_secretHash: 'unused',
        tenantId: otherTenantId,
        status: 'ativo'
      }
    });
    const outsider = await app.tenantAccess.provision({
      display_name: 'Operador de outra loja',
      grants: [{ merchant_id: otherMerchant.id, role: 'writer' }]
    });
    const denied = await app.app.inject({
      method: 'GET',
      url: base + `/profiles/${first.id}`,
      headers: { authorization: `Bearer ${outsider.token}` }
    });
    assert.equal(denied.statusCode, 403);

    await cdp.erase(tenantId, first.id, 'synthetic-operator');
    assert.equal((await cdp.profile(tenantId, second.id)).status, 'erased');
    assert.equal(await db.cdpEvent.count({ where: { tenantId, profileId: profile.profileId } }), 0);
    assert.equal(await db.cdpIdentifier.count({ where: { tenantId, profileId: profile.profileId } }), 0);
    assert.equal(await db.chatOrder.count({ where: { id: 'CDP-ORDER-1' } }), 1);
    assert.equal((await db.chatOrder.findUniqueOrThrow({
      where: { id: 'CDP-ORDER-1' },
      select: { addressJson: true }
    })).addressJson, '{}');
    assert.deepEqual(await db.checkoutSession.findUniqueOrThrow({
      where: { id: paymentSession.id },
      select: { addressJson: true, cep: true, paymentToken: true }
    }), { addressJson: null, cep: null, paymentToken: null });
    assert.equal((await db.stripeAttempt.findUniqueOrThrow({
      where: { paymentIntentId },
      select: { email: true }
    })).email, '');
    assert.equal((await cdp.ingest(tenantId, latest)).projected, false);
  } finally {
    await app.app.close();
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.$disconnect();
  }
});
