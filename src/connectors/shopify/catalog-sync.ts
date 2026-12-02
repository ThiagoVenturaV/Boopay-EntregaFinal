import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { managedCatalogStageRow, publishManagedCatalogSnapshot } from '../../commerce/managed-catalog';
import { managedCatalogUpsert } from '../../http/catalog-contract';
import { AccessError, type CredentialService } from '../../security/credentials';
import { readShopifyCatalogPage, readShopifySyncState, type ShopifyCatalogProduct } from './admin-catalog';
import { lockShopifyConnection, refreshShopifyToken, sealShopifyTokenBundle, shopifySettings } from './authorization';

const tokenBundleSchema = z.object({
  accessToken: z.string().min(1).max(2048),
  refreshToken: z.string().min(1).max(2048)
}).strict();

export async function readShopifyConnectionToken(
  credentials: CredentialService,
  scope: { integrationId: string; merchantId: number; tenantId: string },
  verifyWriter: (tx: Prisma.TransactionClient) => Promise<void>,
  transport: typeof fetch
) {
  const db = credentials.db;
  const where = { integration: {
    id: scope.integrationId, merchantId: scope.merchantId, tenantId: scope.tenantId,
    platform: 'shopify', revokedAt: null, merchant: { status: 'ativo', tenantId: scope.tenantId }
  } };
  const linked = await db.shopifyConnection.findFirst({ where, select: { shop: true } });
  if (!linked) throw new AccessError(404, 'integration_not_found');
  const shop = linked.shop;
  return db.$transaction(async tx => {
    await lockShopifyConnection(tx, shop);
    const connection = await tx.shopifyConnection.findFirst({ where });
    if (!connection || !connection.tokenBundle) throw new AccessError(404, 'integration_not_found');
    await verifyWriter(tx);
    const tokens = tokenBundleSchema.parse(JSON.parse(credentials.openShopifyTokens(scope.integrationId, connection.tokenBundle)));
    if (connection.accessExpiresAt.getTime() > credentials.now().getTime() + 30_000) {
      return { shop, accessToken: tokens.accessToken, version: connection.tokenBundle, grantedScopes: connection.grantedScopes };
    }
    const settings = shopifySettings();
    if (!settings) throw new AccessError(503, 'shopify_not_configured');
    if (connection.refreshExpiresAt <= credentials.now()) throw new AccessError(409, 'shopify_reauthorization_required');
    const refreshed = await refreshShopifyToken(shop, tokens.refreshToken, settings, transport);
    const bundle = sealShopifyTokenBundle(credentials, scope.integrationId, refreshed);
    await tx.shopifyConnection.update({ where: { shop }, data: bundle });
    return { shop, accessToken: refreshed.access_token, version: bundle.tokenBundle, grantedScopes: bundle.grantedScopes };
  }, { timeout: 12_000 });
}

export async function syncShopifyCatalogStep(
  credentials: CredentialService,
  scope: { integrationId: string; merchantId: number; tenantId: string },
  verifyWriter: (tx: Prisma.TransactionClient) => Promise<void>,
  transport: typeof fetch
) {
  const { db } = credentials;
  const where = { integration: {
    id: scope.integrationId, merchantId: scope.merchantId, tenantId: scope.tenantId,
    platform: 'shopify', revokedAt: null, merchant: { status: 'ativo', tenantId: scope.tenantId }
  } };
  const token = await readShopifyConnectionToken(credentials, scope, verifyWriter, transport);
  const { shop } = token;

  // Commit token rotation before reading the catalog. A later page failure must not resurrect the old token.
  return db.$transaction(async tx => {
    await lockShopifyConnection(tx, shop);
    const connection = await tx.shopifyConnection.findFirst({ where });
    if (!connection || connection.tokenBundle !== token.version) throw new AccessError(409, 'shopify_connection_changed');
    const now = credentials.now();
    const state = readShopifySyncState(connection.syncState, now.getTime());
    if (state.staged === 0 && state.productCursor === null && !state.pending.length && !state.productsComplete) {
      await tx.managedCatalogStage.deleteMany({ where: { integrationId: scope.integrationId } });
    }
    const result = await readShopifyCatalogPage(shop, token.accessToken, state, transport);
    await verifyWriter(tx);
    const added = await stageProducts(tx, shop, scope.integrationId, result.products, state.startedAt);
    const processed = state.staged + added;
    if (!result.state.productsComplete || result.state.pending.length) {
      await tx.shopifyConnection.update({ where: { shop }, data: { syncState: { ...result.state, staged: processed } } });
      return { inProgress: true, processed };
    }
    await publishManagedCatalogSnapshot(tx, scope, BigInt(state.startedAt));
    await tx.managedCatalogStage.deleteMany({ where: { integrationId: scope.integrationId } });
    await tx.shopifyConnection.update({ where: { shop }, data: { syncState: Prisma.DbNull, lastCatalogSyncAt: credentials.now() } });
    return { inProgress: false, processed };
  }, { timeout: 25_000 });
}

async function stageProducts(tx: Prisma.TransactionClient, shop: string, integrationId: string, products: ShopifyCatalogProduct[], revision: number) {
  const sellable = products.map(product => ({ ...product, variants: product.variants.filter(variant => !variant.requiresComponents) }))
    .filter(product => product.variants.length);
  if (!sellable.length) return 0;

  const ids = sellable.flatMap(product => [product.id, ...product.variants.map(variant => variant.id)]);
  if (new Set(ids).size !== ids.length) throw new AccessError(502, 'shopify_catalog_duplicate_identity');
  const existing = await tx.shopifyCatalogIdentity.findMany({ where: { shop, remoteId: { in: ids } } });
  const known = new Map(existing.map(entry => [entry.remoteId, entry.id]));
  const missing = ids.filter(id => !known.has(id));
  if (missing.length) {
    await tx.shopifyCatalogIdentity.createMany({ data: missing.map(remoteId => ({ shop, remoteId })) });
    const created = await tx.shopifyCatalogIdentity.findMany({ where: { shop, remoteId: { in: missing } } });
    for (const id of created) known.set(id.remoteId, id.id);
  }

  const data = sellable.map(product => {
    const variations = product.variants.map(variant => {
      const stock = variant.inventoryItem.tracked && variant.inventoryPolicy === 'DENY'
        ? Math.max(0, variant.sellableOnlineQuantity) : null;
      const attributes = Object.fromEntries(variant.selectedOptions
        .filter(option => option.name !== 'Title' || option.value !== 'Default Title')
        .map(option => [option.name, option.value]));
      if (variant.barcode) attributes['Código de barras'] = variant.barcode;
      return {
        source_id: known.get(variant.id)!,
        sku: variant.sku || '',
        price: Number(variant.price).toFixed(2),
        stock,
        in_stock: variant.availableForSale && (stock === null || stock > 0),
        attributes
      };
    });
    const cheapest = variations.reduce((lowest, variant) => Number(variant.price) < Number(lowest.price) ? variant : lowest);
    const sourceId = known.get(product.id)!;
    const images = [...new Set(product.media.nodes.flatMap(node => node.preview?.image ? [node.preview.image.url] : []))];
    const canonical = managedCatalogUpsert.safeParse({
      action: 'upsert', source_id: sourceId, revision, sku: variations[0].sku, name: product.title,
      type: 'variable', price: cheapest.price, stock: null, in_stock: variations.some(item => item.in_stock),
      url: product.onlineStoreUrl, images, variations
    });
    if (!canonical.success) throw new AccessError(502, 'shopify_catalog_invalid_product');
    return managedCatalogStageRow(integrationId, canonical.data);
  });
  const written = await tx.managedCatalogStage.createMany({ data, skipDuplicates: true });
  if (written.count !== data.length) throw new AccessError(502, 'shopify_catalog_duplicate_identity');
  return written.count;
}
