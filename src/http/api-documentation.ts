import { join } from 'node:path';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';

export function registerApiDocumentation(app: FastifyInstance) {
  app.register(swagger, {
    mode: 'static',
    specification: { path: join(__dirname, 'openapi.yaml'), baseDir: __dirname }
  });
  app.register(swaggerUi, {
    routePrefix: '/api/docs',
    staticCSP: true,
    theme: { title: 'API Boopay | Swagger' },
    uiConfig: { docExpansion: 'list', persistAuthorization: false, supportedSubmitMethods: ['get'] }
  });
}
