import type { PrismaClient } from '@prisma/client';
import { readStorefrontOffers, storefrontPriceCents } from './discovery';

type CatalogVariant = {
  offerId: string;
  variantId: number | null;
  revision: string;
  name: string;
  sku: string;
  attributes: Record<string, string>;
  imageUrl: string | null;
  priceCents: number;
  inStock: boolean;
  description?: string | null;
};

type Option = { name: string; label: string };
type PriceFilter = { min?: number; max?: number };

const catalogIdentifier = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?::\d*:[0-9]{1,19})?$/;

function variantIdentifier(variant: CatalogVariant) {
  return [variant.offerId, variant.variantId ?? '', variant.revision].join(':');
}

function variantOptions(variant: CatalogVariant) {
  return Object.entries(variant.attributes).map(([name, label]) => ({ name, label }));
}

function plainDescription(variant: CatalogVariant) {
  return { plain: variant.description?.slice(0, 4000).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200) || variant.name };
}

function money(amount: number) {
  return { amount, currency: 'BRL' };
}

export function catalogVariant(variant: CatalogVariant) {
  const options = variantOptions(variant);
  return {
    id: variantIdentifier(variant), title: variant.name,
    ...(variant.sku && { sku: variant.sku }), description: plainDescription(variant), price: money(variant.priceCents),
    availability: { available: variant.inStock }, ...(options.length && { options })
  };
}

export function catalogProduct(variant: CatalogVariant, min: number, max: number) {
  const image = variant.imageUrl && URL.parse(variant.imageUrl);
  return {
    id: variant.offerId, title: variant.name, description: plainDescription(variant),
    price_range: { min: money(min), max: money(max) },
    ...(image && image.protocol === 'https:' && !image.username && !image.password && {
      media: [{ type: 'image', url: image.href, alt_text: variant.name }]
    })
  };
}

const productRange = (featured: CatalogVariant, variants: CatalogVariant[]) =>
  catalogProduct(featured, Math.min(...variants.map(v => v.priceCents)), Math.max(...variants.map(v => v.priceCents)));

export async function readUcpProducts(db: PrismaClient, merchantId: number, ids: string[]) {
  const products = new Map<string, CatalogVariant[]>();
  const offerIds = [...new Set(ids.filter(id => catalogIdentifier.test(id)).map(id => id.split(':')[0]))];
  const offers = await readStorefrontOffers(db, offerIds, merchantId);
  const variants = offers.map(({ price, ...offer }) => ({ ...offer, priceCents: storefrontPriceCents(price), inStock: offer.inStock === true }))
    .sort((a, b) => Number(b.inStock) - Number(a.inStock) || (a.variantId ?? 0) - (b.variantId ?? 0));
  for (const variant of variants) {
    const group = products.get(variant.offerId);
    if (group) group.push(variant);
    else products.set(variant.offerId, [variant]);
  }
  return products;
}

function priceMatches(variant: CatalogVariant, price?: PriceFilter) {
  return variant.priceCents >= (price?.min ?? 0) && variant.priceCents <= (price?.max ?? Infinity);
}

function matches(variant: CatalogVariant, selections: Option[]) {
  return selections.every(({ name, label }) => Object.hasOwn(variant.attributes, name) && variant.attributes[name] === label);
}

function exactVariant(id: string, variants: CatalogVariant[]) {
  const variantId = id.split(':')[1];
  return variants.find(variant => variantId === String(variant.variantId ?? ''));
}

export function catalogLookup(ids: string[], products: Map<string, CatalogVariant[]>, price?: PriceFilter) {
  const results = new Map<string, Map<CatalogVariant, { id: string; match: string }[]>>();
  for (const id of new Set(ids)) {
    if (!catalogIdentifier.test(id)) continue;
    const offerId = id.split(':')[0];
    const variants = products.get(offerId)?.filter(variant => priceMatches(variant, price)) ?? [];
    const featured = id === offerId;
    const variant = featured ? variants[0] : exactVariant(id, variants);
    if (!variant) continue;
    const product = results.get(offerId) ?? new Map();
    const inputs = product.get(variant) ?? [];
    inputs.push({ id, match: featured ? 'featured' : 'exact' });
    product.set(variant, inputs);
    results.set(offerId, product);
  }
  return [...results].map(([offerId, selected]) => ({
    ...productRange([...selected.keys()][0], products.get(offerId)!.filter(variant => priceMatches(variant, price))),
    variants: [...selected].map(([variant, inputs]) => ({ ...catalogVariant(variant), inputs }))
  }));
}

export function catalogProductDetail(id: string, variants: CatalogVariant[], selection?: Option[], preferences?: string[], price?: PriceFilter) {
  const exact = id.includes(':') ? exactVariant(id, variants) : undefined;
  if (id.includes(':') && !exact) return null;
  const eligible = variants.filter(variant => priceMatches(variant, price));
  if (!eligible.length) return null;
  let selected = exact ? variantOptions(exact) : selection ?? variantOptions(eligible[0]);
  if (!exact && selection?.length) {
    const priority = [...new Set([...(preferences ?? []), ...selected.map(option => option.name)])];
    selected = [...selected].sort((a, b) => priority.indexOf(a.name) - priority.indexOf(b.name));
    while (selected.length && !variants.some(variant => matches(variant, selected))) selected.pop();
  }
  const matching = eligible.filter(variant => matches(variant, selected));
  if (!matching.length || (exact && !matching.includes(exact))) return null;
  const featured = exact ?? matching[0];
  const axes = new Map<string, Set<string>>();
  for (const variant of variants) {
    for (const { name, label } of variantOptions(variant)) {
      const values = axes.get(name) ?? new Set();
      values.add(label);
      axes.set(name, values);
    }
  }
  const options = [...axes].map(([name, values]) => {
    const otherSelections = selected.filter(option => option.name !== name);
    const availability = new Map<string, boolean>();
    for (const variant of variants) {
      if (!Object.hasOwn(variant.attributes, name) || !matches(variant, otherSelections)) continue;
      const label = variant.attributes[name];
      availability.set(label, availability.get(label) === true || (variant.inStock && priceMatches(variant, price)));
    }
    return {
      name,
      values: [...values].map(label => ({ label, exists: availability.has(label), available: availability.get(label) === true }))
    };
  });
  return {
    ...productRange(featured, eligible),
    variants: [featured, ...matching.filter(variant => variant !== featured)].map(catalogVariant),
    ...(options.length > 0 && { selected, options })
  };
}
