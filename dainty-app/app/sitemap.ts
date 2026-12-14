import type { MetadataRoute } from 'next';
import { categorySitemapEntries, productSitemapEntries, staticSitemapEntries } from '../lib/seo';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products] = await Promise.all([
    categorySitemapEntries(),
    productSitemapEntries(),
  ]);
  return [...staticSitemapEntries(), ...categories, ...products];
}
