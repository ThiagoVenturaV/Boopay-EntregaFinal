import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { catalogItemSchema, syncCatalogSchema } from '../../http/catalog-contract';

export interface VtexCatalogConfig {
  accountName: string;
  environment?: string; // e.g. "vtexcommercestable"
  appKey?: string;
  appToken?: string;
}

export interface VtexRawSkuSeller {
  sellerId: string;
  sellerName?: string;
  commertialOffer: {
    Price: number;
    ListPrice?: number;
    AvailableQuantity: number;
  };
}

export interface VtexRawSkuImage {
  imageId?: string;
  imageLabel?: string;
  imageUrl: string;
}

export interface VtexRawSku {
  itemId: string | number;
  name: string;
  nameComplete?: string;
  complementName?: string;
  ean?: string;
  referenceId?: Array<{ Key: string; Value: string }>;
  sellers?: VtexRawSkuSeller[];
  images?: VtexRawSkuImage[];
  variations?: string[];
  [key: string]: unknown;
}

export interface VtexRawProduct {
  productId: string | number;
  productName: string;
  brand?: string;
  brandId?: number;
  linkText?: string;
  categories?: string[];
  description?: string;
  items?: VtexRawSku[];
}

export interface VtexBroadcasterNotification {
  IdSku: string | number;
  An: string; // Account Name
  IsActive?: boolean;
  StockModified?: boolean;
  PriceModified?: boolean;
  HasStockKeepingUnitModified?: boolean;
}

export type CanonicalCatalogItem = z.infer<typeof catalogItemSchema>;

/**
 * Validates VTEX authentication headers (AppKey and AppToken).
 */
export function verifyVtexAuthHeaders(
  headers: Record<string, string | string[] | undefined>,
  config: { appKey?: string; appToken?: string }
): boolean {
  if (!config.appKey || !config.appToken) return true; // Sandbox permissive
  const receivedKey = headers['x-vtex-api-appkey'] || headers['X-VTEX-API-AppKey'];
  const receivedToken = headers['x-vtex-api-apptoken'] || headers['X-VTEX-API-AppToken'];
  return receivedKey === config.appKey && receivedToken === config.appToken;
}

/**
 * Normalizes a raw VTEX product and its SKUs into canonical Boopay catalog item.
 */
export function normalizeVtexProduct(
  product: VtexRawProduct,
  revision = 1
): CanonicalCatalogItem {
  const prodId = Number(product.productId);
  const items = product.items || [];

  if (items.length <= 1) {
    const singleSku = items[0];
    const seller = singleSku?.sellers?.[0]?.commertialOffer;
    const priceNum = seller?.Price != null ? seller.Price : 0;
    const stockQty = seller?.AvailableQuantity != null ? Math.max(0, seller.AvailableQuantity) : 10;
    const skuRef = singleSku?.referenceId?.find((r) => r.Key === 'RefId')?.Value ||
      (singleSku?.itemId ? `VTEX-${singleSku.itemId}` : `VTEX-PROD-${prodId}`);

    const images = (singleSku?.images || [])
      .map((img) => img.imageUrl)
      .filter((url) => {
        try {
          return new URL(url).protocol === 'https:';
        } catch {
          return false;
        }
      });

    const mainUrl = images[0] || 'https://vtex.com/wp-content/themes/vtex/assets/images/default.png';

    return {
      action: 'upsert',
      source_id: prodId,
      revision,
      sku: skuRef,
      name: product.productName,
      type: 'simple',
      price: priceNum.toFixed(2),
      stock: stockQty,
      in_stock: stockQty > 0,
      url: mainUrl,
      images: images.slice(0, 20),
      variations: []
    };
  }

  // Variable product (Multi-SKU VTEX)
  const mappedVariations = items.map((sku) => {
    const seller = sku.sellers?.[0]?.commertialOffer;
    const priceNum = seller?.Price != null ? seller.Price : 0;
    const stockQty = seller?.AvailableQuantity != null ? Math.max(0, seller.AvailableQuantity) : 10;
    const skuId = Number(sku.itemId);
    const skuRef = sku.referenceId?.find((r) => r.Key === 'RefId')?.Value || `VTEX-${sku.itemId}`;

    const attributes: Record<string, string> = {
      sku_name: sku.name
    };

    return {
      source_id: skuId,
      sku: skuRef,
      price: priceNum.toFixed(2),
      stock: stockQty,
      in_stock: stockQty > 0,
      attributes
    };
  });

  const lowestPrice = mappedVariations
    .map((v) => parseFloat(v.price))
    .reduce((min, p) => (p < min ? p : min), Infinity);

  const totalStock = mappedVariations.reduce((acc, v) => acc + (v.stock ?? 0), 0);

  const allImages = items
    .flatMap((sku) => sku.images || [])
    .map((img) => img.imageUrl)
    .filter((url) => {
      try {
        return new URL(url).protocol === 'https:';
      } catch {
        return false;
      }
    });

  const mainUrl = allImages[0] || 'https://vtex.com/wp-content/themes/vtex/assets/images/default.png';

  return {
    action: 'upsert',
    source_id: prodId,
    revision,
    sku: items[0]?.referenceId?.find((r) => r.Key === 'RefId')?.Value || `VTEX-${prodId}`,
    name: product.productName,
    type: 'variable',
    price: (lowestPrice === Infinity ? 0 : lowestPrice).toFixed(2),
    stock: totalStock,
    in_stock: totalStock > 0,
    url: mainUrl,
    images: allImages.slice(0, 20),
    variations: mappedVariations.slice(0, 100)
  };
}

/**
 * Creates a canonical delete catalog item from a VTEX product ID.
 */
export function normalizeVtexProductDelete(productId: number, revision = 1): CanonicalCatalogItem {
  return {
    action: 'delete',
    source_id: productId,
    revision
  };
}

/**
 * Splits catalog items into batches adhering to syncCatalogSchema.
 */
export function chunkVtexCatalog(
  merchantId: number,
  items: CanonicalCatalogItem[],
  maxBatchSize = 50
): Array<z.infer<typeof syncCatalogSchema>> {
  const batches: Array<z.infer<typeof syncCatalogSchema>> = [];
  for (let i = 0; i < items.length; i += maxBatchSize) {
    const chunk = items.slice(i, i + maxBatchSize);
    batches.push({
      version: 1,
      merchant_id: merchantId,
      event_id: randomUUID(),
      items: chunk
    });
  }
  return batches;
}

export class VtexCatalogConnector {
  constructor(
    private db: PrismaClient,
    private config: VtexCatalogConfig
  ) {}

  get isConfigured(): boolean {
    return Boolean(this.config.accountName && this.config.appKey && this.config.appToken);
  }

  /**
   * Processes VTEX Broadcaster notification callback.
   */
  handleBroadcasterNotification(
    notification: VtexBroadcasterNotification,
    headers: Record<string, string | string[] | undefined> = {}
  ): { action: 'upsert_sku' | 'deactivate_sku' | 'ignored'; skuId: number; account: string } {
    if (this.config.appKey && this.config.appToken) {
      const isValid = verifyVtexAuthHeaders(headers, {
        appKey: this.config.appKey,
        appToken: this.config.appToken
      });
      if (!isValid) {
        throw new Error('invalid_vtex_credentials');
      }
    }

    const skuId = Number(notification.IdSku);
    if (!skuId || notification.An !== this.config.accountName) {
      return { action: 'ignored', skuId: 0, account: notification.An };
    }

    if (notification.IsActive === false) {
      return {
        action: 'deactivate_sku',
        skuId,
        account: notification.An
      };
    }

    return {
      action: 'upsert_sku',
      skuId,
      account: notification.An
    };
  }
}
