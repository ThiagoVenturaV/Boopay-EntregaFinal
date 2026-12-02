import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { buyerAuthRoutes } from '../src/http/buyer-auth-routes';
import { AccessError } from '../src/security/credentials';

test('buyer registration sessions require a recent, verified identity and isolate the account cookie', async t => {
  const app = Fastify();
  t.after(() => app.close());
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AccessError) return reply.code(error.statusCode).send({ error: error.code });
    return reply.send(error);
  });
  let identity = { email: 'qa@example.invalid', email_verified: false, auth_time: Math.floor(Date.now() / 1000),
    firebase: { sign_in_provider: 'password' } } as DecodedIdToken;
  let cookie = '';
  buyerAuthRoutes(app, () => ({
    browser: { apiKey: 'test', authDomain: 'test.example.invalid', projectId: 'test' },
    auth: {
      async verifyIdToken(_value, revoked) { assert.equal(revoked, true); return identity; },
      async createSessionCookie() { return 'account-test-token'; },
      async verifySessionCookie(value, revoked) {
        assert.equal(value, 'account-test-token');
        assert.equal(revoked, true);
        return identity;
      }
    }
  }));
  const options = { method: 'POST' as const, url: '/api/buyers/session', payload: { idToken: 'identity-token' } };
  const rejected = await app.inject({ ...options, headers: { origin: 'https://foreign.example.invalid', 'sec-fetch-site': 'cross-site' } });
  assert.equal(rejected.statusCode, 403);
  assert.equal(rejected.headers['set-cookie'], undefined);
  const unverified = await app.inject(options);
  assert.equal(unverified.statusCode, 403);
  assert.deepEqual(unverified.json(), { error: 'buyer_email_unverified' });
  identity = { ...identity, email_verified: true, auth_time: identity.auth_time - 900 };
  assert.equal((await app.inject(options)).statusCode, 401);
  identity.auth_time = Math.floor(Date.now() / 1000);
  for (const provider of ['password', 'google.com']) {
    identity.firebase.sign_in_provider = provider;
    const session = await app.inject(options);
    assert.equal(session.statusCode, 200);
    assert.deepEqual(session.json(), { email: identity.email });
    const setCookie = String(session.headers['set-cookie']);
    assert.match(setCookie, /boopay_account=account-test-token; Path=\/; HttpOnly; SameSite=Lax; Max-Age=432000/);
    cookie = setCookie.split(';')[0];
  }
  assert.equal((await app.inject({ url: options.url, headers: { cookie: 'boopay_buyer=guest' } })).statusCode, 401);
  assert.equal((await app.inject({ url: options.url, headers: { cookie } })).statusCode, 200);
  identity = { ...identity, name: 'Thiago Ventura' } as DecodedIdToken;
  const named = await app.inject({ url: options.url, headers: { cookie } });
  assert.equal(named.statusCode, 200);
  assert.deepEqual(named.json(), { email: identity.email, name: 'Thiago Ventura' });
  const logout = await app.inject({ method: 'DELETE', url: options.url, headers: { cookie } });
  assert.equal(logout.statusCode, 204);
  assert.match(String(logout.headers['set-cookie']), /Max-Age=0/);
});
