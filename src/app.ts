import { portalRoutes } from './http/portal-routes';
import { buyerAuthRoutes } from './http/buyer-auth-routes';
import { portalAuthRoutes } from './http/portal-auth-routes';
import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { boopayRoutes } from './http/routes';
import { connectionRoutes } from './http/connection-routes';
import { chatRoutes } from './http/chat-routes';
import { AccessError, CredentialService, equalSecret } from './security/credentials';
import { verifySignedRequest } from './security/signed-request';
import { TenantAccess } from './security/tenant-context';
import { operatorRoutes } from './http/operator-routes';
import { playbookRoutes } from './http/playbook-routes';
import { s3Routes } from './http/s3-routes';
import { demoAuthRoutes } from './http/demo-auth-routes';
import { billingRoutes } from './http/billing-routes';
import { RequestMetrics } from './observability/metrics';
import { bearer } from './http/connection-routes';
import { CdpService } from './cdp/service';
import { cdpRoutes } from './http/cdp-routes';
import { shopifyRoutes } from './http/shopify-routes';
import { vtexRoutes } from './http/vtex-routes';
import { ucpCatalogRoutes } from './http/ucp-catalog-routes';
import { registerApiDocumentation } from './http/api-documentation';

export function buildApp(options: { db: PrismaClient; credentialKey: string; adminToken: string; logger?: boolean; logStream?: { write(message: string): void }; now?: () => Date; shopifyTransport?: typeof fetch; vtexTransport?: typeof fetch; groqTransport?: typeof fetch }) {
  const app = Fastify({
    logger: options.logger ? {
      redact: [
        'req.headers.authorization',
        'req.headers.x-api-key',
        'req.headers.idempotency-key',
        'req.headers.x-boopay-signature',
        'req.headers.x-request-id',
        'req.headers.x-boopay-session'
      ],
      serializers: { req: request => ({ method: request.method, url: String(request.url).split('?')[0], hostname: request.hostname }) },
      stream: options.logStream
    } : false,
    bodyLimit: 1024 * 1024,
    genReqId: () => randomUUID()
  });
  const metrics = new RequestMetrics();
  const credentials = new CredentialService(options.db, options.credentialKey, options.now);
  const tenantAccess = new TenantAccess(options.db, options.now);
  const cdp = new CdpService(options.db, options.credentialKey, options.now);

  app.addHook('onRequest', async request => { request.boopayStartedAt = process.hrtime.bigint(); });
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });
  app.addHook('onResponse', async (request, reply) => {
    const startedAt = request.boopayStartedAt;
    if (startedAt === undefined) return;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    metrics.observe(request.method, request.routeOptions.url || 'unmatched', reply.statusCode, durationMs);
  });
  app.get('/v1/admin/observability/metrics', async (request, reply) => {
    if (options.adminToken.length < 32 || !equalSecret(bearer(request), options.adminToken))
      throw new AccessError(401, 'invalid_admin_credentials');
    reply.header('Cache-Control', 'no-store');
    return metrics.snapshot();
  });

  app.removeContentTypeParser('application/json');
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    request.boopayRawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
    parseJson(request, body.toString('utf8'), done);
  });
  const signedRoutes = new Set([
    '/v1/admin/catalog/sync',
    '/v1/events',
    '/v1/storefront/order-status',
    '/v1/integrations/health',
    '/v1/profile/timeline',
    '/v1/catalog/search',
    '/v1/analytics/funnel'
  ]);
  app.addHook('preHandler', async request => {
    if (signedRoutes.has(request.routeOptions.url || ''))
      await verifySignedRequest(request, credentials);
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AccessError) return reply.code(error.statusCode).send({ error: error.code });
    if (error instanceof ZodError) return reply.code(400).send({ error: 'invalid_payload' });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ error: 'invalid_request' });
    // Somente código/correlação; não serializar corpo, credenciais nem erro do banco.
    request.log.error({ requestId: request.id }, 'request_failed');
    return reply.code(500).send({ error: 'internal_error' });
  });
  registerApiDocumentation(app);
  connectionRoutes(app, credentials, options.adminToken);
  operatorRoutes(app, credentials, tenantAccess, options.adminToken);
  playbookRoutes(app, options.db, tenantAccess);
  demoAuthRoutes(app, tenantAccess);
  portalAuthRoutes(app, options.db);
  buyerAuthRoutes(app);
  portalRoutes(app, options.db, tenantAccess);
  shopifyRoutes(app, credentials, tenantAccess, options.shopifyTransport ?? fetch);
  vtexRoutes(app, credentials, tenantAccess, options.vtexTransport ?? fetch);
  ucpCatalogRoutes(app, options.db, options.credentialKey, credentials, {
    vtex: options.vtexTransport, shopify: options.shopifyTransport
  });
  billingRoutes(app);
  app.register(boopayRoutes, { db: options.db, adminToken: options.adminToken });
  app.register(chatRoutes, { db: options.db, credentials, cdp, access: tenantAccess, adminToken: options.adminToken,
    vtexTransport: options.vtexTransport, shopifyTransport: options.shopifyTransport, groqTransport: options.groqTransport });
  s3Routes(app, options.db, tenantAccess, options.adminToken, cdp);
  cdpRoutes(app, cdp, tenantAccess);
  return { app, credentials, tenantAccess };
}
