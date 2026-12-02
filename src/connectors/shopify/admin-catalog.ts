import { z } from 'zod';
import { readProviderJson } from '../../http/read-provider-json';
import { AccessError } from '../../security/credentials';
import { shopifyDomain } from './authorization';

const cursor = z.string().min(1).max(4096).nullable();
const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: cursor });
const httpsUrl = z.url().max(2048).refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
});
const variant = z.object({
  id: z.string().regex(/^gid:\/\/shopify\/ProductVariant\/\d{1,20}$/),
  sku: z.string().max(200).nullable(),
  barcode: z.string().max(200).nullable(),
  price: z.string().regex(/^\d{1,10}(\.\d{1,2}0{0,4})?$/),
  availableForSale: z.boolean(),
  sellableOnlineQuantity: z.number().int().min(-2147483648).max(2147483647),
  inventoryPolicy: z.enum(['CONTINUE', 'DENY']),
  inventoryItem: z.object({ tracked: z.boolean() }),
  requiresComponents: z.boolean(),
  selectedOptions: z.array(z.object({ name: z.string().max(100), value: z.string().max(200) })).max(3)
});
const variantPage = z.object({ nodes: z.array(variant).max(100), pageInfo });
const product = z.object({
  id: z.string().regex(/^gid:\/\/shopify\/Product\/\d{1,20}$/),
  title: z.string().trim().min(1).max(500),
  status: z.enum(['ACTIVE', 'ARCHIVED', 'DRAFT', 'UNLISTED']),
  onlineStoreUrl: httpsUrl.nullable(),
  requiresSellingPlan: z.boolean(),
  media: z.object({ nodes: z.array(z.object({
    preview: z.object({ image: z.object({ url: httpsUrl }).nullable() }).nullable()
  })).max(5) }),
  variants: variantPage
});
const productsPage = z.object({
  shop: z.object({ currencyCode: z.string().length(3) }),
  products: z.object({ nodes: z.array(product).max(6), pageInfo })
});
const extraVariants = z.object({
  shop: productsPage.shape.shop,
  product: product.pick({ id: true, status: true, onlineStoreUrl: true, requiresSellingPlan: true, variants: true }).nullable()
});
const variantFields = `id sku barcode price availableForSale sellableOnlineQuantity inventoryPolicy
  requiresComponents inventoryItem { tracked } selectedOptions { name value }`;
const productsQuery = `query BoopayCatalogProducts($filter: String!) {
  shop { currencyCode }
  products(first: 6, sortKey: ID, query: $filter) {
    nodes {
      id title status onlineStoreUrl requiresSellingPlan
      media(first: 5) { nodes { preview { image { url } } } }
      variants(first: 8) { nodes { ${variantFields} } pageInfo { hasNextPage endCursor } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const variantsQuery = `query BoopayCatalogVariants($productId: ID!, $after: String!) {
  shop { currencyCode }
  product(id: $productId) {
    id status onlineStoreUrl requiresSellingPlan
    variants(first: 100, after: $after) { nodes { ${variantFields} } pageInfo { hasNextPage endCursor } }
  }
}`;

const savedProduct = product.omit({ variants: true }).extend({
  variants: z.array(variant).max(2048),
  variantCursor: cursor
});
const syncState = z.object({
  version: z.literal(1),
  startedAt: z.number().int().positive(),
  productCursor: z.string().regex(/^\d{1,20}$/).nullable(),
  productsComplete: z.boolean(),
  pending: z.array(savedProduct).max(6),
  staged: z.number().int().nonnegative()
});
export type ShopifySyncState = z.infer<typeof syncState>;
export type ShopifyCatalogProduct = z.infer<typeof savedProduct>;

export function readShopifySyncState(value: unknown, now: number): ShopifySyncState {
  const saved = syncState.safeParse(value);
  if (saved.success && now - saved.data.startedAt < 24 * 60 * 60_000) return saved.data;
  return { version: 1, startedAt: now, productCursor: null, productsComplete: false, pending: [], staged: 0 };
}

function nextCursor(page: z.infer<typeof pageInfo>, previous: string | null) {
  if (!page.hasNextPage) return null;
  if (!page.endCursor || page.endCursor === previous) throw new AccessError(502, 'shopify_catalog_invalid_cursor');
  return page.endCursor;
}

export async function readShopifyCatalogPage(
  shop: string, token: string, state: ShopifySyncState, transport: typeof fetch
) {
  const endpoint = 'https://' + shopifyDomain.parse(shop) + '/admin/api/2026-10/graphql.json';
  const request = async <T>(query: string, variables: object, schema: z.ZodType<T>) => {
    const response = await transport(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
      redirect: 'error', signal: AbortSignal.timeout(8000)
    }).catch(() => { throw new AccessError(502, 'shopify_catalog_unavailable'); });
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new AccessError(409, 'shopify_reauthorization_required');
      if (response.status === 429) throw new AccessError(429, 'shopify_catalog_throttled');
      throw new AccessError(502, 'shopify_catalog_unavailable');
    }
    const body = z.object({ data: z.unknown().optional(), errors: z.array(z.object({
      extensions: z.object({ code: z.string().optional() }).optional()
    })).optional() }).safeParse(await readProviderJson(response));
    if (body.success && body.data.errors?.some(error => error.extensions?.code === 'THROTTLED')) {
      throw new AccessError(429, 'shopify_catalog_throttled');
    }
    if (!body.success || body.data.errors?.length) throw new AccessError(502, 'shopify_catalog_invalid_response');
    const parsed = schema.safeParse(body.data.data);
    if (!parsed.success) throw new AccessError(502, 'shopify_catalog_invalid_response');
    return parsed.data;
  };

  const pending = state.pending[0];
  if (pending?.variantCursor) {
    const { shop: remote, product } = await request(variantsQuery,
      { productId: pending.id, after: pending.variantCursor }, extraVariants);
    if (remote.currencyCode !== 'BRL') throw new AccessError(409, 'shopify_catalog_currency_unsupported');
    if (!product || product.status !== 'ACTIVE' || !product.onlineStoreUrl || product.requiresSellingPlan) {
      return { products: [], state: { ...state, pending: state.pending.slice(1) } };
    }
    if (product.id !== pending.id) throw new AccessError(502, 'shopify_catalog_changed_during_sync');
    const updated = savedProduct.safeParse({
      ...pending, onlineStoreUrl: product.onlineStoreUrl, variants: [...pending.variants, ...product.variants.nodes],
      variantCursor: nextCursor(product.variants.pageInfo, pending.variantCursor)
    });
    if (!updated.success) throw new AccessError(502, 'shopify_catalog_invalid_response');
    return {
      products: updated.data.variantCursor ? [] : [updated.data],
      state: { ...state, pending: updated.data.variantCursor
        ? [updated.data, ...state.pending.slice(1)] : state.pending.slice(1) }
    };
  }

  const filter = state.productCursor ? 'status:active id:>' + state.productCursor : 'status:active';
  const { shop: remote, products } = await request(productsQuery, { filter }, productsPage);
  if (remote.currencyCode !== 'BRL') throw new AccessError(409, 'shopify_catalog_currency_unsupported');
  let lastId = BigInt(state.productCursor ?? '0');
  for (const node of products.nodes) {
    const current = BigInt(node.id.split('/').at(-1)!);
    if (current <= lastId) throw new AccessError(502, 'shopify_catalog_invalid_cursor');
    lastId = current;
  }
  const active = products.nodes.filter(node => node.status === 'ACTIVE' && node.onlineStoreUrl && !node.requiresSellingPlan)
    .map(node => ({ ...node, variants: node.variants.nodes, variantCursor: nextCursor(node.variants.pageInfo, null) }));
  if (products.pageInfo.hasNextPage && !products.nodes.length) throw new AccessError(502, 'shopify_catalog_invalid_cursor');
  const more = products.pageInfo.hasNextPage ? String(lastId) : null;
  return {
    products: active.filter(node => !node.variantCursor),
    state: { ...state, productCursor: more, productsComplete: more === null, pending: active.filter(node => node.variantCursor) }
  };
}
