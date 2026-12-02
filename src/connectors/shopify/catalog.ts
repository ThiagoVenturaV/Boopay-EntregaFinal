import { createHmac, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { catalogItemSchema, syncCatalogSchema } from '../../http/catalog-contract';

export interface ShopifyConfig {
  shopDomain: string; // e.g. "minhaloja.myshopify.com"
  accessToken?: string;
  webhookSecret?: string;
  apiVersion?: string;
}

export interface ShopifyRawVariant {
  id: number;
  product_id?: number;
  title?: string;
  price: string;
  sku?: string | null;
  inventory_quantity?: number | null;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
}

export interface ShopifyRawImage {
  id?: number;
  src: string;
}

export interface ShopifyRawProduct {
  id: number;
  title: string;
  body_html?: string | null;
  vendor?: string;
  product_type?: string;
  handle?: string;
  status?: string; // 'active' | 'archived' | 'draft'
  variants?: ShopifyRawVariant[];
  images?: ShopifyRawImage[];
  image?: ShopifyRawImage | null;
  updated_at?: string;
}

export interface ShopifyWebhookHeader {
  topic?: string;
  shopDomain?: string;
  hmac?: string;
}

export type CanonicalCatalogItem = z.infer<typeof catalogItemSchema>;

/**
 * Validates Shopify HMAC-SHA256 webhook signatures.
 */
export function verifyShopifyWebhook(
  rawBody: Buffer | string,
  hmacHeader: string | undefined,
  webhookSecret: string
): boolean {
  if (!hmacHeader || !webhookSecret) return false;
  const hash = createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('base64');
  return hash === hmacHeader;
}

/**
 * Normalizes a raw Shopify product entity into Boopay canonical catalog item.
 */
export function normalizeShopifyProduct(
  product: ShopifyRawProduct,
  revision = 1
): CanonicalCatalogItem {
  const images = (product.images || [])
    .map((img) => img.src)
    .filter((url) => {
      try {
        return new URL(url).protocol === 'https:';
      } catch {
        return false;
      }
    });

  const mainUrl = images[0] || 'https://cdn.shopify.com/s/files/1/0000/0001/products/default.png';
  const variants = product.variants || [];

  if (variants.length <= 1) {
    const single = variants[0];
    const priceStr = parseFloat(single?.price || '0').toFixed(2);
    const stockQty = single?.inventory_quantity != null ? Math.max(0, single.inventory_quantity) : 10;

    return {
      action: 'upsert',
      source_id: product.id,
      revision,
      sku: single?.sku || `SHOP-${product.id}`,
      name: product.title,
      type: 'simple',
      price: priceStr,
      stock: stockQty,
      in_stock: stockQty > 0,
      url: mainUrl,
      images: images.slice(0, 20),
      variations: []
    };
  }

  // Variable product
  const mappedVariations = variants.map((v) => {
    const vStock = v.inventory_quantity != null ? Math.max(0, v.inventory_quantity) : 10;
    const attributes: Record<string, string> = {};
    if (v.option1) attributes.option1 = v.option1;
    if (v.option2) attributes.option2 = v.option2;
    if (v.option3) attributes.option3 = v.option3;

    return {
      source_id: v.id,
      sku: v.sku || `SHOP-${product.id}-${v.id}`,
      price: parseFloat(v.price || '0').toFixed(2),
      stock: vStock,
      in_stock: vStock > 0,
      attributes
    };
  });

  const lowestPrice = variants
    .map((v) => parseFloat(v.price || '0'))
    .reduce((min, p) => (p < min ? p : min), Infinity);

  const totalStock = mappedVariations.reduce((acc, v) => acc + (v.stock ?? 0), 0);

  return {
    action: 'upsert',
    source_id: product.id,
    revision,
    sku: variants[0]?.sku || `SHOP-${product.id}`,
    name: product.title,
    type: 'variable',
    price: (lowestPrice === Infinity ? 0 : lowestPrice).toFixed(2),
    stock: totalStock,
    in_stock: totalStock > 0,
    url: mainUrl,
    images: images.slice(0, 20),
    variations: mappedVariations.slice(0, 100)
  };
}

/**
 * Creates a canonical delete catalog item from a Shopify product ID.
 */
export function normalizeShopifyProductDelete(productId: number, revision = 1): CanonicalCatalogItem {
  return {
    action: 'delete',
    source_id: productId,
    revision
  };
}

/**
 * Transforms an array of Shopify raw products into batches adhering to syncCatalogSchema.
 */
export function chunkShopifyCatalog(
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

export class ShopifyCatalogConnector {
  constructor(
    private db: PrismaClient,
    private config: ShopifyConfig
  ) {}

  get isConfigured(): boolean {
    return Boolean(this.config.shopDomain && this.config.accessToken);
  }

  /**
   * Handles incoming Shopify Webhook and translates it to canonical catalog actions.
   */
  handleWebhook(input: {
    topic: string;
    rawBody: Buffer | string;
    hmacHeader?: string;
  }): { action: 'upsert' | 'delete' | 'ignored'; item?: CanonicalCatalogItem } {
    if (this.config.webhookSecret) {
      const isValid = verifyShopifyWebhook(input.rawBody, input.hmacHeader, this.config.webhookSecret);
      if (!isValid) {
        throw new Error('invalid_shopify_hmac');
      }
    }

    const payload = typeof input.rawBody === 'string'
      ? JSON.parse(input.rawBody)
      : JSON.parse(input.rawBody.toString('utf8'));

    if (input.topic === 'products/delete') {
      const id = payload.id;
      if (!id) return { action: 'ignored' };
      return {
        action: 'delete',
        item: normalizeShopifyProductDelete(Number(id), Date.now())
      };
    }

    if (input.topic === 'products/create' || input.topic === 'products/update') {
      return {
        action: 'upsert',
        item: normalizeShopifyProduct(payload, Date.now())
      };
    }

    return { action: 'ignored' };
  }
}
