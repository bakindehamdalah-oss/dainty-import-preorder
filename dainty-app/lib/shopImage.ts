import type { SyntheticEvent } from 'react';

// Product photos live in Supabase Storage at full size (about 1200px).
// Small spots in the shop (product cards, thumbnails, cart rows) only need a
// small copy, so we ask Vercel's image optimiser for a 384px WebP version.
// Vercel fetches the original from Supabase once, then serves the small copy
// from its own CDN, which keeps Supabase egress low. Full size is still used
// when a customer zooms in.
const SUPABASE_PUBLIC_IMAGE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\//i;

export const SHOP_THUMB_WIDTH = 384;
export const SHOP_THUMB_QUALITY = 75;

export function shopThumbUrl(url?: string | null): string {
  if (!url) return '';
  if (!SUPABASE_PUBLIC_IMAGE.test(url)) return url;
  return `/_next/image?url=${encodeURIComponent(url)}&w=${SHOP_THUMB_WIDTH}&q=${SHOP_THUMB_QUALITY}`;
}

/** src + onError for an <img>: shows the small copy, and quietly falls back to the original photo if the small copy can't load. */
export function shopThumbProps(url?: string | null) {
  const original = url || '';
  return {
    src: shopThumbUrl(original),
    onError: (e: SyntheticEvent<HTMLImageElement>) => {
      const img = e.currentTarget;
      if (original && img.dataset.fallback !== '1') {
        img.dataset.fallback = '1';
        img.src = original;
      }
    },
  };
}
