import type { MetadataRoute } from 'next';
import { getCatalog, isIndexable } from './catalogServer';
import { productImages, productPath } from './productSeo';

/**
 * Canonical public address of the storefront. Always the production domain,
 * so sitemap and robots links never point at preview or vercel.app URLs.
 */
export const SITE_URL = 'https://preorder.daintyimport.com.ng';

/** Build an absolute canonical URL from a path such as "/shop". */
export function absoluteUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return clean === '/' ? `${SITE_URL}/` : `${SITE_URL}${clean}`;
}

/**
 * Private or non-indexable areas. Search, filters and the cart are in-page
 * state (not URLs); query parameters below cover sharing, sign-in and
 * future search/filter links so they never get indexed as duplicates.
 */
export const ROBOTS_DISALLOW: string[] = [
  // Staff dashboard and server endpoints
  '/admin', '/admin/', '/api/',
  // Customer account, orders/checkout and tracking
  '/me$', '/me/', '/me?',
  '/order$', '/order/', '/order?',
  '/track$', '/track/', '/track?',
  // Parameter-based duplicates: wishlist transfer, sign-in, back-links, search/filter/sort
  '/*?*wl=', '/*?*code=', '/*?*from=', '/*?*tab=',
  '/*?*q=', '/*?*search=', '/*?*category=', '/*?*filter=', '/*?*sort=',
];

/** Public pages that exist today and should be indexed. */
export function staticSitemapEntries(): MetadataRoute.Sitemap {
  return [
    { url: absoluteUrl('/'), changeFrequency: 'daily', priority: 1 },
    { url: absoluteUrl('/shop'), changeFrequency: 'weekly', priority: 0.6 },
  ];
}

/**
 * Stage 3 adds one entry per category page that has active products.
 * Kept empty until those pages exist, so the sitemap never lists missing URLs.
 */
export async function categorySitemapEntries(): Promise<MetadataRoute.Sitemap> {
  return [];
}

/**
 * One entry per active product page (with its photos). Stock-code items such as
 * "PC 0000 1" are left out: their pages work for customers but are kept out of Google.
 */
export async function productSitemapEntries(): Promise<MetadataRoute.Sitemap> {
  const { products } = await getCatalog();
  return products.filter((p) => isIndexable(p, products)).map((p) => ({
    url: absoluteUrl(productPath(p)),
    changeFrequency: 'weekly' as const,
    priority: 0.8,
    images: productImages(p).slice(0, 3),
  }));
}
