'use client';

// Public "link in bio" page for Instagram.
// Shows every carousel already published from Social Publishing; tapping a
// post opens that exact product on the store. Read-only: no cart, checkout,
// order or customer data is touched here.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2, ShoppingBag } from 'lucide-react';

function InstagramGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
    </svg>
  );
}
import { supabase } from '../../lib/supabase';

type FeedPost = {
  post_id: string;
  product_id: string;
  product_name: string;
  image_url: string | null;
  permalink: string | null;
  published_at: string | null;
};

export default function InstagramShopPage() {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase.rpc('instagram_shop_feed', { max_posts: 60 });
        if (error || !Array.isArray(data)) throw error || new Error('No feed');
        const feed = data as FeedPost[];

        // Hide posts whose product has since been removed from the store,
        // and show each product once (its most recent post).
        const ids = Array.from(new Set(feed.map((p) => String(p.product_id))));
        let live = new Set<string>(ids);
        if (ids.length > 0) {
          const { data: prods, error: prodErr } = await supabase.from('products').select('id').in('id', ids);
          if (!prodErr && Array.isArray(prods)) live = new Set(prods.map((p: { id: string | number }) => String(p.id)));
        }
        const seen = new Set<string>();
        const visible = feed.filter((p) => {
          const id = String(p.product_id);
          if (!live.has(id) || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        if (!cancelled) setPosts(visible);
      } catch {
        if (!cancelled) setPosts([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="min-h-screen w-full bg-white text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" aria-label="Dainty Import home">
            <img src="/logo.png" alt="Dainty Import" className="h-7 w-auto object-contain sm:h-8" />
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#fa9d26] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#e68a15] active:scale-95"
          >
            <ShoppingBag className="h-4 w-4" /> Shop all
          </Link>
        </div>
      </header>

      <section className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        <div className="mb-5 text-center">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-[#e68a15]">
            <InstagramGlyph className="h-3.5 w-3.5" /> From our Instagram
          </p>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">Tap a post to shop it</h1>
          <p className="mt-1.5 text-sm text-stone-500">Every item ships from China to Nigeria by Air or Sea.</p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20 text-sm text-stone-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading posts…
          </div>
        ) : posts.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white px-6 py-12 text-center">
            <p className="text-sm font-semibold text-stone-700">New posts are on the way.</p>
            <p className="mt-1 text-xs text-stone-500">In the meantime, browse everything in the store.</p>
            <Link
              href="/"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#fa9d26] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#e68a15]"
            >
              Browse the store <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1 sm:gap-2">
            {posts.map((post) => (
              <Link
                key={post.post_id}
                href={`/?product=${encodeURIComponent(post.product_id)}&from=instagram`}
                className="group relative block aspect-[4/5] overflow-hidden rounded-md bg-stone-100 sm:rounded-lg"
                aria-label={`Shop ${post.product_name}`}
              >
                {post.image_url ? (
                  <img
                    src={post.image_url}
                    alt={post.product_name}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-2 text-center text-[11px] font-semibold text-stone-500">{post.product_name}</div>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1.5 pt-6">
                  <span className="block truncate text-[10px] font-semibold text-white sm:text-xs">{post.product_name}</span>
                  <span className="mt-0.5 inline-flex items-center gap-0.5 rounded bg-[#fa9d26] px-1.5 py-0.5 text-[9px] font-bold text-white sm:text-[10px]">
                    Shop <ArrowRight className="h-2.5 w-2.5" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
