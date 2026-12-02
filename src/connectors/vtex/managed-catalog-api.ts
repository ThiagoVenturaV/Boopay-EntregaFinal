import { z } from 'zod';
import { AccessError } from '../../security/credentials';
import { readProviderJson } from '../../http/read-provider-json';
import { catalogVariationSchema } from '../../http/catalog-contract';

const positiveId = z.number().int().positive().max(2_147_483_647);
export const vtexAccount = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
export const vtexKeys = z.object({
  appKey: z.string().min(1).max(256).regex(/^[\x21-\x7e]+$/),
  appToken: z.string().min(1).max(2048).regex(/^[\x21-\x7e]+$/)
});
export const vtexConnectionInput = vtexKeys.extend({
  account: vtexAccount,
  salesChannel: positiveId,
  seller: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
}).strict();

type VtexCredentials = z.infer<typeof vtexConnectionInput>;
const channelList = z.array(z.object({
  Id: positiveId,
  IsActive: z.boolean(),
  CountryCode: z.string().nullish(),
  CurrencyCode: z.string().nullish()
}));
const skuSchema = z.object({
  Id: positiveId,
  ProductId: positiveId,
  ProductName: z.string().trim().min(1).max(500),
  IsActive: z.boolean(),
  IsProductActive: z.boolean(),
  ProductIsVisible: z.boolean(),
  IsGiftCardRecharge: z.boolean().optional(),
  DetailUrl: z.string().min(1).max(2048),
  SalesChannels: z.array(positiveId),
  SkuSellers: z.array(z.object({ SellerId: z.string(), IsActive: z.boolean() })),
  Images: z.array(z.object({ ImageUrl: z.string() })).nullish(),
  SkuSpecifications: z.array(z.object({
    FieldName: z.string().max(100), FieldValues: z.array(z.string().max(200))
  })).nullish(),
  AlternateIds: z.object({ RefId: z.string().max(200).nullish(), Ean: z.string().max(200).nullish() }).nullish()
});
const simulation = z.object({
  items: z.array(z.object({
    id: z.string(),
    seller: z.string(),
    quantity: z.number().int(),
    availability: z.string().min(1),
    sellingPrice: z.number().int().nonnegative().nullish(),
    priceDefinition: z.object({ total: z.number().int().nonnegative() }).nullish()
  })).max(1)
});
const pageSize = 6;
export type VtexImportedSku = {
  productId: number;
  name: string;
  url: string;
  images: string[];
  variation: z.infer<typeof catalogVariationSchema>;
};

export function vtexOrigin(account: string) {
  return 'https://' + vtexAccount.parse(account) + '.vtexcommercestable.com.br';
}

export async function requestVtex<T>(
  origin: string, path: string, schema: z.ZodType<T>, transport: typeof fetch,
  options: { keys?: z.infer<typeof vtexKeys>; body?: object; signal?: AbortSignal } = {}
) {
  const response = await transport(origin + path, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.keys ? { 'X-VTEX-API-AppKey': options.keys.appKey, 'X-VTEX-API-AppToken': options.keys.appToken } : {})
    },
    body: options.body && JSON.stringify(options.body),
    redirect: 'error',
    signal: options.signal ?? AbortSignal.timeout(8000)
  }).catch(() => { throw new AccessError(502, 'vtex_unavailable'); });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) throw new AccessError(409, 'vtex_credentials_rejected');
    if (response.status === 429) throw new AccessError(429, 'vtex_throttled');
    throw new AccessError(502, 'vtex_unavailable');
  }
  const parsed = schema.safeParse(await readProviderJson(response));
  if (!parsed.success) throw new AccessError(502, 'vtex_invalid_response');
  return parsed.data;
}

export async function verifyVtexPolicy(config: VtexCredentials, transport: typeof fetch) {
  const policies = await requestVtex(vtexOrigin(config.account), '/api/catalog_system/pvt/saleschannel/list',
    channelList, transport, { keys: config });
  const policy = policies.find(item => item.Id === config.salesChannel);
  if (!policy?.IsActive) throw new AccessError(409, 'vtex_sales_channel_inactive');
  if (policy.CurrencyCode !== 'BRL' || policy.CountryCode !== 'BRA') {
    throw new AccessError(409, 'vtex_catalog_currency_unsupported');
  }
}

export async function verifyVtexCatalogAccess(config: VtexCredentials, transport: typeof fetch) {
  await requestVtex(vtexOrigin(config.account), '/api/catalog_system/pvt/products/GetProductAndSkuIds?_from=1&_to=1',
    z.object({ data: z.record(z.string(), z.array(positiveId)) }), transport, { keys: config });
  await verifyVtexPolicy(config, transport);
}

export async function readVtexSkuPage(config: VtexCredentials, page: number, transport: typeof fetch) {
  const origin = vtexOrigin(config.account);
  const sc = String(config.salesChannel);
  const params = new URLSearchParams({ sc, page: String(page), pageSize: String(pageSize), onlyAssigned: 'true' });
  const signal = AbortSignal.timeout(15_000);
  const ids = await requestVtex(origin, '/api/catalog_system/pvt/sku/stockkeepingunitidsbysaleschannel?' + params,
    z.array(positiveId).max(pageSize), transport, { keys: config, signal });
  if (new Set(ids).size !== ids.length) throw new AccessError(502, 'vtex_catalog_invalid_page');
  const details = await Promise.all(ids.map(id => requestVtex(origin, '/api/catalog_system/pvt/sku/stockkeepingunitbyid/' + id,
    skuSchema.refine(sku => sku.Id === id), transport, { keys: config, signal })));

  const eligible = details.filter(sku => sku.IsActive && sku.IsProductActive && sku.ProductIsVisible && !sku.IsGiftCardRecharge &&
    sku.SalesChannels.includes(config.salesChannel) && sku.SkuSellers.some(seller => seller.IsActive && seller.SellerId === config.seller));
  const rows = await Promise.all(eligible.map(async (sku): Promise<VtexImportedSku | null> => {
    const result = await requestVtex(origin, '/api/checkout/pub/orderForms/simulation?' + new URLSearchParams({ sc, RnbBehavior: '1' }),
      simulation, transport, { signal, body: { items: [{ id: String(sku.Id), quantity: 1, seller: config.seller }] } });
    const item = result.items[0];
    if (!item || item.id !== String(sku.Id) || item.seller !== config.seller ||
      (item.quantity !== 1 && !(item.quantity === 0 && item.availability !== 'available'))) {
      throw new AccessError(502, 'vtex_simulation_line_mismatch');
    }
    const cents = item.priceDefinition?.total ?? item.sellingPrice;
    if (cents === null || cents === undefined || cents > 999_999_999_999) {
      if (item.availability !== 'available') return null;
      throw new AccessError(502, 'vtex_simulation_price_missing');
    }
    if (cents === 0 && item.availability !== 'available') return null;
    const path = sku.DetailUrl;
    const target = URL.parse(path, origin);
    if (!path.startsWith('/') || !target || target.origin !== origin) throw new AccessError(502, 'vtex_catalog_invalid_product_url');
    const images = (sku.Images ?? []).flatMap(({ ImageUrl }) => {
      const url = URL.parse(ImageUrl);
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return [];
      url.protocol = 'https:';
      return [url.href];
    });
    const attributes = Object.fromEntries((sku.SkuSpecifications ?? [])
      .map(group => [group.FieldName, group.FieldValues.join(', ').slice(0, 200)]));
    if (sku.AlternateIds?.Ean) attributes['Código de barras'] = sku.AlternateIds.Ean;
    return {
      productId: sku.ProductId, name: sku.ProductName, url: target.href, images,
      variation: {
        source_id: sku.Id, sku: sku.AlternateIds?.RefId || String(sku.Id), price: (cents / 100).toFixed(2),
        stock: item.availability === 'available' ? null : 0, in_stock: item.availability === 'available', attributes
      }
    };
  }));
  return { ids, rows: rows.filter(row => row !== null) };
}
