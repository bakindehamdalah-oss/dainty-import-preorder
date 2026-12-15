import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cacheLife } from 'next/cache';
import StorefrontPage, { type StorefrontInitialData } from '../../Storefront';
import { getCatalog, isIndexable, seoDescriptionFor, seoTitleFor, type CatalogProduct } from '../../../lib/catalogServer';
import {
  CATEGORY_PAGES_ENABLED,
  categoryPath,
  cleanDescription,
  productCode,
  isCodeName,
  displayName,
  findProductBySlug,
  priceFacts,
  productImages,
  productPath,
  productSeoDescription,
  productSlug,
} from '../../../lib/productSeo';
import { absoluteUrl, SITE_URL } from '../../../lib/seo';

type Props = { params: Promise<{ slug: string }> };

// Every active product is built ahead of time; new products get their page on first visit.
export async function generateStaticParams() {
  const { products } = await getCatalog();
  return products.map((p) => ({ slug: productSlug(p) }));
}

// Cached per product link, so a product added after the last deploy gets a complete page
// (title, description, canonical, robots) on its first visit, not the generic site shell.
async function loadProduct(slug: string) {
  'use cache';
  cacheLife('minutes');
  const catalog = await getCatalog();
  const product = findProductBySlug(catalog.products, slug);
  if (!product) return null;
  const category = catalog.categories.find((c) => c.id === product.category_id) || null;
  return { catalog, product, category };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const found = await loadProduct(slug);
  if (!found) return { title: 'Product not found | Dainty Import', robots: { index: false, follow: true } };
  const { catalog, product, category } = found;
  const title = seoTitleFor(product, catalog.products, category?.name);
  const description = seoDescriptionFor(product, catalog.products, category?.name);
  const canonical = absoluteUrl(productPath(product));
  const images = productImages(product).slice(0, 4);
  const name = displayName(product, category?.name);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    robots: isIndexable(product, catalog.products) ? { index: true, follow: true } : { index: false, follow: true },
    openGraph: {
      type: 'website',
      siteName: 'Dainty Import',
      locale: 'en_NG',
      url: canonical,
      title,
      description,
      images: images.length ? images.map((url) => ({ url, alt: name })) : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: images.length ? [images[0]] : undefined,
    },
  };
}

function productJsonLd(product: CatalogProduct, category: { name: string; slug?: string | null } | null) {
  const categoryName = category?.name;
  const url = absoluteUrl(productPath(product));
  const name = displayName(product, categoryName);
  const facts = priceFacts(product);
  const images = productImages(product).slice(0, 8);
  const about = cleanDescription(product.description);
  const seller = { '@type': 'Organization', name: 'Dainty Import', url: `${SITE_URL}/` };
  const offers =
    facts.min > 0
      ? facts.min === facts.max
        ? { '@type': 'Offer', url, priceCurrency: 'NGN', price: facts.min, availability: 'https://schema.org/PreOrder', seller }
        : { '@type': 'AggregateOffer', url, priceCurrency: 'NGN', lowPrice: facts.min, highPrice: facts.max, availability: 'https://schema.org/PreOrder', seller }
      : undefined;
  const productLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name,
    url,
    sku: isCodeName(productCode(product)) ? productCode(product) : product.id.slice(0, 8).toUpperCase(),
    productID: product.id,
    description: about || productSeoDescription(product, categoryName),
    ...(images.length ? { image: images } : {}),
    ...(categoryName ? { category: categoryName } : {}),
    ...(offers ? { offers } : {}),
  };
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
      ...(CATEGORY_PAGES_ENABLED && category
        ? [{ '@type': 'ListItem', position: 2, name: category.name, item: absoluteUrl(categoryPath(category)) }]
        : []),
      { '@type': 'ListItem', position: CATEGORY_PAGES_ENABLED && category ? 3 : 2, name, item: url },
    ],
  };
  return [productLd, breadcrumbLd];
}

function jsonLdScript(data: unknown) {
  // Escape "<" so product text can never close the script tag
  return { __html: JSON.stringify(data).replace(/</g, '\\u003c') };
}

async function ProductContent({ params }: Props) {
  const { slug } = await params;
  const found = await loadProduct(slug);
  if (!found) notFound();
  const { catalog, product, category } = found;

  // Send the item and a handful from its category; the full catalogue still loads in the browser
  const sameCategory = product.category_id
    ? catalog.products.filter((p) => p.category_id === product.category_id && p.id !== product.id).slice(0, 24)
    : [];
  const initialData = {
    products: [product, ...sameCategory],
    categories: catalog.categories,
    settings: catalog.settings,
  } as unknown as StorefrontInitialData;

  return (
    <>
      {productJsonLd(product, category).map((ld, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(ld)} />
      ))}
      <StorefrontPage initialData={initialData} initialProductId={product.id} />
    </>
  );
}

// params are read outside a Suspense boundary on purpose: each product page is then served
// as one complete HTML document (item, price, description, structured data) for search engines.
export default async function ProductPage(props: Props) {
  return <ProductContent params={props.params} />;
}
