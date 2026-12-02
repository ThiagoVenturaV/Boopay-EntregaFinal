import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { discoverOffers, discoveryQuery, storefrontPriceLimit } from '../commerce/discovery';
import { checkoutProtocolVersions } from '../commerce/protocol-version';
import { catalogLookup, catalogProduct, catalogProductDetail, catalogVariant, readUcpProducts } from '../commerce/ucp-catalog';
import { equalSecret, hashToken, type CredentialService } from '../security/credentials';
import { checkoutCapability, ucpCheckoutRoutes } from './ucp-checkout-routes';
import { fulfillmentCapability, updateUcpDelivery } from '../commerce/ucp-checkout-delivery';

const searchCapability = 'dev.ucp.shopping.catalog.search';
const lookupCapability = 'dev.ucp.shopping.catalog.lookup';
const release = checkoutProtocolVersions.ucp;
const spec = 'https://ucp.dev/' + release;
const agentVersion = z.object({
  version: z.iso.date(), config: z.object({ supports_multi_group: z.boolean().optional() }).optional()
});
const httpsUrl = z.string().max(512).refine(value => {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash;
});
const platformProfile = z.object({ ucp: z.object({
  version: z.iso.date(),
  services: z.record(z.string(), z.unknown()),
  payment_handlers: z.record(z.string(), z.unknown()),
  capabilities: z.record(z.string(), z.array(agentVersion).max(15)).optional()
}) });
const sites = z.array(z.object({
  origin: httpsUrl.refine(value => new URL(value).origin === value),
  merchantId: z.number().int().positive().max(2_147_483_647),
  checkout: z.object({ termsUrl: httpsUrl, privacyUrl: httpsUrl }).strict().optional(),
  platforms: z.array(z.object({
    url: httpsUrl, bearerSha256: z.string().regex(/^[0-9a-f]{64}$/),
    checkoutApiKeySha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    validUntil: z.iso.datetime(), profile: platformProfile
  }).strict()).min(1).max(10)
}).strict()).max(100);

const catalogCriteria = z.object({
  context: z.object({ currency: z.string().regex(/^[A-Z]{3}$/).optional() }).optional(),
  filters: z.object({ price: z.object({
    min: storefrontPriceLimit.optional(), max: storefrontPriceLimit.optional()
  }).strict().refine(value => (value.min !== undefined || value.max !== undefined) &&
    (value.min === undefined || value.max === undefined || value.min <= value.max)).optional() }).strict().optional()
});
const searchRequest = catalogCriteria.extend({
  query: z.string().trim().min(1).max(200).optional(),
  pagination: z.object({
    limit: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    cursor: z.string().max(80).optional()
  }).strict().optional()
});
const identifier = z.string().min(1).max(100);
const batchLimit = 20;
const lookupRequest = catalogCriteria.extend({ ids: z.array(identifier).min(1).max(batchLimit) });
const optionText = z.string().min(1).max(200);
const productRequest = catalogCriteria.extend({
  id: identifier,
  selected: z.array(z.object({ name: optionText, label: optionText })).max(20)
    .refine(options => new Set(options.map(option => option.name)).size === options.length).optional(),
  preferences: z.array(optionText).max(20).optional()
});

function useConfiguredSites(value: string | undefined) {
  if (!value) return new Map<string, z.infer<typeof sites>[number]>();
  let input: unknown;
  try {
    input = JSON.parse(value);
  } catch {
    throw new Error('invalid_ucp_catalog_configuration');
  }
  const config = sites.safeParse(input);
  if (!config.success) throw new Error('invalid_ucp_catalog_configuration');
  const entries = config.data.map(site => [new URL(site.origin).hostname, site] as const);
  if (new Set(entries.map(([host]) => host)).size !== entries.length) throw new Error('duplicate_ucp_catalog_hostname');
  const platforms = config.data.flatMap(site => site.platforms);
  const checkoutKeys = platforms.flatMap(platform => platform.checkoutApiKeySha256 ?? []);
  const catalogKeys = new Set(platforms.map(platform => platform.bearerSha256));
  if (new Set(checkoutKeys).size !== checkoutKeys.length || checkoutKeys.some(key => catalogKeys.has(key))) {
    throw new Error('reused_ucp_checkout_key');
  }
  return new Map(entries);
}

const metadata = (capability: string) => ({ version: release, capabilities: { [capability]: [{ version: release }] } });
function priceInBrl(criteria: z.infer<typeof catalogCriteria>) {
  return criteria.context?.currency === 'BRL' ? criteria.filters?.price : undefined;
}
function ignoredPriceMessage(criteria: z.infer<typeof catalogCriteria>) {
  if (!criteria.filters?.price || priceInBrl(criteria)) return {};
  return { messages: [{ type: 'info', code: 'price_filter_ignored', content: 'O filtro de preço exige moeda BRL.' }] };
}
const issue = (code: string, content: string) => ({
  ucp: { version: release, status: 'error' }, messages: [{ type: 'error', code, content }]
});

export function ucpCatalogRoutes(
  app: FastifyInstance, db: PrismaClient, cursorKey: string, credentials: CredentialService,
  transports: Parameters<typeof updateUcpDelivery>[3]
) {
  const configured = useConfiguredSites(process.env.BOOPAY_UCP_CATALOG_STORES);
  if (!configured.size) return;
  async function getSite(request: FastifyRequest) {
    const site = configured.get(request.headers.host?.toLowerCase() ?? '');
    if (!site) return null;
    const merchant = await db.merchant.findFirst({
      where: { id: site.merchantId, status: 'ativo', tenantId: { not: 'demo-tenant' } }, select: { id: true }
    });
    return merchant ? site : null;
  }
  app.get('/.well-known/ucp', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const site = await getSite(request);
    if (!site) return reply.code(404).send(issue('not_found', 'Catálogo indisponível.'));
    return { ucp: { version: release, services: { 'dev.ucp.shopping': [{
      version: release, spec: spec + '/specification/overview', transport: 'rest',
      endpoint: site.origin + '/ucp', schema: spec + '/services/shopping/rest.openapi.json'
    }] }, capabilities: {
      [searchCapability]: [{
        version: release, spec: spec + '/specification/catalog/search', schema: spec + '/schemas/shopping/catalog_search.json'
      }],
      [lookupCapability]: [{
        version: release, spec: spec + '/specification/catalog/lookup', schema: spec + '/schemas/shopping/catalog_lookup.json'
      }]
    }, payment_handlers: {} } };
  });

  async function authorizePlatform(request: FastifyRequest, reply: FastifyReply, capability: string) {
    reply.header('Cache-Control', 'no-store');
    const site = await getSite(request);
    const checkout = capability === checkoutCapability;
    if (!site || (checkout && !site.checkout)) {
      reply.code(404).send(issue('not_found', 'Operação indisponível para este domínio.'));
      return null;
    }
    const advertisement = request.headers['ucp-agent'];
    const profileUrl = typeof advertisement === 'string' && /^profile="([^"]+)"$/.exec(advertisement.trim())?.[1];
    const token = checkout ? request.headers['x-api-key'] : /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    const tokenHash = typeof token === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(token) ? hashToken(token) : '';
    const platform = site.platforms.find(candidate => {
      const expected = checkout ? candidate.checkoutApiKeySha256 : candidate.bearerSha256;
      return candidate.url === profileUrl && expected && equalSecret(expected, tokenHash);
    });
    if (!platform || Date.parse(platform.validUntil) <= Date.now()) {
      reply.code(401).send(issue('unauthorized', 'Plataforma sem acesso a esta operação.'));
      return null;
    }
    if (platform.profile.ucp.version !== release) {
      reply.code(400).send(issue('version_unsupported', 'Revisão UCP incompatível.'));
      return null;
    }
    if (!platform.profile.ucp.capabilities?.[capability]?.some(version => version.version === release)) {
      reply.code(400).send(issue('capabilities_incompatible', 'Capacidade UCP indisponível.'));
      return null;
    }
    return { site, platform };
  }

  if ([...configured.values()].some(site => site.checkout)) {
    ucpCheckoutRoutes(app, db, credentials, async (request, reply) => {
      const auth = await authorizePlatform(request, reply, checkoutCapability);
      if (!auth?.site.checkout) return null;
      const owner = createHmac('sha256', cursorKey).update(JSON.stringify([
        'ucp-platform-checkout', auth.site.origin, auth.site.merchantId, auth.platform.url
      ])).digest('hex');
      const delivery = auth.platform.profile.ucp.capabilities?.[fulfillmentCapability]?.find(entry => entry.version === release);
      return { owner, merchantId: auth.site.merchantId, canQuoteDelivery: Boolean(delivery),
        multiGroup: delivery?.config?.supports_multi_group === true, ...auth.site.checkout };
    }, transports);
  }

  app.post('/ucp/catalog/search', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const auth = await authorizePlatform(request, reply, searchCapability);
    if (!auth) return reply;
    const { site, platform } = auth;
    const parsed = searchRequest.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send(issue('invalid_request', 'Critérios de busca inválidos.'));
    const { query, pagination } = parsed.data;
    const price = priceInBrl(parsed.data);
    if (!query && !price) return reply.code(400).send(issue('invalid_request', 'Informe um termo de busca ou uma faixa em BRL.'));
    const limit = Math.min(pagination?.limit ?? 10, 50);
    const queryKey = JSON.stringify([site.origin, platform.url, query ?? '', price?.min ?? null, price?.max ?? null, limit]);
    const cursorFor = (page: number) => page + '.' + createHmac('sha256', cursorKey)
      .update('ucp-catalog:' + queryKey + ':' + page).digest('base64url');
    const cursor = pagination?.cursor;
    const page = cursor === undefined ? 1 : Number(/^(\d{1,4})\.[a-zA-Z0-9_-]{43}$/.exec(cursor)?.[1]);
    if (!Number.isInteger(page) || page < 1 || page > 1000 || (cursor && !equalSecret(cursor, cursorFor(page)))) {
      return reply.code(400).send(issue('invalid_request', 'Cursor de busca inválido.'));
    }
    const result = await discoverOffers(db, discoveryQuery.parse({
      q: query, merchantId: site.merchantId, page, limit, minPriceCents: price?.min, maxPriceCents: price?.max
    }), true);
    const hasNext = result.hasMore && page < 1000;
    return {
      ucp: metadata(searchCapability),
      products: result.items.map(item => ({
        ...catalogProduct(item, item.priceRange?.min ?? item.priceCents, item.priceRange?.max ?? item.priceCents),
        variants: [catalogVariant(item)]
      })),
      pagination: { has_next_page: hasNext, ...(hasNext && { cursor: cursorFor(page + 1) }) },
      ...ignoredPriceMessage(parsed.data)
    };
  });

  app.post('/ucp/catalog/lookup', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const auth = await authorizePlatform(request, reply, lookupCapability);
    if (!auth) return reply;
    const input = request.body as { ids?: unknown } | null;
    if (Array.isArray(input?.ids) && input.ids.length > batchLimit) {
      return reply.code(400).send(issue('request_too_large', 'Informe até 20 identificadores.'));
    }
    const parsed = lookupRequest.safeParse(input);
    if (!parsed.success) return reply.code(400).send(issue('invalid_request', 'Identificadores de catálogo inválidos.'));
    const products = await readUcpProducts(db, auth.site.merchantId, parsed.data.ids);
    return {
      ucp: metadata(lookupCapability), products: catalogLookup(parsed.data.ids, products, priceInBrl(parsed.data)),
      ...ignoredPriceMessage(parsed.data)
    };
  });

  app.post('/ucp/catalog/product', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const auth = await authorizePlatform(request, reply, lookupCapability);
    if (!auth) return reply;
    const parsed = productRequest.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send(issue('invalid_request', 'Consulta de produto inválida.'));
    const { id, selected, preferences } = parsed.data;
    const products = await readUcpProducts(db, auth.site.merchantId, [id]);
    const variants = products.get(id.split(':')[0]);
    const product = variants && catalogProductDetail(id, variants, selected, preferences, priceInBrl(parsed.data));
    if (product) return { ucp: metadata(lookupCapability), product, ...ignoredPriceMessage(parsed.data) };
    return {
      ucp: { ...metadata(lookupCapability), status: 'error' },
      messages: [{ type: 'error', code: 'not_found', content: 'Produto indisponível.', severity: 'unrecoverable' }]
    };
  });
}
