import type { Prisma } from '@prisma/client';
import { managedCatalogStageRow, publishManagedCatalogSnapshot } from '../../commerce/managed-catalog';
import { managedCatalogUpsert } from '../../http/catalog-contract';
import { AccessError, type CredentialService } from '../../security/credentials';
import { readVtexSkuPage, verifyVtexPolicy, vtexKeys, type VtexImportedSku } from './managed-catalog-api';

export async function lockVtexAccount(tx: Prisma.TransactionClient, account: string) {
  const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${'vtex:' + account}, 0)) AS acquired
  `;
  if (!lock.acquired) throw new AccessError(409, 'vtex_operation_in_progress');
}

export async function syncVtexCatalogStep(
  credentials: CredentialService, scope: { integrationId: string; merchantId: number; tenantId: string },
  verifyWriter: (tx: Prisma.TransactionClient) => Promise<void>, transport: typeof fetch
) {
  const where = { integration: {
    id: scope.integrationId, merchantId: scope.merchantId, tenantId: scope.tenantId,
    platform: 'vtex', revokedAt: null, merchant: { status: 'ativo', tenantId: scope.tenantId }
  } };
  const db = credentials.db;
  const linked = await db.vtexConnection.findFirst({ where, select: { account: true } });
  if (!linked) throw new AccessError(404, 'integration_not_found');

  return db.$transaction(async tx => {
    await lockVtexAccount(tx, linked.account);
    const connection = await tx.vtexConnection.findFirst({ where });
    if (!connection || !connection.encryptedKeys) throw new AccessError(404, 'integration_not_found');
    await verifyWriter(tx);
    const keys = vtexKeys.parse(JSON.parse(credentials.openVtexKeys(scope.integrationId, connection.encryptedKeys)));
    const config = { ...keys, account: connection.account, seller: connection.seller, salesChannel: connection.salesChannel };
    const now = credentials.now();
    const resume = connection.syncStartedAt && now.getTime() - connection.syncStartedAt.getTime() < 24 * 60 * 60_000;
    const page = resume ? connection.nextPage : 1;
    const startedAt = resume ? connection.syncStartedAt! : now;
    const revision = startedAt.getTime();
    if (!resume) {
      await verifyVtexPolicy(config, transport);
      await tx.managedCatalogStage.deleteMany({ where: { integrationId: scope.integrationId } });
    }
    const { ids, rows } = await readVtexSkuPage(config, page, transport);
    if (!ids.length && resume) await verifyVtexPolicy(config, transport);
    await verifyWriter(tx);
    if (!ids.length) {
      await publishManagedCatalogSnapshot(tx, scope, BigInt(revision));
      await tx.managedCatalogStage.deleteMany({ where: { integrationId: scope.integrationId } });
      await tx.vtexConnection.update({ where: { integrationId: scope.integrationId }, data: {
        nextPage: 1, previousPageIds: null, syncStartedAt: null, lastCatalogSyncAt: credentials.now()
      } });
      return { inProgress: false, page };
    }
    const signature = [...ids].sort((a, b) => a - b).join(',');
    if (resume && connection.previousPageIds === signature) throw new AccessError(502, 'vtex_catalog_invalid_page');
    await stageVtexProducts(tx, scope.integrationId, rows, revision);
    await tx.vtexConnection.update({ where: { integrationId: scope.integrationId }, data: {
      nextPage: page + 1, previousPageIds: signature, syncStartedAt: startedAt
    } });
    return { inProgress: true, page };
  }, { timeout: 29_000 });
}

async function stageVtexProducts(
  tx: Prisma.TransactionClient, integrationId: string, rows: VtexImportedSku[], revision: number
) {
  const groups = new Map<number, VtexImportedSku[]>();
  for (const row of rows) {
    const group = groups.get(row.productId);
    if (group) group.push(row);
    else groups.set(row.productId, [row]);
  }
  const existing = await tx.managedCatalogStage.findMany({
    where: { integrationId, sourceId: { in: [...groups.keys()] } }
  });
  const byId = new Map(existing.map(row => [row.sourceId, managedCatalogUpsert.parse(JSON.parse(row.snapshot))]));
  for (const [sourceId, variants] of groups) {
    const previous = byId.get(sourceId);
    const variations = [...(previous?.variations ?? []), ...variants.map(item => item.variation)];
    if (new Set(variations.map(item => item.source_id)).size !== variations.length) {
      throw new AccessError(502, 'vtex_catalog_duplicate_sku');
    }
    variations.sort((a, b) => a.source_id - b.source_id);
    const price = variations.reduce((lowest, item) => Number(item.price) < Number(lowest) ? item.price : lowest,
      variations[0].price);
    const item = managedCatalogUpsert.safeParse({
      action: 'upsert', source_id: sourceId, revision, sku: variations[0].sku,
      name: variants[0].name, url: variants[0].url, type: 'variable', price,
      stock: null, in_stock: variations.some(variant => variant.in_stock), variations,
      images: [...new Set([...(previous?.images ?? []), ...variants.flatMap(variant => variant.images)])].sort().slice(0, 20)
    });
    if (!item.success) throw new AccessError(502, 'vtex_catalog_invalid_product');
    const row = managedCatalogStageRow(integrationId, item.data);
    await tx.managedCatalogStage.upsert({
      where: { integrationId_sourceId: { integrationId, sourceId } },
      create: row, update: row
    });
  }
}
