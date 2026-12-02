import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AccessError } from '../security/credentials';
import { demoAuthEnabled } from '../security/demo-auth';
import { TenantAccess } from '../security/tenant-context';
import { bearer } from './connection-routes';

const loginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(12).max(200)
}).strict();

export function demoAuthRoutes(app: FastifyInstance, access: TenantAccess) {
  app.get('/api/auth/demo/status', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { enabled: demoAuthEnabled() };
  });

  app.post('/api/auth/demo/login', async (request, reply) => {
    if (!demoAuthEnabled()) throw new AccessError(403, 'demo_auth_disabled');
    const input = loginSchema.parse(request.body);
    const session = await access.loginWithPassword(input.email, input.password);
    reply.header('Cache-Control', 'no-store');
    return {
      operator_id: session.operator_id,
      email: session.email,
      display_name: session.display_name,
      token: session.token,
      token_type: 'operator_bearer'
    };
  });

  app.get('/api/auth/demo/me', async (request, reply) => {
    if (!demoAuthEnabled()) throw new AccessError(403, 'demo_auth_disabled');
    const operator = await access.authenticate(bearer(request));
    reply.header('Cache-Control', 'no-store');
    return {
      operator_id: operator.id,
      email: operator.email,
      display_name: operator.displayName
    };
  });
}
