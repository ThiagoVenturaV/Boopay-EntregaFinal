import { Prisma, PrismaClient } from '@prisma/client';
import {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL,
  HYBRID_EMBEDDING_DIMS,
  HYBRID_EMBEDDING_MODEL,
  contentHashForText,
  cosineSimilarity,
  embedHybridText,
  embedText,
  normalizeCatalogText,
  toPgVectorLiteral
} from './embeddings';

type DbClient = PrismaClient | Prisma.TransactionClient;

export type CatalogSearchHit = {
  offerId: string;
  sourceId: number;
  productRef: string;
  revision: string;
  score: number;
  name: string;
  sku: string;
  price: string | null;
  inStock: boolean | null;
  stock: number | null;
};

function parseSnapshot(snapshot: string): {
  name?: string;
  sku?: string;
  price?: string;
  in_stock?: boolean;
  stock?: number | null;
  type?: string;
} {
  try {
    return JSON.parse(snapshot) as {
      name?: string;
      sku?: string;
      price?: string;
      in_stock?: boolean;
      stock?: number | null;
      type?: string;
    };
  } catch {
    return {};
  }
}

export function catalogTextFromItem(item: {
  sourceId: number;
  snapshot: string;
}): { productRef: string; text: string; contentHash: string } {
  const snap = parseSnapshot(item.snapshot);
  const productRef = snap.sku || `SRC-${item.sourceId}`;
  const text = normalizeCatalogText([productRef, snap.name, snap.type, snap.price]);
  return { productRef, text, contentHash: contentHashForText(text) };
}

export async function upsertCatalogEmbedding(
  db: DbClient,
  input: {
    tenantId: string;
    integrationId: string;
    sourceId: number;
    revision: bigint | number | string;
    snapshot: string;
    deleted?: boolean;
  }
): Promise<void> {
  if (input.deleted) {
    await db.catalogEmbedding.updateMany({
      where: { integrationId: input.integrationId, sourceId: input.sourceId, model: EMBEDDING_MODEL },
      data: { deleted: true }
    });
    return;
  }
  const { productRef, text, contentHash } = catalogTextFromItem({
    sourceId: input.sourceId,
    snapshot: input.snapshot
  });
  const vector = embedText(text);
  await db.catalogEmbedding.upsert({
    where: {
      integrationId_sourceId_model: {
        integrationId: input.integrationId,
        sourceId: input.sourceId,
        model: EMBEDDING_MODEL
      }
    },
    create: {
      tenantId: input.tenantId,
      integrationId: input.integrationId,
      sourceId: input.sourceId,
      productRef,
      contentHash,
      contentVersion: String(input.revision),
      model: EMBEDDING_MODEL,
      dims: EMBEDDING_DIMS,
      vectorJson: JSON.stringify(vector),
      deleted: false
    },
    update: {
      tenantId: input.tenantId,
      productRef,
      contentHash,
      contentVersion: String(input.revision),
      dims: EMBEDDING_DIMS,
      vectorJson: JSON.stringify(vector),
      deleted: false
    }
  });
}

export async function searchCatalogWithEmbeddings(
  db: PrismaClient,
  input: {
    query: string;
    integrationId: string;
    tenantId?: string;
    limit?: number;
  }
): Promise<{
  query: string;
  model: string;
  matches: CatalogSearchHit[];
}> {
  const limit = Math.max(1, Math.min(20, input.limit ?? 8));
  const queryText = normalizeCatalogText([input.query]);
  if (!queryText || queryText.length > 200) {
    return { query: input.query, model: EMBEDDING_MODEL, matches: [] };
  }
  const queryVector = embedText(queryText);
  const rows = await db.catalogEmbedding.findMany({
    where: {
      integrationId: input.integrationId,
      model: EMBEDDING_MODEL,
      deleted: false,
      ...(input.tenantId ? { tenantId: input.tenantId } : {})
    },
    take: 200
  });
  const scored = rows
    .map(row => {
      let vector: number[] = [];
      try {
        vector = JSON.parse(row.vectorJson) as number[];
      } catch {
        vector = [];
      }
      return {
        row,
        score: cosineSimilarity(queryVector, vector)
      };
    })
    .filter(entry => entry.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const sourceIds = scored.map(entry => entry.row.sourceId);
  const items = sourceIds.length
    ? await db.catalogItem.findMany({
        where: {
          integrationId: input.integrationId,
          sourceId: { in: sourceIds },
          deleted: false
        }
      })
    : [];
  const bySource = new Map(items.map(item => [item.sourceId, item]));

  const matches: CatalogSearchHit[] = [];
  for (const entry of scored) {
    const item = bySource.get(entry.row.sourceId);
    if (!item) continue;
    const snap = parseSnapshot(item.snapshot);
    const priceOk = typeof snap.price === 'string' && Number(snap.price) > 0;
    if (!priceOk) continue;
    matches.push({
      offerId: item.id,
      sourceId: item.sourceId,
      productRef: entry.row.productRef,
      revision: item.revision.toString(),
      score: Number(entry.score.toFixed(6)),
      name: String(snap.name || entry.row.productRef),
      sku: String(snap.sku || entry.row.productRef),
      price: snap.price ?? null,
      inStock: typeof snap.in_stock === 'boolean' ? snap.in_stock : null,
      stock: typeof snap.stock === 'number' ? snap.stock : null
    });
  }

  return { query: input.query, model: EMBEDDING_MODEL, matches };
}

export function richCatalogTextFromSnapshot(sourceId: number, snapshot: string): {
  productRef: string;
  text: string;
  contentHash: string;
} {
  let snap: Record<string, unknown> = {};
  try {
    snap = JSON.parse(snapshot) as Record<string, unknown>;
  } catch {
    snap = {};
  }
  const sku = typeof snap.sku === 'string' && snap.sku.trim() ? snap.sku.trim() : `SRC-${sourceId}`;
  const name = typeof snap.name === 'string' ? snap.name : '';
  const shortDesc = typeof snap.short_description === 'string' ? snap.short_description : '';
  const desc = typeof snap.description === 'string' ? snap.description : '';
  const cleanDesc = `${shortDesc} ${desc}`.replace(/<[^>]+>/g, ' ');
  const attrs = snap.attributes && typeof snap.attributes === 'object' ? JSON.stringify(snap.attributes) : '';
  const text = normalizeCatalogText([sku, name, attrs, cleanDesc]);
  return { productRef: sku, text, contentHash: contentHashForText(text) };
}

export async function upsertHybridEmbedding(
  db: DbClient,
  input: {
    tenantId: string;
    integrationId: string;
    sourceId: number;
    revision: bigint | number | string;
    snapshot: string;
    deleted?: boolean;
  }
): Promise<void> {
  if (input.deleted) {
    await db.catalogEmbedding.updateMany({
      where: { integrationId: input.integrationId, sourceId: input.sourceId, model: HYBRID_EMBEDDING_MODEL },
      data: { deleted: true }
    });
    return;
  }
  const { productRef, text, contentHash } = richCatalogTextFromSnapshot(input.sourceId, input.snapshot);
  const vector = embedHybridText(text);
  const row = await db.catalogEmbedding.upsert({
    where: {
      integrationId_sourceId_model: {
        integrationId: input.integrationId,
        sourceId: input.sourceId,
        model: HYBRID_EMBEDDING_MODEL
      }
    },
    create: {
      tenantId: input.tenantId,
      integrationId: input.integrationId,
      sourceId: input.sourceId,
      productRef,
      contentHash,
      contentVersion: String(input.revision),
      model: HYBRID_EMBEDDING_MODEL,
      dims: HYBRID_EMBEDDING_DIMS,
      vectorJson: JSON.stringify(vector),
      deleted: false
    },
    update: {
      tenantId: input.tenantId,
      productRef,
      contentHash,
      contentVersion: String(input.revision),
      dims: HYBRID_EMBEDDING_DIMS,
      vectorJson: JSON.stringify(vector),
      deleted: false
    },
    select: { id: true }
  });
  try {
    const literal = toPgVectorLiteral(vector);
    await db.$executeRaw`UPDATE "CatalogEmbedding" SET embedding_vec = ${literal}::vector WHERE id = ${row.id}`;
  } catch {
    // CI postgres:16 sem pgvector ignora silenciosamente; Neon atualiza a coluna HNSW.
  }
}
