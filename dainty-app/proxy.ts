import { NextResponse, type NextRequest } from 'next/server';
import { isUuid, productPath } from './lib/productSeo';

// Old product links (/?product=<id>, used in Instagram posts, the wishlist and shared links)
// are sent permanently to the product's own page. Unknown products go to the store.
export async function proxy(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('product');
  if (!id) return NextResponse.next();

  const rest = new URL(request.nextUrl.toString());
  rest.searchParams.delete('product');

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!isUuid(id) || !url.startsWith('http') || !key) {
    rest.pathname = '/';
    return NextResponse.redirect(rest, 307);
  }

  try {
    const res = await fetch(
      `${url}/rest/v1/products?id=eq.${encodeURIComponent(id)}&select=id,name,title,description,is_active`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(2500) }
    );
    if (!res.ok) return NextResponse.next(); // keep the old in-page behaviour if lookup fails
    const rows = (await res.json()) as { id: string; name?: string | null; title?: string | null; description?: string | null; is_active?: boolean | null }[];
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

export const config = {
  matcher: '/',
};
