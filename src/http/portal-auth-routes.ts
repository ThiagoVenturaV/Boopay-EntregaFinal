import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { checkBuyerOrigin } from '../security/buyer-session';
import { AccessError, hashToken } from '../security/credentials';
import {
  createPortalSession, newPortalToken, portalCookie, readPortalCookie, requirePortalSession
} from '../security/portal-session';

const roleSchema = z.enum(['admin', 'shops']);

function loadSettings() {
  const { BOOPAY_OIDC_ISSUER: issuer, BOOPAY_OIDC_CLIENT_ID: clientId,
    BOOPAY_OIDC_CLIENT_SECRET: clientSecret, BOOPAY_PORTAL_ORIGIN: origin,
    BOOPAY_OIDC_ADMIN_ACR: adminAcr, BOOPAY_OIDC_ADMIN_SUBJECT: adminSubject } = process.env;
  if (!issuer || !clientId || !clientSecret || !origin) throw new AccessError(503, 'portal_oidc_unconfigured');
  const base = URL.parse(origin);
  const provider = URL.parse(issuer);
  if (!base || !provider) throw new AccessError(503, 'portal_oidc_configuration_invalid');
  if (base.protocol !== 'https:' || provider.protocol !== 'https:' || base.origin !== origin ||
    base.username || base.password || provider.username || provider.password || provider.search || provider.hash) {
    throw new AccessError(503, 'portal_oidc_configuration_invalid');
  }
  return { provider, issuer, clientId, clientSecret, redirect: new URL('/api/portal/auth/callback', base), adminAcr, adminSubject };
}

export function portalAuthRoutes(app: FastifyInstance, db: PrismaClient) {
  app.get('/api/portal/auth/:role/start', async (request, reply) => {
    const role = roleSchema.parse((request.params as { role?: string }).role);
    const settings = loadSettings();
    if (role === 'admin' && !settings.adminAcr && !settings.adminSubject) throw new AccessError(503, 'portal_admin_mfa_unconfigured');
    const oidc = await import('openid-client');
    const config = await oidc.discovery(settings.provider, settings.clientId, settings.clientSecret);
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const token = newPortalToken();
    await db.portalLogin.create({ data: {
      id: hashToken(token), verifier, state, nonce, role, expiresAt: new Date(Date.now() + 5 * 60_000)
    } });
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: settings.redirect.href, scope: 'openid', state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      ...(role === 'admin' && settings.adminAcr ? { acr_values: settings.adminAcr } : {})
    });
    return reply.header('Cache-Control', 'no-store')
      .header('Set-Cookie', portalCookie('boopay_login', token, 300)).redirect(url.href);
  });

  app.get('/api/portal/auth/callback', async (request, reply) => {
    const settings = loadSettings();
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .header('Set-Cookie', portalCookie('boopay_login', '', 0));
    const token = readPortalCookie(request, 'boopay_login');
    if (!token) throw new AccessError(401, 'portal_login_required');
    const id = hashToken(token);
    const login = await db.portalLogin.findUnique({ where: { id } });
    if (!login || login.expiresAt <= new Date()) throw new AccessError(401, 'portal_login_expired');
    const consumed = await db.portalLogin.deleteMany({ where: { id, expiresAt: { gt: new Date() } } });
    if (consumed.count !== 1) throw new AccessError(401, 'portal_login_expired');

    const oidc = await import('openid-client');
    const config = await oidc.discovery(settings.provider, settings.clientId, settings.clientSecret);
    oidc.enableNonRepudiationChecks(config);
    const callback = new URL(settings.redirect);
    callback.search = new URL(request.url, settings.redirect).search;
    const role = roleSchema.parse(login.role);
    const claims = await oidc.authorizationCodeGrant(config, callback, {
      expectedState: login.state, expectedNonce: login.nonce, pkceCodeVerifier: login.verifier
    }).then(result => result.claims(), () => {
      throw new AccessError(401, 'portal_oidc_response_invalid');
    });
    if (!claims?.sub || claims.iss !== settings.issuer) throw new AccessError(401, 'portal_oidc_identity_missing');
    if (role === 'admin') {
      if (settings.adminAcr) {
        if (claims.acr !== settings.adminAcr) throw new AccessError(403, 'portal_admin_mfa_required');
      } else if (!settings.adminSubject || claims.sub !== settings.adminSubject) {
        request.log.info({ role, oidcIssuer: claims.iss, oidcSubject: claims.sub }, 'portal_oidc_denied_subject');
        throw new AccessError(403, 'portal_access_denied');
      }
    }

    const identity = { oidcIssuer: claims.iss, oidcSubject: claims.sub };
    let operator = await db.operator.findUnique({ where: { oidcIssuer_oidcSubject: identity } });
    if (!operator && role === 'admin' && claims.sub === settings.adminSubject) {
      operator = await db.operator.upsert({
        where: { oidcIssuer_oidcSubject: identity }, update: {},
        create: { ...identity, displayName: 'Admin Boopay', tokenHash: hashToken(newPortalToken()), platformAdmin: true }
      });
    }
    if (!operator || operator.revokedAt || operator.passwordHash ||
      (role === 'admin' && !operator.platformAdmin)) {
      request.log.info({ role, oidcIssuer: claims.iss, oidcSubject: claims.sub }, 'portal_oidc_denied_subject');
      throw new AccessError(403, 'portal_access_denied');
    }
    if (role === 'shops' && !await db.operatorGrant.findFirst({
      where: { operatorId: operator.id, role: { in: ['reader', 'writer'] },
        merchant: { tenantId: { not: null }, NOT: { tenantId: 'demo-tenant' }, status: 'ativo' } }
    })) {
      request.log.info({ role, oidcIssuer: claims.iss, oidcSubject: claims.sub }, 'portal_oidc_denied_subject');
      throw new AccessError(403, 'portal_access_denied');
    }

    const cookie = await createPortalSession(db, operator.id, role);
    return reply.header('Set-Cookie', cookie).redirect('/' + role);
  });

  app.get('/api/portal/:role/session', async (request, reply) => {
    const role = roleSchema.parse((request.params as { role?: string }).role);
    const session = await requirePortalSession(db, request, role);
    return reply.header('Cache-Control', 'no-store').send({ name: session.operator.displayName, role });
  });

  app.post('/api/portal/auth/logout', async (request, reply) => {
    checkBuyerOrigin(request, true);
    const token = readPortalCookie(request, 'boopay_portal');
    if (token) await db.portalSession.deleteMany({ where: { tokenHash: hashToken(token) } });
    return reply.header('Cache-Control', 'no-store')
      .header('Set-Cookie', portalCookie('boopay_portal', '', 0)).code(204).send();
  });
}
