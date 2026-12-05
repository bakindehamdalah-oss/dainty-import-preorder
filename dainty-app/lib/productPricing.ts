// Optional per-product pricing extras, stored as hidden metadata in the product description
// (same pattern as MOQ / shipping tags) so products save on any database schema.
//
//  <!--dainty_bulk_only:1-->                      item is sold in bulk only (wholesale), minimum = its MOQ
//  <!--dainty_size_prices:{"S":{"r":5000,"w":4500}}-->  optional price per size (r = retail, w = wholesale)
//
// Products without these tags behave exactly as before.

export type SizePriceEntry = { r?: number; w?: number };
export type SizePriceMap = Record<string, SizePriceEntry>;

type PricedProduct = {
  description?: string | null;
  retail_price?: number | null;
  wholesale_price?: number | null;
};

const BULK_RE = /<!--dainty_bulk_only:(1|true)-->/;
const SIZE_PRICES_RE = /<!--dainty_size_prices:([\s\S]*?)-->/;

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
      if (r) entry.r = r;
      if (w) entry.w = w;
      if (entry.r || entry.w) out[size.trim()] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

export function hasSizePrices(product: PricedProduct | null | undefined): boolean {
  return Object.keys(getSizePrices(product)).length > 0;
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

/** The pricing mode that actually applies to this product (bulk-only items are always wholesale). */
export function effectiveMode(product: PricedProduct, mode: 'retail' | 'wholesale'): 'retail' | 'wholesale' {
  return isBulkOnly(product) ? 'wholesale' : mode;
}

/**
 * Unit price for a product in the current mode and (optional) selected size.
 * Normal items with no size prices return exactly what they did before.
 */
export function getUnitPrice(
  product: PricedProduct,
  mode: 'retail' | 'wholesale',
  size?: string | null
): number {
  const bulk = isBulkOnly(product);
  const retail = Number(product.retail_price) || 0;
  const wholesale = Number(product.wholesale_price) || 0;

  let base: number;
  if (bulk) base = wholesale > 0 ? wholesale : retail;
  else base = mode === 'wholesale' ? wholesale : retail;

  const entry = findSizeEntry(getSizePrices(product), size);
  if (entry) {
    if (bulk) return entry.w ?? entry.r ?? base;
    const sized = mode === 'wholesale' ? entry.w : entry.r;
    if (sized) return sized;
  }
  return base;
}

/** Lowest and highest unit price across sizes (for "from" labels). */
export function getPriceRange(
  product: PricedProduct,
  mode: 'retail' | 'wholesale',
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
  const prices = keys.map((s) => getUnitPrice(product, mode, s));
  if (prices.length === 0) {
    const p = getUnitPrice(product, mode, null);
    return { min: p, max: p };
  }
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** Build the hidden metadata tags to append to a description. Returns '' when nothing is set. */
export function buildPricingMetaTags(opts: {
  bulkOnly: boolean;
  sizePrices: SizePriceMap;
  sizes: string[];
}): string {
  const tags: string[] = [];
  if (opts.bulkOnly) tags.push('<!--dainty_bulk_only:1-->');
  const allowed = new Set(opts.sizes.map(normSize));
  const clean: SizePriceMap = {};
  for (const [size, entry] of Object.entries(opts.sizePrices || {})) {
    if (!allowed.has(normSize(size))) continue;
    const r = positive(entry?.r);
    const w = positive(entry?.w);
    if (!r && !w) continue;
    clean[size.trim()] = { ...(r ? { r } : {}), ...(w ? { w } : {}) };
  }
  if (Object.keys(clean).length > 0) {
    // JSON never contains "--" from numbers/keys unless a size name does; neutralise it to keep the comment valid.
    tags.push(`<!--dainty_size_prices:${JSON.stringify(clean).replace(/--/g, '-\\u002d')}-->`);
  }
  return tags.join('\n');
}
