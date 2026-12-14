// Search-engine helpers for product pages. Pure functions only (safe in server and browser code).
import { getDisplayName } from './productDisplayName';
import { getCartonPricing, getPriceRange, getSizePrices, isBulkOnly, startingTier } from './productPricing';

export type SeoProduct = {
  id: string;
  name?: string | null;
  title?: string | null;
  category_id?: string | null;
  description?: string | null;
  image_url?: string | null;
  images?: unknown;
  variants?: { image_url?: string | null }[] | null;
  retail_price?: number | null;
  wholesale_price?: number | null;
  is_active?: boolean | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(value));
}

type NamedProduct = { id: string; name?: string | null; title?: string | null; description?: string | null };

/** The product code / internal name exactly as saved in the admin (e.g. "PC 0000 1"). */
export function productCode(p: NamedProduct): string {
  return String(p.name || p.title || 'Product').trim() || 'Product';
}

/** Name customers and search engines see: the optional customer-facing name, else the saved name. */
export function productName(p: NamedProduct): string {
  return getDisplayName(p) || productCode(p);
}

/** Names like "PC 0000 1" are stock codes with no words a shopper would search for. */
export function isCodeName(name: string): boolean {
  return !/[A-Za-z]{3,}/.test(name);
}

export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'"]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
}

/** Stable, readable product address: /product/retro-chic-bag-816ed840 */
export function productSlug(p: NamedProduct): string {
  const base = slugify(productName(p)) || 'product';
  return `${base}-${String(p.id).slice(0, 8).toLowerCase()}`;
}

/**
 * Address reserved for category landing pages (Stage 3), e.g. /category/iphone-cases.
 * Product breadcrumbs link to it once CATEGORY_PAGES_ENABLED is switched on.
 */
export function categoryPath(c: { slug?: string | null; name: string }): string {
  return `/category/${slugify(c.slug || c.name) || 'all'}`;
}

/** Turned on in Stage 3 when /category/<slug> pages exist. */
export const CATEGORY_PAGES_ENABLED = false;

export function productPath(p: NamedProduct): string {
  return `/product/${productSlug(p)}`;
}

/** Find a product from a /product/<slug> segment (or a full product id from an old link). */
export function findProductBySlug<T extends { id: string }>(products: T[], slug: string): T | null {
  const s = decodeURIComponent(String(slug || '')).toLowerCase();
  if (isUuid(s)) return products.find((p) => p.id.toLowerCase() === s) || null;
  const short = s.match(/-([0-9a-f]{8})$/)?.[1] || (/^[0-9a-f]{8}$/.test(s) ? s : null);
  if (!short) return null;
  const hits = products.filter((p) => p.id.toLowerCase().startsWith(short));
  return hits.length === 1 ? hits[0] : null;
}

export function cleanDescription(description?: string | null): string {
  return (description || '')
    .replace(/<!--dainty_[\s\S]*?-->/g, '')
    .replace(/(?:^|\s*[•|]\s*)(?:sizes?|models?):\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)colors?:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)shipping:\s*(?:sea|air)\s+cargo\s+only/gi, '')
    .replace(/(?:^|\s*[•|]\s*)(?:wholesale\s+)?moq:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)(?:moq\s+)?scope:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)minimum\s+order(?:\s+quantity)?:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)category\s+moq:\s*[^•\n]*/gi, '')
    .replace(/(?:\s*•\s*){2,}/g, ' • ')
    .replace(/^\s*•\s*|\s*•\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function productImages(p: SeoProduct): string[] {
  const list: string[] = [];
  const add = (u: unknown) => {
    if (typeof u === 'string') {
      const c = u.trim();
      if (/^https?:\/\//.test(c) && !list.includes(c)) list.push(c);
    }
  };
  add(p.image_url);
  if (Array.isArray(p.images)) p.images.forEach(add);
  else if (typeof p.images === 'string') {
    try {
      const parsed = JSON.parse(p.images);
      if (Array.isArray(parsed)) parsed.forEach(add);
      else add(p.images);
    } catch {
      p.images.split(',').forEach(add);
    }
  }
  const m = p.description?.match(/<!--dainty_images:(.*?)-->/);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]);
      if (Array.isArray(parsed)) parsed.forEach(add);
    } catch {}
  }
  if (Array.isArray(p.variants)) p.variants.forEach((v) => add(v?.image_url));
  return list;
}

export function productColors(p: SeoProduct): string[] {
  const d = p.description || '';
  const m = d.match(/<!--dainty_colors:(.*?)-->/);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
    } catch {}
  }
  const legacy = d.match(/colors?:\s*([^•\n]+)/i);
  return legacy?.[1] ? legacy[1].split(/[,/|;]+/).map((x) => x.trim()).filter(Boolean) : [];
}

export const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;

function singular(category: string): string {
  return /[^s]s$/i.test(category) ? category.slice(0, -1) : category;
}

/** Name shown to search engines: code-named items get their category in front ("iPhone Case PC 0000 1"). */
export function displayName(p: SeoProduct, categoryName?: string | null): string {
  const name = productName(p);
  return isCodeName(name) && categoryName ? `${singular(categoryName)} ${name}` : name;
}

/** Real prices only: the starting price (range across sizes) plus wholesale / carton when set. */
export function priceFacts(p: SeoProduct) {
  const tier = startingTier(p);
  const range = getPriceRange(p, tier);
  const wholesaleSet = Number(p.wholesale_price) > 0 || Object.values(getSizePrices(p)).some((e) => Boolean(e.w));
  const wholesale = wholesaleSet ? getPriceRange(p, 'wholesale') : null;
  const carton = getCartonPricing(p) ? getPriceRange(p, 'carton') : null;
  return { bulkOnly: isBulkOnly(p), tier, min: range.min, max: range.max, wholesale, carton };
}

function priceSentence(p: SeoProduct): string {
  const f = priceFacts(p);
  if (!(f.min > 0)) return '';
  const from = f.min !== f.max ? `from ${naira(f.min)}` : naira(f.min);
  const parts: string[] = [];
  if (f.bulkOnly) parts.push(`Wholesale ${from}`);
  else {
    parts.push(`Retail ${from}`);
    if (f.wholesale && f.wholesale.min > 0 && f.wholesale.min < f.min) parts.push(`wholesale from ${naira(f.wholesale.min)}`);
  }
  if (f.carton && f.carton.min > 0) parts.push(`carton price ${naira(f.carton.min)}`);
  return parts.join(', ') + '.';
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[\s,.;:–-]+$/, '') + '…';
}

export function productSeoTitle(p: SeoProduct, categoryName?: string | null, label?: string): string {
  const name = displayName(p, categoryName);
  return `${label ? `${name} (${label})` : name} on Preorder in Nigeria | Dainty Import`;
}

export function productSeoDescription(p: SeoProduct, categoryName?: string | null, extra?: string): string {
  const name = displayName(p, categoryName);
  const about = clip(cleanDescription(p.description), 70);
  const lead = `Preorder ${name}${categoryName && !name.toLowerCase().includes(categoryName.toLowerCase()) ? ` (${categoryName})` : ''} from China with Dainty Import.`;
  const tail = 'Ships to Nigeria by air or sea.';
  const code = getDisplayName(p) && productCode(p) !== productName(p) ? `Code ${productCode(p)}.` : '';
  const core = [lead, extra || '', code, priceSentence(p), tail].filter(Boolean).join(' ');
  if (about && core.length + about.length + 2 <= 175) {
    return [lead, `${about}${/[.!?…]$/.test(about) ? '' : '.'}`, extra || '', code, priceSentence(p), tail].filter(Boolean).join(' ');
  }
  return clip(core, 200);
}
