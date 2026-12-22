// Optional per-product pricing extras, stored as hidden metadata in the product description
// (same pattern as MOQ / shipping tags) so products save on any database schema.
//
//  <!--dainty_bulk_only:1-->                         item is sold in bulk only: only Wholesale and Carton/Bulk prices apply
//  <!--dainty_carton:{"p":1200,"q":100}-->            optional Carton/Bulk price per piece (p) from q pieces of this item
//  <!--dainty_size_prices:{"S":{"r":5000,"w":4500,"c":4000}}-->  optional price per size (retail / wholesale / carton)
//  <!--dainty_size_ship:{"XL":{"a":2000,"s":800}}-->           optional estimated shipping per piece per size (air / sea)
//
// A size's shipping fee only replaces the product's own fee for a method the product offers
// (a product with no air fee is never shipped by air, whatever a size says).
//
// Prices are chosen automatically from the quantity in the cart:
//   below the wholesale MOQ -> Retail, from the wholesale MOQ -> Wholesale, from the carton MOQ -> Carton/Bulk.
// When sizes have their own prices, each size reaches its MOQs on its own (pieces of that size only).
// Products without these tags behave as normal retail items.

export type PriceTier = 'retail' | 'wholesale' | 'carton';
// r/w/c = prices. a/s = estimated air/sea shipping per piece (kept in their own tag, never used for pricing).
export type SizePriceEntry = { r?: number; w?: number; c?: number; a?: number; s?: number };
export type SizePriceMap = Record<string, SizePriceEntry>;
export type CartonPricing = { price: number; moq: number };

type PricedProduct = {
  description?: string | null;
  retail_price?: number | null;
  wholesale_price?: number | null;
};

const BULK_RE = /<!--dainty_bulk_only:(1|true)-->/;
const SIZE_PRICES_RE = /<!--dainty_size_prices:([\s\S]*?)-->/;
const SIZE_SHIP_RE = /<!--dainty_size_ship:([\s\S]*?)-->/;
const CARTON_RE = /<!--dainty_carton:([\s\S]*?)-->/;

export const TIER_LABEL: Record<PriceTier, string> = {
  retail: 'Retail',
  wholesale: 'Wholesale',
  carton: 'Carton/Bulk',
};

function normSize(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function positive(n: unknown): number | undefined {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

export function isBulkOnly(product: PricedProduct | null | undefined): boolean {
  return Boolean(product?.description && BULK_RE.test(product.description));
}

/** Optional Carton/Bulk price (per piece) and the minimum pieces of this item to get it. */
export function getCartonPricing(product: PricedProduct | null | undefined): CartonPricing | null {
  const d = product?.description;
  if (!d) return null;
  const m = d.match(CARTON_RE);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]) as Record<string, unknown>;
    const price = positive(parsed?.p);
    const moq = positive(parsed?.q);
    if (!price || !moq) return null;
    return { price, moq: Math.round(moq) };
  } catch {
    return null;
  }
}

export function getSizePrices(product: PricedProduct | null | undefined): SizePriceMap {
  const d = product?.description;
  if (!d) return {};
  const m = d.match(SIZE_PRICES_RE);
  if (!m) return {};
  try {
    const parsed = JSON.parse(m[1]);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: SizePriceMap = {};
    for (const [size, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!size.trim() || !val || typeof val !== 'object') continue;
      const v = val as Record<string, unknown>;
      const entry: SizePriceEntry = {};
      const r = positive(v.r);
      const w = positive(v.w);
      const c = positive(v.c);
      if (r) entry.r = r;
      if (w) entry.w = w;
      if (c) entry.c = c;
      if (entry.r || entry.w || entry.c) out[size.trim()] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

/** Optional estimated shipping per size: { size: { a: air, s: sea } }. */
export function getSizeShipping(product: PricedProduct | null | undefined): Record<string, { a?: number; s?: number }> {
  const d = product?.description;
  if (!d) return {};
  const m = d.match(SIZE_SHIP_RE);
  if (!m) return {};
  try {
    const parsed = JSON.parse(m[1]);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, { a?: number; s?: number }> = {};
    for (const [size, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!size.trim() || !val || typeof val !== 'object') continue;
      const v = val as Record<string, unknown>;
      const a = positive(v.a);
      const sea = positive(v.s);
      if (a || sea) out[size.trim()] = { ...(a ? { a } : {}), ...(sea ? { s: sea } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

/** Size prices and size shipping together, for the admin editor. */
export function getAdminSizeEntries(product: PricedProduct | null | undefined): SizePriceMap {
  const out: SizePriceMap = {};
  for (const [k, v] of Object.entries(getSizePrices(product))) out[k] = { ...v };
  for (const [k, v] of Object.entries(getSizeShipping(product))) out[k] = { ...(out[k] || {}), ...v };
  return out;
}

/**
 * Estimated air/sea shipping per piece for a size. `base` is the product's own fees.
 * A size fee only applies to a method the product offers; otherwise the product fee is used.
 */
export function applySizeShipping(
  product: PricedProduct | null | undefined,
  base: { air: number; sea: number },
  size?: string | null
): { air: number; sea: number } {
  if (!size) return base;
  const map = getSizeShipping(product);
  let entry = map[size];
  if (!entry) {
    const key = normSize(size);
    for (const [k, v] of Object.entries(map)) if (normSize(k) === key) { entry = v; break; }
  }
  if (!entry) return base;
  return {
    air: base.air > 0 && entry.a ? entry.a : base.air,
    sea: base.sea > 0 && entry.s ? entry.s : base.sea,
  };
}

export function hasSizePrices(product: PricedProduct | null | undefined): boolean {
  return Object.keys(getSizePrices(product)).length > 0;
}

/**
 * When sizes have their own prices, each size counts toward its own Wholesale and Carton/Bulk MOQ
 * (e.g. 12 pcs of 40*60cm for its wholesale price), instead of all sizes added together.
 */
export function hasPerSizeMoq(product: PricedProduct | null | undefined): boolean {
  return hasSizePrices(product);
}

/** Normalised size key used to count pieces of the same size. */
export function sizeKey(size?: string | null): string {
  return size ? normSize(size) : '';
}

function findSizeEntry(map: SizePriceMap, size?: string | null): SizePriceEntry | undefined {
  if (!size) return undefined;
  if (map[size]) return map[size];
  const key = normSize(size);
  for (const [k, v] of Object.entries(map)) {
    if (normSize(k) === key) return v;
  }
  return undefined;
}

/**
 * Whether the product has a wholesale price level. Normal items need a wholesale price and an MOQ
 * of 2 or more (an MOQ of 1 would give everyone the wholesale price). Bulk-only items always have it.
 */
export function hasWholesaleTier(product: PricedProduct, wholesaleMoq: number): boolean {
  // A wholesale price can be the main one or one set on any size
  const sizeWholesale = Object.values(getSizePrices(product)).some((e) => Boolean(e.w));
  if (!(Number(product.wholesale_price) > 0) && !sizeWholesale) return isBulkOnly(product);
  return isBulkOnly(product) || wholesaleMoq >= 2;
}

/**
 * Price level that applies automatically from the quantities in the cart.
 *  itemQty      = pieces of this product (all sizes/colours), or of the one size when sizes have their own prices
 *  wholesaleQty = pieces counted toward the wholesale MOQ (the category total for category-wide MOQs)
 */
export function resolvePriceTier(
  product: PricedProduct,
  opts: { itemQty: number; wholesaleQty: number; wholesaleMoq: number }
): PriceTier {
  const carton = getCartonPricing(product);
  if (carton && opts.itemQty >= carton.moq) return 'carton';
  if (isBulkOnly(product)) return 'wholesale';
  if (hasWholesaleTier(product, opts.wholesaleMoq) && opts.wholesaleQty >= opts.wholesaleMoq) return 'wholesale';
  return 'retail';
}

/**
 * Unit price for a product at a price level and (optional) selected size.
 * Bulk-only items never use the retail price.
 */
export function getUnitPrice(product: PricedProduct, tier: PriceTier, size?: string | null): number {
  const bulk = isBulkOnly(product);
  const retail = Number(product.retail_price) || 0;
  const wholesale = Number(product.wholesale_price) || 0;
  const carton = getCartonPricing(product);
  const entry = findSizeEntry(getSizePrices(product), size);

  const wholesalePrice = (): number => {
    if (entry?.w) return entry.w;
    if (wholesale > 0) return wholesale;
    return entry?.r ?? retail;
  };

  let effective: PriceTier = tier;
  if (effective === 'carton' && !carton) effective = 'wholesale';
  if (effective === 'retail' && bulk) effective = 'wholesale';

  if (effective === 'carton') return entry?.c ?? carton!.price;
  if (effective === 'wholesale') return wholesalePrice();
  return entry?.r ?? retail;
}

/** The price level a product starts at (the main price shown on the card). */
export function startingTier(product: PricedProduct): PriceTier {
  return isBulkOnly(product) ? 'wholesale' : 'retail';
}

/** Lowest and highest unit price across sizes (for "from" labels). */
export function getPriceRange(
  product: PricedProduct,
  tier: PriceTier,
  sizes: string[] = []
): { min: number; max: number } {
  let keys = sizes;
  if (keys.length === 0) {
    // Fall back to the sizes saved with the product, then to sizes that have a price
    const m = product.description?.match(/<!--dainty_sizes:(.*?)-->/);
    try {
      const parsed = m ? JSON.parse(m[1]) : null;
      if (Array.isArray(parsed)) keys = parsed.map((x) => String(x).trim()).filter(Boolean);
    } catch {
      keys = [];
    }
    if (keys.length === 0) keys = Object.keys(getSizePrices(product));
  }
  const prices = keys.map((s) => getUnitPrice(product, tier, s));
  if (prices.length === 0) {
    const p = getUnitPrice(product, tier, null);
    return { min: p, max: p };
  }
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** Build the hidden metadata tags to append to a description. Returns '' when nothing is set. */
export function buildPricingMetaTags(opts: {
  bulkOnly: boolean;
  sizePrices: SizePriceMap;
  sizes: string[];
  cartonPrice?: string | number | null;
  cartonMoq?: string | number | null;
  /** Product's own fees; a size fee is only kept for a method the product offers. */
  airFee?: number;
  seaFee?: number;
}): string {
  const tags: string[] = [];
  if (opts.bulkOnly) tags.push('<!--dainty_bulk_only:1-->');
  const cartonPrice = positive(opts.cartonPrice);
  const cartonMoq = positive(opts.cartonMoq);
  const hasCarton = Boolean(cartonPrice && cartonMoq);
  if (hasCarton) tags.push(`<!--dainty_carton:${JSON.stringify({ p: cartonPrice, q: Math.round(cartonMoq!) })}-->`);
  const allowed = new Set(opts.sizes.map(normSize));
  const clean: SizePriceMap = {};
  for (const [size, entry] of Object.entries(opts.sizePrices || {})) {
    if (!allowed.has(normSize(size))) continue;
    const r = opts.bulkOnly ? undefined : positive(entry?.r);
    const w = positive(entry?.w);
    const c = hasCarton ? positive(entry?.c) : undefined;
    if (!r && !w && !c) continue;
    clean[size.trim()] = { ...(r ? { r } : {}), ...(w ? { w } : {}), ...(c ? { c } : {}) };
  }
  if (Object.keys(clean).length > 0) {
    // JSON never contains "--" from numbers/keys unless a size name does; neutralise it to keep the comment valid.
    tags.push(`<!--dainty_size_prices:${JSON.stringify(clean).replace(/--/g, '-\\u002d')}-->`);
  }
  const airOn = Number(opts.airFee) > 0;
  const seaOn = Number(opts.seaFee) > 0;
  const ship: Record<string, { a?: number; s?: number }> = {};
  for (const [size, entry] of Object.entries(opts.sizePrices || {})) {
    if (!allowed.has(normSize(size))) continue;
    const a = airOn ? positive(entry?.a) : undefined;
    const sea = seaOn ? positive(entry?.s) : undefined;
    if (a || sea) ship[size.trim()] = { ...(a ? { a } : {}), ...(sea ? { s: sea } : {}) };
  }
  if (Object.keys(ship).length > 0) {
    tags.push(`<!--dainty_size_ship:${JSON.stringify(ship).replace(/--/g, '-\\u002d')}-->`);
  }
  return tags.join('\n');
}
