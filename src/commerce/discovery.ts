import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { findGraphOfferScores, isGraphQuery } from '../ai/catalog-graph';
import { HYBRID_EMBEDDING_MODEL, embedHybridText, toPgVectorLiteral } from '../ai/embeddings';
import { rerankStorefrontOffers } from '../ai/reranker';

export const storefrontPriceLimit = z.number().int().min(0).max(999_999_999_999);
const priceQueryParam = z.preprocess(
  value => typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : value,
  storefrontPriceLimit.optional()
);
const stockOnly = z.boolean().optional();
const searchSort = z.literal('lowest_price').optional();
export const storefrontSearch = z.object({
  query: z.string().trim().min(1).max(200), maxPriceCents: storefrontPriceLimit.optional(),
  inStockOnly: stockOnly, sort: searchSort
}).strict();

export const discoveryQuery = z.object({
  q: z.string().trim().max(200).default(''),
  merchantId: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  maxPriceCents: priceQueryParam,
  minPriceCents: priceQueryParam,
  inStockOnly: z.preprocess(value => value === 'true' ? true : value === 'false' ? false : value, stockOnly),
  sort: searchSort
}).strict();

type OfferRow = {
  integrationId: string;
  externalCheckoutEnabled: boolean;
  stock: number | null;
  offerId: string;
  productId: number;
  variantId: number | null;
  revision: string;
  merchantId: number;
  seller: string;
  name: string;
  description: string | null;
  sku: string;
  imageUrl: string | null;
  attributes: Record<string, string>;
  price: string;
  inStock: boolean;
};

export function storefrontPriceCents(price: string): number {
  return new Prisma.Decimal(price).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

function normalized(value: Prisma.Sql) {
  return Prisma.sql`translate(lower(${value}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
}

type SearchCapabilities = { hasTrgm: boolean; hasVector: boolean };
const capabilitiesCache = new WeakMap<object, Promise<SearchCapabilities>>();

function checkSearchCapabilities(db: PrismaClient): Promise<SearchCapabilities> {
  const cached = capabilitiesCache.get(db);
  if (cached) return cached;
  const probe = db.$queryRaw<Array<{ hasTrgm: boolean; hasVector: boolean }>>(Prisma.sql`
    SELECT
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS "hasTrgm",
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'CatalogEmbedding' AND column_name = 'embedding_vec'
      ) AS "hasVector"
  `).then(rows => rows[0] ?? { hasTrgm: false, hasVector: false })
    .catch(() => ({ hasTrgm: false, hasVector: false }));
  capabilitiesCache.set(db, probe);
  return probe;
}

const CONVERSATIONAL_FILLERS = new Set([
  'entao', 'eu', 'quero', 'preciso', 'procurando', 'procuro', 'comprar', 'ver',
  'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'para', 'por', 'com',
  'bom', 'boa', 'bons', 'boas', 'legal', 'otimo', 'otima', 'excelente', 'melhor',
]);

function cleanSearchPhrase(raw: string): string {
  const normalized = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!normalized || /^\S*\d\S*$/.test(normalized)) return normalized;
  const words = normalized.split(' ');
  const kept = words.filter(word => {
    const plain = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return !CONVERSATIONAL_FILLERS.has(plain);
  });
  return kept.length > 0 ? kept.join(' ') : normalized;
}

export async function discoverOffers(db: PrismaClient, query: z.infer<typeof discoveryQuery>, groupProducts = false) {
  const phrase = cleanSearchPhrase(query.q);
  const compact = phrase.replace(/[ .-]/g, '');
  const barcode = /^\d{8,14}$/.test(compact) ? compact : '';
  const identifierQuery = barcode !== '' || /^\S*\d\S*$/.test(phrase);
  const name = normalized(Prisma.sql`name`);
  const terms = normalized(Prisma.sql`concat_ws(' ', name, sku, attributes::text)`);
  const descNorm = normalized(Prisma.sql`coalesce(description, '')`);
  const input = normalized(Prisma.sql`${phrase}::text`);
  const filter = query.merchantId === undefined ? Prisma.empty : Prisma.sql`AND merchant.id = ${query.merchantId}`;
  const budget = query.maxPriceCents ?? null;
  const floor = query.minPriceCents ?? null;
  const caps = phrase !== '' && !identifierQuery
    ? await checkSearchCapabilities(db)
    : { hasTrgm: false, hasVector: false };
  const graphScores = phrase !== '' && !identifierQuery && isGraphQuery(phrase)
    ? await findGraphOfferScores(db, phrase, 30)
    : new Map<string, number>();
  const graphIds = [...graphScores.keys()];
  const graphClause = graphIds.length > 0
    ? Prisma.sql`OR "offerId" IN (${Prisma.join(graphIds)})`
    : Prisma.empty;
  const shouldRerank = phrase !== '' && query.page === 1 && query.sort !== 'lowest_price';
  const fetchLimit = shouldRerank ? Math.max(query.limit * 3, 45) : query.limit + 1;
  const queryVecLiteral = caps.hasVector ? toPgVectorLiteral(embedHybridText(phrase)) : null;
  const trgmExpr = caps.hasTrgm
    ? Prisma.sql`word_similarity(${input}, ${name})`
    : Prisma.sql`0::double precision`;
  const vecJoin = caps.hasVector
    ? Prisma.sql`LEFT JOIN "CatalogEmbedding" ce ON ce."integrationId" = offers."integrationId"
        AND ce."sourceId" = offers."productId" AND ce.model = ${HYBRID_EMBEDDING_MODEL}
        AND NOT ce.deleted AND ce.embedding_vec IS NOT NULL`
    : Prisma.empty;
  const vecExpr = queryVecLiteral
    ? Prisma.sql`coalesce(1 - (ce.embedding_vec <=> ${queryVecLiteral}::vector), 0)::double precision`
    : Prisma.sql`0::double precision`;
  const ordering = Prisma.sql`CASE WHEN ${query.sort === 'lowest_price'} THEN price_cents END ASC,
    priority DESC, "inStock" DESC NULLS LAST, rrf_score DESC, overlap DESC, relevance DESC, "offerId", "variantId"`;
  const groups = groupProducts ? Prisma.sql`, grouped AS (
    SELECT *, row_number() OVER (PARTITION BY "offerId" ORDER BY ${ordering}) AS featured,
      min(price_cents) OVER (PARTITION BY "offerId")::text AS "minimumPrice",
      max(price_cents) OVER (PARTITION BY "offerId")::text AS "maximumPrice"
    FROM ranked
  )` : Prisma.empty;
  const rows = await db.$queryRaw<(Omit<OfferRow, 'stock' | 'externalCheckoutEnabled'> & {
    minimumPrice?: string; maximumPrice?: string; priority: number; rrf_score: number;
  })[]>(Prisma.sql`
    ${storefrontOfferRows(filter)}, search_input AS (
      SELECT lower(${phrase}) AS query_sku, ${input} AS query_name, ${barcode}::text AS barcode,
        plainto_tsquery('simple', ${input}) AS literal, plainto_tsquery('portuguese', ${input}) AS stemmed,
        tsvector_to_array(to_tsvector('portuguese', ${input})) AS query_words
    ), search_rows AS (
      SELECT offers.*, CASE WHEN price ~ '^[0-9]{1,10}([.][0-9]{1,6})?$'
        THEN round(price::numeric * 100) END AS price_cents,
        lower(btrim(offers.sku)) = search_input.query_sku AND btrim(offers.sku) <> '' AS sku_match,
        search_input.barcode <> '' AND
          regexp_replace(coalesce(offers.barcode, attributes->>'Código de barras', attributes->>'EAN', attributes->>'GTIN', ''),
            '[ .-]', '', 'g') = search_input.barcode AS barcode_match,
        ${name} = search_input.query_name AS name_match,
        to_tsvector('simple', ${terms}) AS literal_terms, to_tsvector('portuguese', ${terms}) AS stemmed_terms,
        (setweight(to_tsvector('portuguese', ${normalized(Prisma.sql`concat_ws(' ', name, sku)`)}), 'A')
          || setweight(to_tsvector('portuguese', ${normalized(Prisma.sql`coalesce(attributes::text, '')`)}), 'B')
          || setweight(to_tsvector('portuguese', ${descNorm}), 'C')) AS weighted_terms,
        ${trgmExpr} AS trgm_sim,
        ${vecExpr} AS vec_sim,
        search_input.literal, search_input.stemmed, search_input.query_words
      FROM offers CROSS JOIN search_input
      ${vecJoin}
      WHERE price ~ '^[0-9]{1,10}([.][0-9]{1,6})?$'
    ), scored AS (
      SELECT *, CASE WHEN NOT ${identifierQuery} AND cardinality(query_words) >= 3 THEN (
        SELECT count(*) FROM unnest(query_words) AS word
        WHERE word = ANY (tsvector_to_array(stemmed_terms))
      ) ELSE 0 END AS overlap
      FROM search_rows
    ), matches AS (
      SELECT *, CASE
          WHEN sku_match OR barcode_match THEN 5
          WHEN name_match THEN 4
          WHEN literal_terms @@ literal THEN 3
          WHEN stemmed_terms @@ stemmed THEN 2 ELSE 1
        END AS priority,
        (ts_rank_cd(weighted_terms, stemmed) + ts_rank(literal_terms, literal) + ts_rank(stemmed_terms, stemmed)) AS relevance
      FROM scored
      WHERE (${budget}::numeric IS NULL OR price_cents <= ${budget}::numeric)
        AND (${floor}::numeric IS NULL OR price_cents >= ${floor}::numeric)
        AND (NOT ${query.inStockOnly === true} OR "inStock" IS TRUE)
        AND (
        ${phrase} = '' OR sku_match OR barcode_match OR name_match
        OR (${barcode} = '' AND literal_terms @@ literal)
        OR (NOT ${identifierQuery} AND (stemmed_terms @@ stemmed
          OR (overlap >= 2 AND overlap * 3 >= cardinality(query_words) * 2)
          OR weighted_terms @@ stemmed
          OR trgm_sim >= 0.38
          OR vec_sim >= 0.30
          ${graphClause}))
      )
    ), ranked AS (
      SELECT *,
        (CASE WHEN relevance > 0 THEN 1.0 / (60 + row_number() OVER (ORDER BY relevance DESC)) ELSE 0 END
         + CASE WHEN trgm_sim >= 0.38 THEN 0.7 / (60 + row_number() OVER (ORDER BY trgm_sim DESC)) ELSE 0 END
         + CASE WHEN vec_sim >= 0.30 THEN 0.8 / (60 + row_number() OVER (ORDER BY vec_sim DESC)) ELSE 0 END) AS rrf_score
      FROM matches
    ) ${groups}
    SELECT "integrationId", "offerId", "productId", "variantId", revision, "merchantId", seller, name, sku, attributes, price, "inStock", "imageUrl",
      description, priority::integer AS priority, rrf_score::double precision AS rrf_score
    ${groupProducts ? Prisma.sql`, "minimumPrice", "maximumPrice" FROM grouped WHERE featured = 1` : Prisma.sql`FROM ranked`}
    ORDER BY ${ordering}
    LIMIT ${fetchLimit} OFFSET ${(query.page - 1) * query.limit}
  `);
  const ordered = shouldRerank
    ? rerankStorefrontOffers(
        phrase,
        rows.map(row => ({
          ...row,
          inStock: row.inStock === true,
          rrfScore: Number(row.rrf_score || 0),
          graphBoost: graphScores.get(row.offerId) ?? 0,
        })),
        query.limit,
      )
    : rows.slice(0, query.limit);
  return {
    page: query.page,
    hasMore: rows.length > query.limit,
    items: ordered.map(({ integrationId, price, imageUrl, minimumPrice, maximumPrice, description: _desc, priority: _prio, rrf_score: _rrf, ...offer }) => {
      const image = imageUrl && URL.parse(imageUrl);
      return {
        ...offer, currency: 'BRL' as const, priceCents: storefrontPriceCents(price),
        ...(minimumPrice && maximumPrice && { priceRange: { min: Number(minimumPrice), max: Number(maximumPrice) } }),
        imageUrl: image && image.protocol === 'https:' && !image.username && !image.password ? image.href : null,
        checkoutGroup: createHash('sha256').update(integrationId).digest('base64url'),
        inStock: offer.inStock === true
      };
    })
  };
}

const storefrontOfferRows = (filter: Prisma.Sql) => Prisma.sql`
    WITH listed AS (
      SELECT item.id, item."integrationId", integration."externalCheckoutEnabled", item."sourceId", item.revision, item.snapshot::jsonb AS product,
             merchant.id AS "merchantId", merchant.nome AS seller
      FROM "CatalogItem" item
      JOIN "Integration" integration ON integration.id = item."integrationId"
      JOIN "Merchant" merchant ON merchant.id = integration."merchantId"
      WHERE NOT item.deleted AND item."storefrontCurrency" = 'BRL'
        AND integration."revokedAt" IS NULL AND merchant.status = 'ativo'
        AND integration."tenantId" = merchant."tenantId"
        AND integration."tenantId" <> 'demo-tenant'
        ${filter}
    ), offers AS (
      SELECT id AS "offerId", "integrationId", "externalCheckoutEnabled", "sourceId" AS "productId", revision::text AS revision,
             "merchantId", seller, product->>'name' AS name, product->'images'->>0 AS "imageUrl",
             coalesce(nullif(product->>'short_description', ''), product->>'description', product->>'body_html') AS description,
             CASE WHEN product->>'type' = 'variable' THEN (variant->>'source_id')::integer END AS "variantId",
             coalesce(variant->>'sku', '') AS sku, variant->>'barcode' AS barcode,
             coalesce(variant->'attributes', '{}'::jsonb) AS attributes,
             (variant->>'stock')::integer AS stock, variant->>'price' AS price, variant->'in_stock' = 'true'::jsonb AS "inStock"
      FROM listed
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN product->>'type' = 'variable' THEN product->'variations'
             WHEN product->>'type' = 'simple' THEN jsonb_build_array(product)
             ELSE '[]'::jsonb END
      ) AS variants(variant)
    )
`;

export async function readStorefrontOffers(db: Prisma.TransactionClient, ids: string[], merchantId?: number) {
  if (ids.length === 0) return [];
  const merchant = merchantId === undefined ? Prisma.empty : Prisma.sql`AND merchant.id = ${merchantId}`;
  return db.$queryRaw<OfferRow[]>(Prisma.sql`
    ${storefrontOfferRows(Prisma.sql`AND item.id IN (${Prisma.join(ids)}) ${merchant}`)}
    SELECT * FROM offers WHERE price ~ '^[0-9]{1,10}([.][0-9]{1,6})?$'
  `);
}
