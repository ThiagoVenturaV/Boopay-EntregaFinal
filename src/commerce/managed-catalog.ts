import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { catalogTextFromItem } from '../ai/catalog-retrieval';
import { EMBEDDING_DIMS, EMBEDDING_MODEL, embedText } from '../ai/embeddings';
import type { managedCatalogUpsert } from '../http/catalog-contract';

export function managedCatalogStageRow(integrationId: string, item: z.infer<typeof managedCatalogUpsert>) {
  const sourceId = item.source_id;
  const snapshot = JSON.stringify(item);
  const { text, productRef, contentHash } = catalogTextFromItem({ sourceId, snapshot });
  return { integrationId, sourceId, snapshot, productRef, contentHash, vectorJson: JSON.stringify(embedText(text)) };
}

export async function publishManagedCatalogSnapshot(
  tx: Prisma.TransactionClient, scope: { integrationId: string; tenantId: string }, revision: bigint
) {
  const { integrationId, tenantId } = scope;
  await tx.$executeRaw`
    INSERT INTO "CatalogItem" (id, "integrationId", "sourceId", revision, snapshot, deleted, "updatedAt")
    SELECT gen_random_uuid()::text, ${integrationId}, "sourceId", ${revision}, snapshot, false, CURRENT_TIMESTAMP
    FROM "ManagedCatalogStage" WHERE "integrationId" = ${integrationId}
    ON CONFLICT ("integrationId", "sourceId") DO UPDATE SET
      revision = greatest("CatalogItem".revision + 1, excluded.revision),
      snapshot = jsonb_set(excluded.snapshot::jsonb, '{revision}',
        to_jsonb(greatest("CatalogItem".revision + 1, excluded.revision)))::text,
      deleted = false, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "CatalogItem".deleted OR
      ("CatalogItem".snapshot::jsonb - 'revision') IS DISTINCT FROM (excluded.snapshot::jsonb - 'revision')
  `;
  await tx.$executeRaw`
    UPDATE "CatalogItem" item SET
      deleted = true, "storefrontCurrency" = NULL, "updatedAt" = CURRENT_TIMESTAMP,
      revision = greatest(item.revision + 1, ${revision}),
      snapshot = jsonb_build_object('action', 'delete', 'source_id', item."sourceId",
        'revision', greatest(item.revision + 1, ${revision}))::text
    WHERE item."integrationId" = ${integrationId} AND NOT item.deleted AND NOT EXISTS (
      SELECT 1 FROM "ManagedCatalogStage" stage WHERE stage."integrationId" = ${integrationId} AND stage."sourceId" = item."sourceId"
    )
  `;
  await tx.$executeRaw`
    INSERT INTO "CatalogEmbedding" (id, "tenantId", "integrationId", "sourceId", "productRef", "contentHash",
      "contentVersion", model, dims, "vectorJson", deleted, "updatedAt")
    SELECT gen_random_uuid()::text, ${tenantId}, ${integrationId}, stage."sourceId", stage."productRef", stage."contentHash",
      item.revision::text, ${EMBEDDING_MODEL}, ${EMBEDDING_DIMS}, stage."vectorJson", false, CURRENT_TIMESTAMP
    FROM "ManagedCatalogStage" stage JOIN "CatalogItem" item
      ON item."integrationId" = ${integrationId} AND item."sourceId" = stage."sourceId"
    WHERE stage."integrationId" = ${integrationId}
    ON CONFLICT ("integrationId", "sourceId", model) DO UPDATE SET
      "productRef" = excluded."productRef", "contentHash" = excluded."contentHash", "contentVersion" = excluded."contentVersion",
      "vectorJson" = excluded."vectorJson", deleted = false, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "CatalogEmbedding".deleted OR "CatalogEmbedding"."contentVersion" <> excluded."contentVersion"
  `;
  await tx.$executeRaw`
    UPDATE "CatalogEmbedding" embedding SET deleted = true, "updatedAt" = CURRENT_TIMESTAMP
    FROM "CatalogItem" item WHERE item."integrationId" = ${integrationId} AND item.deleted
      AND embedding."integrationId" = item."integrationId" AND embedding."sourceId" = item."sourceId"
      AND NOT embedding.deleted
  `;
}
