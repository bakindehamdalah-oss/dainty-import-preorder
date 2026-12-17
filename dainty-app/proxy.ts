import { NextResponse, type NextRequest } from 'next/server';
import { isUuid, productPath } from './lib/productSeo';

type ProductRow = { id: string; name?: string | null; title?: string | null; description?: string | null; is_active?: boolean | null };

function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return url.startsWith('http') && key ? { url, key } : null;
}

async function lookup(env: { url: string; key: string }, filter: string): Promise<ProductRow[] | null> {
  const res = await fetch(`${env.url}/rest/v1/products?${filter}&select=id,name,title,description,is_active&limit=3`, {
    headers: { apikey: env.key, Authorization: `Bearer ${env.key}` },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) return null;
  return (await res.json()) as ProductRow[];
}

// A plain, branded page for products that are gone. Sent with a real 404/410 status so search
// engines drop the address instead of treating it as a live page.
function unavailable(status: 404 | 410) {
  const heading = status === 410 ? 'This item is no longer available' : 'Item not found';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${heading} | Dainty Import</title></head><body style="margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#1c1917"><main style="max-width:28rem;margin:0 auto;min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.75rem;padding:1.5rem;text-align:center"><h1 style="font-size:1.125rem;margin:0">${heading}</h1><p style="font-size:.875rem;color:#78716c;margin:0">It may have been removed from the Dainty Import preorder catalogue.</p><a href="/" style="margin-top:.5rem;background:#fa9d26;color:#fff;font-weight:700;font-size:.875rem;padding:.5rem 1rem;border-radius:.75rem;text-decoration:none">Browse the store</a></main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=60', 'x-robots-tag': 'noindex' },
  });
}

// /product/<slug>: removed products answer 404 (deleted / never existed) or 410 (deactivated).
async function productPage(request: NextRequest) {
  // In-app navigations and prefetches keep the normal page behaviour
  if (request.headers.get('rsc') || request.headers.get('next-router-prefetch')) return NextResponse.next();
  const env = supabaseEnv();
  if (!env) return NextResponse.next();
  const slug = decodeURIComponent(request.nextUrl.pathname.slice('/product/'.length)).toLowerCase().replace(/\/+$/, '');
  let filter: string;
  if (isUuid(slug)) {
    filter = `id=eq.${encodeURIComponent(slug)}`;
  } else {
    const short = slug.match(/-([0-9a-f]{8})$/)?.[1] || (/^[0-9a-f]{8}$/.test(slug) ? slug : null);
    if (!short) return unavailable(404);
    filter = `id=gte.${short}-0000-0000-0000-000000000000&id=lte.${short}-ffff-ffff-ffff-ffffffffffff`;
  }
  try {
    const rows = await lookup(env, filter);
    if (!rows) return NextResponse.next(); // lookup failed: let the page decide
    if (rows.length === 0) return unavailable(404);
    if (rows.length === 1 && rows[0].is_active === false) return unavailable(410);
    if (rows.length === 1) {
      // Renamed products: an older address (old name, or a bare id) moves permanently to the current one
      const current = productPath(rows[0]);
      if (request.nextUrl.pathname !== current) {
        const target = new URL(request.nextUrl.toString());
        target.pathname = current;
        return NextResponse.redirect(target, 301);
      }
    }
    return NextResponse.next();
  } catch {
    return NextResponse.next();
  }
}

// Old product links (/?product=<id>, used in Instagram posts, the wishlist and shared links)
// are sent permanently to the product's own page. Unknown products go to the store.
async function legacyProductLink(request: NextRequest, id: string) {
  const rest = new URL(request.nextUrl.toString());
  rest.searchParams.delete('product');

  const env = supabaseEnv();
  if (!isUuid(id) || !env) {
    rest.pathname = '/';
    return NextResponse.redirect(rest, 307);
  }

  try {
    const rows = await lookup(env, `id=eq.${encodeURIComponent(id)}`);
    if (!rows) return NextResponse.next(); // keep the old in-page behaviour if lookup fails
    const product = rows[0];
    if (!product || product.is_active === false) {
      rest.pathname = '/';
      return NextResponse.redirect(rest, 307);
    }
    rest.pathname = productPath(product);
    return NextResponse.redirect(rest, 308);
  } catch {
    return NextResponse.next();
  }
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/product/')) return productPage(request);
  const id = request.nextUrl.searchParams.get('product');
  if (!id) return NextResponse.next();
  return legacyProductLink(request, id);
}

export const config = {
  matcher: ['/', '/product/:path*'],
};
