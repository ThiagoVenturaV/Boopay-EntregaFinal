import { PrismaClient } from '@prisma/client';
import {
  AuthoritativeQuote,
  CartLineInput,
  CommerceAdapter,
  computeQuoteHash,
  computeShippingCents,
  DeliverySelection
} from '../../commerce/adapter';
import {
  CatalogBundle,
  CatalogProduct,
  DEMO_BUNDLES,
  DEMO_PRODUCTS
} from '../../commerce/catalog-data';

export interface ShopifyCheckoutConfig {
  shopDomain?: string;
  accessToken?: string;
  apiVersion?: string;
}

export interface ShopifyCartSimulationLine {
  id: string;
  quantity: number;
}

export interface ShopifyShippingOption {
  handle: string;
  title: string;
  priceCents: number;
  deliveryDaysEstimate: number;
}

export interface ShopifyCartSimulationResult {
  lines: Array<{
    id: string;
    productTitle: string;
    quantity: number;
    priceCents: number;
    originalPriceCents?: number;
    available: boolean;
  }>;
  shippingOptions: ShopifyShippingOption[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
}

export interface ShopifyOrderPlacementResult {
  externalOrderId: string;
  status: 'open' | 'closed' | 'cancelled';
  simulated: boolean;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export class ShopifyCommerceAdapter implements CommerceAdapter {
  readonly source = 'shopify' as const;
  readonly displayName = 'Shopify Storefront';
  readonly configured: boolean;

  private placedOrders = new Map<string, ShopifyOrderPlacementResult>();

  constructor(
    private db: PrismaClient,
    private config?: ShopifyCheckoutConfig,
    private readonly tenantId?: string
  ) {
    this.configured = Boolean(config?.shopDomain && config?.accessToken);
  }

  private async getAllProducts(): Promise<CatalogProduct[]> {
    try {
      const syncedItems = await this.db.catalogItem.findMany({
        where: this.tenantId
          ? { deleted: false, integration: { tenantId: this.tenantId } }
          : { id: { in: [] } },
        orderBy: { updatedAt: 'desc' },
        take: 50
      });

      const syncedProducts: CatalogProduct[] = [];
      for (const item of syncedItems) {
        try {
          const snap = JSON.parse(item.snapshot);
          const priceNum = Math.round(parseFloat(String(snap.price || '0')) * 100);
          if (priceNum > 0 && snap.name) {
            syncedProducts.push({
              id: `shopify-sync-${item.sourceId}`,
              sku: snap.sku || `SHOP-${item.sourceId}`,
              name: snap.name,
              brand: snap.vendor || 'Shopify Partner',
              category: snap.product_type || 'Geral',
              priceCents: priceNum,
              originalPriceCents: snap.regular_price
                ? Math.round(parseFloat(snap.regular_price) * 100)
                : undefined,
              stock: snap.stock != null ? snap.stock : 10,
              inStock: (snap.stock != null ? snap.stock : 10) > 0,
              imageUrl: snap.images?.[0] || snap.url || '/products/commuter-backpack.png',
              description: snap.description || snap.body_html || '',
              highlights: ['Shopify Sync Oficial', 'Disponibilidade Garantida'],
              attributes: {},
              geoScore: 92,
              geoSignals: ['Shopify Product Schema', 'Inventory API Sync'],
              whyRecommended: 'Sincronizado automaticamente da loja Shopify do lojista.',
              source: 'shopify'
            });
          }
        } catch {
          // ignore parsing error
        }
      }
      return [...syncedProducts, ...DEMO_PRODUCTS];
    } catch {
      return DEMO_PRODUCTS;
    }
  }

  async searchProducts(query: string, opts?: { limit?: number; category?: string }): Promise<CatalogProduct[]> {
    const limit = opts?.limit ?? 10;
    const all = await this.getAllProducts();
    const clean = normalize(query || '');
    if (!clean) return all.slice(0, limit);

    const filtered = all.filter((p) => {
      const matchText = normalize(p.name + ' ' + p.brand + ' ' + p.description + ' ' + p.category);
      return matchText.includes(clean);
    });

    return (filtered.length > 0 ? filtered : all).slice(0, limit);
  }

  async getProduct(ref: string): Promise<CatalogProduct | null> {
    const all = await this.getAllProducts();
    const clean = ref.trim().toLowerCase();
    const norm = normalize(ref);

    return (
      all.find(
        (p) =>
          p.id.toLowerCase() === clean ||
          p.sku.toLowerCase() === clean ||
          normalize(p.name) === norm ||
          normalize(p.id) === norm
      ) || null
    );
  }

  async listBundles(): Promise<CatalogBundle[]> {
    return DEMO_BUNDLES;
  }

  async getBundle(bundleId: string): Promise<CatalogBundle | null> {
    return DEMO_BUNDLES.find((b) => b.id === bundleId) || null;
  }

  async composeBundle(input: { goal: string; maxBudgetCents?: number; tenantId?: string }): Promise<CatalogBundle> {
    const products = await this.searchProducts(input.goal, { limit: 3 });
    const picked = products.length >= 2 ? products.slice(0, 3) : DEMO_PRODUCTS.slice(0, 3);
    const discountPct = 12;
    const items = picked.map((p) => ({
      productId: p.id,
      name: p.name,
      brand: p.brand,
      priceCents: Math.round(p.priceCents * (1 - discountPct / 100)),
      qty: 1,
      imageUrl: p.imageUrl,
      category: p.category
    }));

    const originalTotalCents = picked.reduce((acc, p) => acc + p.priceCents, 0);
    const bundlePriceCents = items.reduce((acc, i) => acc + i.priceCents, 0);

    return {
      id: `shopify-bundle-${Date.now()}`,
      title: `Kit Shopify Boopay: ${picked[0]?.name || 'Equipamentos'}`,
      subtitle: 'Composição dinâmica Shopify com desconto exclusivo Boopay',
      goal: input.goal,
      badge: '12% OFF no Kit',
      discountPct,
      originalTotalCents,
      bundlePriceCents,
      items,
      whyRecommended: `Conjunto selecionado para '${input.goal}' integrado via Shopify Storefront.`,
      source: 'ai_curated'
    };
  }

  async simulateCart(input: {
    lines: ShopifyCartSimulationLine[];
    postalCode?: string;
    country?: string;
  }): Promise<ShopifyCartSimulationResult> {
    const resolvedLines: ShopifyCartSimulationResult['lines'] = [];
    let subtotalCents = 0;
    let discountCents = 0;

    for (const itemInput of input.lines) {
      const product = await this.getProduct(itemInput.id);
      if (!product) continue;

      const qty = itemInput.quantity;
      const listPrice = product.originalPriceCents || product.priceCents;
      const sellingPrice = product.priceCents;

      subtotalCents += listPrice * qty;
      discountCents += Math.max(0, (listPrice - sellingPrice) * qty);

      resolvedLines.push({
        id: product.id,
        productTitle: product.name,
        quantity: qty,
        priceCents: sellingPrice,
        originalPriceCents: listPrice > sellingPrice ? listPrice : undefined,
        available: product.stock >= qty
      });
    }

    const shippingOptions: ShopifyShippingOption[] = [
      {
        handle: 'standard',
        title: 'Shopify Standard Shipping',
        priceCents: subtotalCents > 29900 ? 0 : 890,
        deliveryDaysEstimate: 4
      },
      {
        handle: 'express',
        title: 'Shopify Express Courier',
        priceCents: subtotalCents > 45000 ? 0 : 1490,
        deliveryDaysEstimate: 1
      },
      {
        handle: 'pickup',
        title: 'Shopify Local Pickup',
        priceCents: 0,
        deliveryDaysEstimate: 0
      }
    ];

    const shippingCents = shippingOptions[0]?.priceCents || 0;
    const taxCents = 0;
    const totalCents = Math.max(0, subtotalCents - discountCents + shippingCents + taxCents);

    return {
      lines: resolvedLines,
      shippingOptions,
      subtotalCents,
      discountCents,
      shippingCents,
      taxCents,
      totalCents
    };
  }

  async quote(lines: CartLineInput[], delivery?: DeliverySelection | null): Promise<AuthoritativeQuote> {
    const resolvedLines: AuthoritativeQuote['lines'] = [];
    let subtotalCents = 0;
    let discountCents = 0;

    for (const line of lines) {
      const prod = await this.getProduct(line.productRef);
      if (!prod) continue;

      let effectivePrice = prod.priceCents;
      let effectiveOriginal = prod.originalPriceCents;
      let bundleTitle: string | null = null;

      if (line.bundleId) {
        const bundle = await this.getBundle(line.bundleId);
        if (bundle) {
          bundleTitle = bundle.title;
          const bundleItem = bundle.items.find((bi) => bi.productId === prod.id);
          if (bundleItem) {
            effectivePrice = bundleItem.priceCents;
            effectiveOriginal = prod.priceCents;
          }
        }
      }

      const basePrice = effectiveOriginal || effectivePrice;
      const sellingPrice = effectivePrice;
      const qty = line.qty;

      subtotalCents += basePrice * qty;
      discountCents += Math.max(0, (basePrice - sellingPrice) * qty);

      resolvedLines.push({
        productRef: prod.id,
        name: prod.name,
        brand: prod.brand,
        category: prod.category,
        priceCents: sellingPrice,
        originalPriceCents: basePrice > sellingPrice ? basePrice : undefined,
        qty,
        stock: prod.stock,
        imageUrl: prod.imageUrl,
        bundleId: line.bundleId ?? null,
        bundleTitle,
        geoScore: prod.geoScore,
        whyRecommended: prod.whyRecommended
      });
    }

    const shippingCents = resolvedLines.length > 0
      ? computeShippingCents(subtotalCents, discountCents, delivery)
      : 0;

    const taxCents = 0;
    const totalCents = Math.max(0, subtotalCents - discountCents + shippingCents + taxCents);

    const quoteHash = computeQuoteHash({
      source: this.source,
      lines: resolvedLines.map((l) => ({ productRef: l.productRef, priceCents: l.priceCents, qty: l.qty })),
      subtotalCents,
      discountCents,
      shippingCents,
      totalCents,
      deliveryType: delivery?.type,
      cep: delivery?.cep
    });

    return {
      source: this.source,
      lines: resolvedLines,
      subtotalCents,
      discountCents,
      shippingCents,
      taxCents,
      totalCents,
      quoteHash
    };
  }

  async createOrder(input: {
    orderId: string;
    quote: AuthoritativeQuote;
    delivery: DeliverySelection;
    paymentMethod: string;
  }): Promise<{ externalOrderId: string; simulated: boolean }> {
    const existing = this.placedOrders.get(input.orderId);
    if (existing) {
      return {
        externalOrderId: existing.externalOrderId,
        simulated: existing.simulated
      };
    }

    const externalOrderId = `SHOPIFY-${input.orderId}`;
    const result: ShopifyOrderPlacementResult = {
      externalOrderId,
      status: 'open',
      simulated: !this.configured
    };

    this.placedOrders.set(input.orderId, result);

    return {
      externalOrderId: result.externalOrderId,
      simulated: result.simulated
    };
  }
}
