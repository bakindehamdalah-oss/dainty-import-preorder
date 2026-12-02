'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Copy, Eye, Heart, LogOut, Smartphone, ShoppingBag, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { addPastItemToCart } from '../../lib/reviews';
import { shopThumbProps } from '../../lib/shopImage';
import {
  createWishlistLink,
  forgetWishlistDevice,
  openWishlistSignup,
  showWishlistToast,
  toggleWishlist,
  useWishlist,
} from '../../lib/wishlist';

type WishProduct = {
  id: string;
  title: string | null;
  name: string | null;
  image_url: string | null;
  retail_price: number | null;
  wholesale_price: number | null;
  is_active: boolean | null;
  description: string | null;
  size: string | null;
};

function hasVariants(p: WishProduct) {
  const d = p.description || '';
  const list = (field: 'sizes' | 'colors') => {
    const m = d.match(new RegExp(`<!--dainty_${field}:(.*?)-->`));
    if (!m) return 0;
    try {
      const arr = JSON.parse(m[1]);
      return Array.isArray(arr) ? arr.filter((x) => String(x).trim()).length : 0;
    } catch {
      return 0;
    }
  };
  return !!(p.size && p.size.trim()) || list('sizes') > 0 || list('colors') > 0;
}

export default function MyWishlist() {
  const router = useRouter();
  const { ready, linked, name, phoneHint, items } = useWishlist();
  const [products, setProducts] = useState<Record<string, WishProduct>>({});
  const [loadedIds, setLoadedIds] = useState<string>('');
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);

  const idKey = useMemo(() => items.map((i) => i.product_id).sort().join(','), [items]);

  useEffect(() => {
    if (!idKey) return;
    let active = true;
    supabase
      .from('products')
      .select('id,title,name,image_url,retail_price,wholesale_price,is_active,description,size')
      .in('id', idKey.split(','))
      .then(({ data }) => {
        if (!active) return;
        const map: Record<string, WishProduct> = {};
        for (const p of (data as WishProduct[]) || []) map[p.id] = p;
        setProducts(map);
        setLoadedIds(idKey);
      });
    return () => {
      active = false;
    };
  }, [idKey]);

  const loadingProducts = !!idKey && loadedIds !== idKey;

  async function handleLink() {
    setLinkBusy(true);
    try {
      const url = await createWishlistLink();
      setLinkUrl(url);
    } catch {
      showWishlistToast('Could not create a link. Please try again.', 'error');
    } finally {
      setLinkBusy(false);
    }
  }

  function addToCart(p: WishProduct) {
    if (hasVariants(p)) {
      router.push(`/?product=${p.id}`);
      return;
    }
    const ok = addPastItemToCart({
      productId: p.id,
      title: p.name || p.title || 'Item',
      price: Number(p.retail_price) || 0,
      quantity: 1,
      selectedImage: p.image_url,
    });
    showWishlistToast(ok ? 'Added to your cart' : 'Could not add to cart', ok ? 'added' : 'error');
  }

  return (
    <section id="wishlist" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-stone-900">
          <Heart className="h-4 w-4 fill-[#fa9d26] text-[#fa9d26]" />
          My Wishlist
          {linked && <span className="rounded-full bg-[#fa9d26]/10 px-2 py-0.5 text-[11px] font-bold text-[#b86200]">{items.length} saved</span>}
        </h2>
        {linked && name && (
          <span className="truncate text-[11px] text-stone-500">
            {name} {phoneHint ? `· ${phoneHint}` : ''}
          </span>
        )}
      </div>

      {!ready ? (
        <div className="py-6 text-center text-xs text-stone-500">Loading your wishlist…</div>
      ) : !linked ? (
        <div className="mt-3 rounded-xl border border-dashed border-stone-300 p-5 text-center">
          <p className="text-xs text-stone-600">
            Tap the heart on any product to save it here, or create your wishlist now.
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={openWishlistSignup}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#fa9d26] px-4 py-2 text-xs font-bold text-white hover:bg-[#e68c1d]"
            >
              <Heart className="h-3.5 w-3.5" /> Create Wishlist
            </button>
          </div>
          <p className="mx-auto mt-3 max-w-xs text-[11px] text-stone-500">
            Saved items on another phone? Open My Wishlist on that phone and tap &ldquo;Open on another device&rdquo;.
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-stone-300 p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-[#fa9d26]">
            <Heart className="h-6 w-6" />
          </div>
          <p className="mx-auto mt-3 max-w-xs text-xs text-stone-600">
            Your wishlist is currently empty. Browse our catalogue and save products you&apos;d love to purchase later.
          </p>
          <Link
            href="/"
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#fa9d26] px-4 py-2 text-xs font-bold text-white hover:bg-[#e68c1d]"
          >
            <ShoppingBag className="h-3.5 w-3.5" /> Go to Shop
          </Link>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {items.map((entry) => {
            const p = products[entry.product_id];
            const missing = !loadingProducts && !p;
            const unavailable = missing || (p && p.is_active === false);
            const title = p ? p.name || p.title || 'Product' : missing ? 'No longer available' : 'Loading…';
            return (
              <div key={entry.product_id} className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white">
                <div className="relative aspect-square w-full bg-stone-50 p-2">
                  {p?.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      {...shopThumbProps(p.image_url)}
                      alt={title}
                      loading="lazy"
                      decoding="async"
                      className={`h-full w-full object-contain ${unavailable ? 'opacity-50 grayscale' : ''}`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[11px] text-stone-400">
                      {loadingProducts ? '' : 'No image'}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void toggleWishlist(entry.product_id)}
                    className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-stone-600 shadow ring-1 ring-stone-200 hover:text-red-600"
                    aria-label="Remove from wishlist"
                    title="Remove from wishlist"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-1 flex-col gap-1 p-2">
                  <p className="line-clamp-2 text-[12px] font-semibold leading-snug text-stone-900">{title}</p>
                  {p && <p className="text-sm font-extrabold text-[#b86200]">₦{Number(p.retail_price || 0).toLocaleString()}</p>}
                  <span
                    className={`w-fit rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      unavailable ? 'bg-stone-100 text-stone-500' : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {loadingProducts && !p ? '…' : unavailable ? 'Currently unavailable' : 'Available on preorder'}
                  </span>
                  <div className="mt-auto grid grid-cols-2 gap-1.5 pt-1.5">
                    <button
                      type="button"
                      disabled={!!unavailable || !p}
                      onClick={() => p && addToCart(p)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#fa9d26] px-1.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#e68c1d] disabled:opacity-40"
                    >
                      <ShoppingBag className="h-3 w-3" /> Add to Cart
                    </button>
                    {unavailable ? (
                      <button
                        type="button"
                        onClick={() => void toggleWishlist(entry.product_id)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-stone-200 px-1.5 py-1.5 text-[11px] font-bold text-stone-700 hover:bg-stone-50"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </button>
                    ) : (
                      <Link
                        href={`/?product=${entry.product_id}`}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-stone-200 px-1.5 py-1.5 text-[11px] font-bold text-stone-700 hover:bg-stone-50"
                      >
                        <Eye className="h-3 w-3" /> View
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {linked && (
        <div className="mt-3 border-t border-stone-100 pt-3">
          {linkUrl ? (
            <div className="space-y-2 rounded-xl bg-amber-50/70 p-3">
              <p className="text-[11px] text-stone-700">
                Open this link on your other phone within 30 minutes. It works once. Don&apos;t share it with anyone else.
              </p>
              <div className="flex gap-2">
                <input readOnly value={linkUrl} className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-[11px]" />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(linkUrl).then(
                      () => showWishlistToast('Link copied', 'added'),
                      () => showWishlistToast('Copy the link manually', 'error')
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1.5 text-[11px] font-bold text-white"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleLink}
                disabled={linkBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-[11px] font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                <Smartphone className="h-3.5 w-3.5 text-[#fa9d26]" /> {linkBusy ? 'Creating link…' : 'Open on another device'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Sign out of your wishlist on this phone? If this is the only phone with your wishlist, you will not be able to get these saved items back. To keep them, first use "Open on another device".')) {
                    void forgetWishlistDevice();
                  }
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-500 hover:text-stone-800"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign out on this phone
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
