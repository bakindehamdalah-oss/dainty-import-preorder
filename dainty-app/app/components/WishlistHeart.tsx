'use client';

import { Heart } from 'lucide-react';
import { toggleWishlist, useWishlist } from '../../lib/wishlist';

export default function WishlistHeart({
  productId,
  className = '',
  size = 'md',
}: {
  productId: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const { ids } = useWishlist();
  const saved = ids.has(productId);
  const box = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8 sm:h-9 sm:w-9';
  const icon = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4 sm:h-[18px] sm:w-[18px]';
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void toggleWishlist(productId);
      }}
      aria-pressed={saved}
      aria-label={saved ? 'Remove from wishlist' : 'Add to wishlist'}
      title={saved ? 'Remove from wishlist' : 'Add to wishlist'}
      className={`inline-flex ${box} shrink-0 items-center justify-center rounded-full bg-white/95 shadow-md ring-1 ring-stone-200/70 transition hover:scale-110 active:scale-95 ${className}`}
    >
      <Heart className={`${icon} transition ${saved ? 'fill-[#fa9d26] text-[#fa9d26]' : 'text-stone-600'}`} />
    </button>
  );
}
