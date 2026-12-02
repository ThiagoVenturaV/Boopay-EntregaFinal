import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkBuyerOrigin } from '../security/buyer-session';
import { AccessError } from '../security/credentials';

const sessionSeconds = 5 * 24 * 60 * 60;
const tokenInput = z.object({ idToken: z.string().min(1).max(8192) }).strict();

type BuyerIdentity = Pick<Auth, 'verifyIdToken' | 'createSessionCookie' | 'verifySessionCookie'>;
type BrowserConfig = { apiKey: string; authDomain: string; projectId: string };
type BuyerProvider = { browser: BrowserConfig; auth: BuyerIdentity };

function buyerProvider(): BuyerProvider | undefined {
  if (process.env.NODE_ENV === 'production' && process.env.FIREBASE_AUTH_EMULATOR_HOST) return;
  const { BOOPAY_BUYER_FIREBASE_API_KEY: apiKey, BOOPAY_BUYER_FIREBASE_AUTH_DOMAIN: authDomain,
    BOOPAY_BUYER_FIREBASE_PROJECT_ID: projectId, BOOPAY_BUYER_FIREBASE_CLIENT_EMAIL: clientEmail,
    BOOPAY_BUYER_FIREBASE_PRIVATE_KEY: privateKey } = process.env;
  if (!apiKey || !authDomain || !projectId || !clientEmail || !privateKey) return;
  const name = 'boopay-buyer-auth';
  const app = getApps().find(candidate => candidate.name === name) ?? initializeApp({
    projectId, credential: cert({ projectId, clientEmail, privateKey: privateKey.replace(/\\n/g, '\n') })
  }, name);
  return { browser: { apiKey, authDomain, projectId }, auth: getAuth(app) };
}

function buyerProfile(claims: DecodedIdToken) {
  if (!claims.email || !claims.email_verified) throw new AccessError(403, 'buyer_email_unverified');
  if (!['password', 'google.com'].includes(claims.firebase?.sign_in_provider))
    throw new AccessError(403, 'buyer_provider_not_allowed');
  const name = typeof claims.name === 'string' ? claims.name.trim() : '';
  return name ? { email: claims.email, name } : { email: claims.email };
}

function cookieName() {
  return process.env.NODE_ENV === 'production' ? '__Host-boopay_account' : 'boopay_account';
}

function setSessionCookie(reply: FastifyReply, value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  reply.header('Set-Cookie', cookieName() + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + secure);
}

function sessionCookie(request: FastifyRequest) {
  const prefix = cookieName() + '=';
  const matches = (request.headers.cookie ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : undefined;
}

async function verifyClaims(verify: () => Promise<DecodedIdToken>) {
  try {
    return await verify();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code && ['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked',
      'auth/session-cookie-expired', 'auth/session-cookie-revoked', 'auth/user-disabled',
      'auth/user-not-found', 'auth/invalid-id-token', 'auth/invalid-session-cookie'].includes(code))
      throw new AccessError(401, 'invalid_buyer_account_session');
    throw new AccessError(503, 'buyer_auth_unavailable');
  }
}

export function buyerAuthRoutes(app: FastifyInstance, provider = buyerProvider) {
  function requireProvider() {
    const configured = provider();
    if (!configured) throw new AccessError(503, 'buyer_auth_unavailable');
    return configured;
  }

  app.get('/api/buyers/config', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return requireProvider().browser;
  });

  app.post('/api/buyers/session', { bodyLimit: 12 * 1024 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    checkBuyerOrigin(request, true);
    const { idToken } = tokenInput.parse(request.body);
    const { auth } = requireProvider();
    const claims = await verifyClaims(() => auth.verifyIdToken(idToken, true));
    if (!Number.isFinite(claims.auth_time) || claims.auth_time < Date.now() / 1000 - 300)
      throw new AccessError(401, 'buyer_reauthentication_required');
    const profile = buyerProfile(claims);
    try {
      setSessionCookie(reply, await auth.createSessionCookie(idToken, { expiresIn: sessionSeconds * 1000 }), sessionSeconds);
    } catch {
      throw new AccessError(503, 'buyer_auth_unavailable');
    }
    return profile;
  });

  app.get('/api/buyers/session', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const token = sessionCookie(request);
    if (!token) throw new AccessError(401, 'invalid_buyer_account_session');
    const { auth } = requireProvider();
    return buyerProfile(await verifyClaims(() => auth.verifySessionCookie(token, true)));
  });

  app.delete('/api/buyers/session', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    checkBuyerOrigin(request, true);
    setSessionCookie(reply, '', 0);
    return reply.code(204).send();
  });
}
