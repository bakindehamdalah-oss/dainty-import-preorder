// Server-only catalogue reads for search-engine pages (product pages, sitemap).
// Cached for a few minutes so Google gets fast pages without hitting Supabase on every visit;
// the storefront still loads live data in the browser, so customers always see current prices.
import { createClient } from '@supabase/supabase-js';
import { cacheLife } from 'next/cache';
import { cleanDescription, isCodeName, productCode, naira, priceFacts, productColors, productImages, productName, productSeoDescription, productSeoTitle } from './productSeo';

export type CatalogProduct = Record<string, unknown> & {
  id: string;
  category_id: string | null;
  name?: string | null;
  title?: string | null;
  description: string | null;
  image_url: string | null;
  retail_price: number;
  wholesale_price: number;
  is_active?: boolean | null;
  created_at?: string | null;
};
export type CatalogCategory = Record<string, unknown> & { id: string; name: string; slug: string };
export type CatalogSettings = Record<string, unknown> & { id: number; whatsapp_number: string | null };

function serverClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!url.startsWith('http') || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function getCatalog(): Promise<{
  products: CatalogProduct[];
  categories: CatalogCategory[];
  settings: CatalogSettings | null;
}> {
  'use cache';
  cacheLife('minutes');
  const sb = serverClient();
  if (!sb) return { products: [], categories: [], settings: null };
  const [settingsRes, categoriesRes, productsRes] = await Promise.all([
    sb.from('store_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('categories').select('*').order('name', { ascending: true }),
    sb.from('products').select('*').order('created_at', { ascending: false }),
  ]);
  if (categoriesRes.error || productsRes.error) {
    throw new Error(categoriesRes.error?.message || productsRes.error?.message || 'Catalog unavailable');
  }
  // Deactivated products are treated as unavailable: no page, not in the sitemap
  const products = ((productsRes.data || []) as CatalogProduct[]).filter((p) => p.is_active !== false);
  return {
    products,
    categories: (categoriesRes.data || []) as CatalogCategory[],
    settings: (settingsRes.data as CatalogSettings | null) || null,
  };
}

/** Products that deserve their own search result (stock-code names like "PC 0000 1" are kept out). */
/**
 * A product is offered to Google when it has meaningful information of its own:
 *  - at least one photo, and
 *  - a name with real words (a customer-facing name, or a descriptive saved name), or a
 *    written description that no other product shares.
 * Code-only items such as "PC 0000 1" with the shared category text stay out of the sitemap
 * (their pages still work, marked noindex) and join automatically once the admin gives them a
 * customer-facing name or their own description. Nothing is excluded permanently.
 */
export function isIndexable(p: CatalogProduct, products: CatalogProduct[]): boolean {
  if (p.is_active === false) return false;
  if (productImages(p).length === 0) return false;
  if (!isCodeName(productName(p))) return true;
  const own = cleanDescription(p.description);
  if (own.length < 30) return false;
  return !products.some((o) => o.id !== p.id && cleanDescription(o.description) === own);
}

/**
 * Several items can share a name (e.g. the same watch listed per colour). To keep every
 * title and description unique, the first distinguishing fact is added: price, then
 * colours, then a short item code.
 */
function distinguishing(p: CatalogProduct, products: CatalogProduct[]): { title?: string; extra?: string } {
  const key = productName(p).toLowerCase();
  const group = products.filter((o) => productName(o).toLowerCase() === key);
  if (group.length < 2) return {};
  // A product code like "PC 0000 1" when the item has a customer-facing name, else a short id
  const hasCode = (o: CatalogProduct) => productCode(o) !== productName(o);
  const code = (o: CatalogProduct) => (hasCode(o) ? productCode(o) : `Item ${String(o.id).slice(0, 4).toUpperCase()}`);
  const price = (o: CatalogProduct) => (priceFacts(o).min > 0 ? naira(priceFacts(o).min) : '');
  const colours = (o: CatalogProduct) => productColors(o).slice(0, 2).join(', ');
  const unique = (fn: (o: CatalogProduct) => string) => {
    const mine = fn(p);
    return Boolean(mine) && group.every((o) => o.id === p.id || fn(o) !== mine);
  };
  // Items with a customer-facing name keep their product code, which is always unique
  if (hasCode(p) && unique(code)) return { title: code(p) };
  if (unique(price)) return { title: price(p) };
  if (unique(colours)) return { title: colours(p), extra: `Colours: ${productColors(p).slice(0, 4).join(', ')}.` };
  if (unique((o) => `${price(o)} ${colours(o)}`)) {
    const list = productColors(p).slice(0, 4).join(', ');
    return { title: [price(p), colours(p)].filter(Boolean).join(', '), extra: list ? `Colours: ${list}.` : '' };
  }
  return { title: [price(p), code(p)].filter(Boolean).join(', '), extra: hasCode(p) ? '' : `${code(p)}.` };
}

export function seoTitleFor(p: CatalogProduct, products: CatalogProduct[], categoryName?: string | null): string {
  return productSeoTitle(p, categoryName, distinguishing(p, products).title);
}

export function seoDescriptionFor(p: CatalogProduct, products: CatalogProduct[], categoryName?: string | null): string {
  return productSeoDescription(p, categoryName, distinguishing(p, products).extra);
}
