import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { categorySitemapEntries, productSitemapEntries, staticSitemapEntries } from '../lib/seo';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Build the sitemap when it is requested, not once at deploy time, so products added,
  // edited, deactivated or deleted in admin show up without a redeploy. The catalogue read
  // itself is cached for a few minutes (lib/catalogServer.ts), so this stays fast.
  await connection();
  const [categories, products] = await Promise.all([
    categorySitemapEntries(),
    productSitemapEntries(),
  ]);
  // Never list the same address twice
  const seen = new Set<string>();
  return [...staticSitemapEntries(), ...categories, ...products].filter((e) => {
    if (seen.has(e.url)) return false;
    seen.add(e.url);
    return true;
  });
}
