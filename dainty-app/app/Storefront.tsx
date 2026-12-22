'use client';

import Link from 'next/link';

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchOrderById, saveCustomerOrder, saveOrderEmail } from '../lib/orderApi';
import { getShippingBatch } from '../lib/shippingBatches';
import CheckoutPaymentModal, { CustomerInfo } from './components/CheckoutPaymentModal';
import {
  PackagePlus,
  AlertCircle,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  HelpCircle,
  Grid,
  Home,
  Info,
  Layers,
  Maximize2,
  MessageCircle,
  Minus,
  Plane,
  Plus,
  Search,
  Ship,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
  User,
  X,
  ZoomIn,
} from 'lucide-react';
import { shopThumbProps } from '../lib/shopImage';
import WishlistHeart from './components/WishlistHeart';
import SizeChartButton from './components/SizeChartButton';
import { findProductBySlug, productPath } from '../lib/productSeo';
import { getMaterial } from '../lib/productMaterial';
import { buildDisplayNameMetaTag, getDisplayName } from '../lib/productDisplayName';

/**
 * How a cart or order line is shown to customers: the customer-facing name when the product has
 * one, with the original product code underneath. The code itself (product name/title) is what is
 * saved on the order and used by staff, so nothing about order processing changes.
 */
function cartLineLabel(product: { id: string; name?: string | null; title?: string | null; description?: string | null }): {
  name: string;
  code: string | null;
} {
  const code = product.name || product.title || 'Product';
  const display = getDisplayName(product);
  if (!display || display.toLowerCase() === code.toLowerCase()) return { name: code, code: null };
  // Optional extras are saved as "<code> – <extra>"; show just the main product's code
  const baseCode = isExtraLineId(product.id) && code.includes(' – ') ? code.slice(0, code.lastIndexOf(' – ')) : code;
  return { name: display, code: baseCode };
}

function cartLineText(product: Parameters<typeof cartLineLabel>[0]): string {
  const l = cartLineLabel(product);
  return l.code ? `${l.name} (${l.code})` : l.name;
}
import {
  applySizeShipping,
  getCartonPricing,
  getPriceRange,
  getUnitPrice,
  hasPerSizeMoq,
  hasWholesaleTier,
  isBulkOnly,
  PriceTier,
  resolvePriceTier,
  sizeKey,
  startingTier,
  TIER_LABEL,
} from '../lib/productPricing';
import { claimOrderForAccount, saveCheckoutDetails } from '../lib/wishlist';
import { extraLineId, getProductExtras, isExtraLineId, parseExtraLineId, ProductExtra } from '../lib/productExtras';

type StoreSettings = {
  id: number;
  whatsapp_number: string | null;
  air_rate_per_kg?: number;
  sea_rate_per_kg?: number;
};

type Category = {
  id: string;
  name: string;
  description?: string;
  slug: string;
  wholesale_moq?: number;
  moq_scope?: 'category' | 'item';
  allow_mix_and_match?: boolean;
  allow_air_shipping?: boolean;
  allow_sea_shipping?: boolean;
};

type Product = {
  id: string;
  category_id: string | null;
  name?: string | null;
  title?: string | null;
  size?: string | null;
  sizes?: string[] | null;
  size_options?: string | null;
  wholesale_moq?: number | null;
  min_order_qty?: number | null;
  moq_scope?: 'category' | 'item' | null;
  description: string | null;
  image_url: string | null;
  images?: string[] | null;
  colors?: string[] | null;
  color_options?: string | null;
  variants?: { color?: string; size?: string; image_url?: string }[] | null;
  retail_price: number;
  wholesale_price: number;
  est_shipping_fee?: number | null;
  est_shipping_fee_air?: number | null;
  est_shipping_fee_sea?: number | null;
};

type CartItem = {
  product: Product;
  quantity: number;
  selectedColor?: string | null;
  selectedSize?: string | null;
  selectedImage?: string | null;
};

// ---------- Optional extras (e.g. pillowcases with a blanket, a box with a watch) ----------
// An extra is added to the cart as its own line with its own quantity. It is a plain retail line:
// no MOQ, no wholesale/carton price, no category count and no shipping estimate of its own.
const EXTRA_CATEGORY = '__extra__';
type ExtraPicks = Record<string, number>;

function makeExtraProduct(parent: Product, extra: ProductExtra): Product {
  const parentName = parent.name || parent.title || 'Product';
  const name = `${parentName} – ${extra.name}`;
  const parentDisplay = getDisplayName(parent);
  const image = extra.image || parent.image_url || null;
  return {
    id: extraLineId(parent.id, extra.id),
    category_id: EXTRA_CATEGORY,
    name,
    title: name,
    size: null,
    sizes: null,
    size_options: null,
    wholesale_moq: null,
    min_order_qty: null,
    moq_scope: 'item',
    // Customer-facing name only (shown in the cart); the line's own name stays the product code
    description: parentDisplay ? buildDisplayNameMetaTag(`${parentDisplay} – ${extra.name}`) || null : null,
    image_url: image,
    images: image ? [image] : null,
    colors: null,
    color_options: null,
    variants: null,
    retail_price: extra.price,
    wholesale_price: 0,
    est_shipping_fee: 0,
    est_shipping_fee_air: null,
    est_shipping_fee_sea: null,
  };
}

/** Finds the product for a saved cart line, including optional extras (priced from the current product). */
function resolveCartProduct(products: Product[], id: string): Product | null {
  const direct = products.find((p) => p.id === id);
  if (direct) return direct;
  const ref = parseExtraLineId(id);
  if (!ref) return null;
  const parent = products.find((p) => p.id === ref.productId);
  if (!parent) return null;
  const extra = getProductExtras(parent).find((e) => e.id === ref.extraId);
  return extra ? makeExtraProduct(parent, extra) : null;
}

function ExtrasPicker({
  extras,
  picks,
  onChange,
  large = false,
  page = false,
  onZoomImage,
}: {
  extras: ProductExtra[];
  picks: ExtraPicks;
  onChange: (next: ExtraPicks) => void;
  large?: boolean;
  /** Product details page: big photo cards so customers can see what each extra is. */
  page?: boolean;
  onZoomImage?: (url: string) => void;
}) {
  if (extras.length === 0) return null;
  const setQty = (id: string, qty: number) => onChange({ ...picks, [id]: Math.max(0, qty) });
  if (page) {
    return (
      <div className="space-y-2" data-testid="extras-picker">
        <p className="text-sm font-bold text-stone-700">Optional extras</p>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {extras.map((ex) => {
            const qty = picks[ex.id] || 0;
            const on = qty > 0;
            return (
              <div
                key={ex.id}
                className={`flex flex-col overflow-hidden rounded-xl border-2 bg-white transition ${on ? 'border-[#fa9d26] bg-amber-50' : 'border-stone-200'}`}
                data-testid="extra-card"
              >
                {ex.image ? (
                  <button
                    type="button"
                    onClick={() => onZoomImage?.(ex.image!)}
                    className="relative block aspect-square w-full bg-white"
                    aria-label={`View ${ex.name} photo`}
                    title="Tap to enlarge"
                  >
                    <img {...shopThumbProps(ex.image)} alt={ex.name} loading="lazy" decoding="async" className="h-full w-full object-contain" />
                    <span className="absolute bottom-1.5 right-1.5 rounded-full bg-white/90 p-1 shadow-sm">
                      <ZoomIn className="h-3.5 w-3.5 text-stone-700" />
                    </span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setQty(ex.id, on ? 0 : 1)}
                  aria-pressed={on}
                  className="flex items-start gap-2 px-2.5 pt-2 text-left"
                  data-testid="extra-toggle"
                >
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-[#fa9d26] bg-[#fa9d26]' : 'border-stone-300 bg-white'}`}>
                    {on && <Check className="h-3 w-3 text-white" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold leading-snug text-stone-800">{ex.name}</span>
                    <span className="block text-xs font-bold text-[#b86200]">+₦{ex.price.toLocaleString()} each</span>
                  </span>
                </button>
                <div className="mt-auto px-2.5 pb-2.5 pt-2">
                  {on ? (
                    <div className="flex items-center justify-between rounded-lg border border-stone-200 bg-white">
                      <button type="button" onClick={() => setQty(ex.id, qty - 1)} className="p-1.5 text-stone-600 hover:bg-stone-100" aria-label={`Fewer ${ex.name}`}>
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-sm font-bold text-stone-900" data-testid="extra-qty">{qty}</span>
                      <button type="button" onClick={() => setQty(ex.id, qty + 1)} className="p-1.5 text-stone-600 hover:bg-stone-100" aria-label={`More ${ex.name}`}>
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setQty(ex.id, 1)}
                      className="w-full rounded-lg border border-stone-200 py-1.5 text-xs font-bold text-stone-700 hover:border-[#fa9d26] hover:text-[#b86200]"
                    >
                      Add extra
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  const txt = large ? 'text-xs' : 'text-[10px] sm:text-[11px]';
  return (
    <div className="space-y-1" data-testid="extras-picker">
      <p className={`${txt} font-bold text-stone-600`}>Optional extras</p>
      {extras.map((ex) => {
        const qty = picks[ex.id] || 0;
        const on = qty > 0;
        return (
          <div
            key={ex.id}
            className={`flex items-center gap-1.5 rounded-lg border px-1.5 py-1 transition ${on ? 'border-[#fa9d26] bg-amber-50' : 'border-stone-200 bg-white'}`}
          >
            <button
              type="button"
              onClick={() => setQty(ex.id, on ? 0 : 1)}
              aria-pressed={on}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              data-testid="extra-toggle"
            >
              <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${on ? 'border-[#fa9d26] bg-[#fa9d26]' : 'border-stone-300 bg-white'}`}>
                {on && <Check className="h-2.5 w-2.5 text-white" />}
              </span>
              {ex.image && (
                <img {...shopThumbProps(ex.image)} alt="" loading="lazy" decoding="async" className={`${large ? 'h-9 w-9' : 'h-6 w-6 sm:h-7 sm:w-7'} shrink-0 rounded border border-stone-200 bg-white object-contain`} />
              )}
              <span className="min-w-0">
                <span className={`block truncate ${txt} font-semibold text-stone-800`}>{ex.name}</span>
                <span className={`block ${large ? 'text-[11px]' : 'text-[10px]'} font-bold text-[#b86200]`}>+₦{ex.price.toLocaleString()} each</span>
              </span>
            </button>
            {on && (
              <div className="flex shrink-0 items-center rounded-md border border-stone-200 bg-white">
                <button type="button" onClick={() => setQty(ex.id, qty - 1)} className="p-0.5 text-stone-600 hover:bg-stone-100" aria-label={`Fewer ${ex.name}`}>
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-4 px-0.5 text-center text-[11px] font-bold text-stone-900" data-testid="extra-qty">{qty}</span>
                <button type="button" onClick={() => setQty(ex.id, qty + 1)} className="p-0.5 text-stone-600 hover:bg-stone-100" aria-label={`More ${ex.name}`}>
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Extract wholesale MOQ: strictly per item by default unless category MOQ is explicitly stated
function getProductWholesaleMOQ(product: Product, category?: Category | null): number {
  // 2. A whole-category rule is authoritative over item-level values
  if (getProductMOQScope(product, category) === 'category' && Number(category?.wholesale_moq) > 0) {
    return Number(category?.wholesale_moq);
  }

  // 3. If product specifies its own wholesale MOQ, that takes priority for item scope
  if (product.wholesale_moq !== undefined && product.wholesale_moq !== null && Number(product.wholesale_moq) > 0) {
    return Number(product.wholesale_moq);
  }
  if (product.min_order_qty !== undefined && product.min_order_qty !== null && Number(product.min_order_qty) > 0) {
    return Number(product.min_order_qty);
  }

  // 4. Read embedded metadata tag from description (survives any DB schema gaps)
  if (product.description) {
    const match = product.description.match(/<!--dainty_moq:(\d+)-->/);
    if (match && Number(match[1]) > 0) {
      return Number(match[1]);
    }
  }

  // 5. Per-item default: 1 piece
  return 1;
}

// Extract wholesale MOQ scope: strictly per-item by default unless category MOQ is explicitly chosen
function getProductMOQScope(product: Product, category?: Category | null): 'category' | 'item' {
  // 1. If product explicitly specifies its own scope
  if (product.moq_scope === 'item') return 'item';
  if (product.moq_scope === 'category') return 'category';

  // 2. Read embedded metadata tag from description
  if (product.description) {
    const match = product.description.match(/<!--dainty_moq_scope:(category|item)-->/);
    if (match) {
      return match[1] as 'category' | 'item';
    }
  }

  // 3. If category is explicitly set to whole category scope
  if (category?.moq_scope === 'category') {
    return 'category';
  }

  // 4. Default is strictly per-item
  return 'item';
}

// All price levels for a product, each with its minimum order. Prices switch automatically by quantity.
function PriceLadder({
  product,
  category,
  size,
  activeTier,
  compact = false,
}: {
  product: Product;
  category?: Category | null;
  size?: string | null;
  activeTier?: PriceTier | null;
  compact?: boolean;
}) {
  const bulkOnly = isBulkOnly(product);
  const moq = getProductWholesaleMOQ(product, category);
  const scope = getProductMOQScope(product, category);
  const carton = getCartonPricing(product);
  // Sizes with their own prices each need their own MOQ
  const perSize = hasPerSizeMoq(product);
  const rows: { tier: PriceTier; price: number; note: string }[] = [];
  if (!bulkOnly) rows.push({ tier: 'retail', price: getUnitPrice(product, 'retail', size), note: '1 pc+' });
  if (hasWholesaleTier(product, moq)) {
    rows.push({
      tier: 'wholesale',
      price: getUnitPrice(product, 'wholesale', size),
      note: scope === 'category'
        ? `MOQ ${moq} pcs (mix${category?.name ? ` in ${category.name}` : ''})`
        : `MOQ ${moq} pcs${perSize ? ' per size' : ''}`,
    });
  }
  if (carton) rows.push({ tier: 'carton', price: getUnitPrice(product, 'carton', size), note: `MOQ ${carton.moq} pcs${perSize ? ' per size' : ''}` });
  if (rows.length < 2 && !bulkOnly) return null;

  return (
    <div className={`rounded-lg border border-stone-200 bg-white ${compact ? 'px-1.5 py-1' : 'px-2 py-1.5'} space-y-0.5`}>
      {rows.map((r) => {
        const active = activeTier === r.tier;
        return (
          <div key={r.tier} className={`rounded px-1 ${active ? 'bg-amber-50' : ''}`}>
            <div className={`flex items-baseline justify-between gap-1.5 ${compact ? 'text-[10px]' : 'text-[10px] sm:text-[11px]'}`}>
              <span className={`font-bold ${r.tier === 'retail' ? 'text-stone-700' : 'text-[#b86200]'}`}>{TIER_LABEL[r.tier]}</span>
              {!compact && <span className="flex-1 truncate text-right text-stone-500">{r.note}</span>}
              <span className="shrink-0 font-extrabold text-stone-900">₦{r.price.toLocaleString()}</span>
            </div>
            {compact && <div className="text-[9px] leading-tight text-stone-500">{r.note}</div>}
          </div>
        );
      })}
    </div>
  );
}

// Price level for one cart line, from the quantities of every line in the same cart
function tierForCartLine(item: CartItem, items: CartItem[], categoryMap: Map<string, Category>): PriceTier {
  const cat = item.product.category_id ? categoryMap.get(item.product.category_id) : null;
  const moq = getProductWholesaleMOQ(item.product, cat);
  const scope = getProductMOQScope(item.product, cat);
  const catId = item.product.category_id || 'uncategorized';
  const perSize = hasPerSizeMoq(item.product);
  const lineSize = sizeKey(item.selectedSize);
  let itemQty = 0;
  let catQty = 0;
  for (const it of items) {
    if (it.product.id === item.product.id && (!perSize || sizeKey(it.selectedSize) === lineSize)) itemQty += it.quantity;
    if ((it.product.category_id || 'uncategorized') === catId) catQty += it.quantity;
  }
  return resolvePriceTier(item.product, { itemQty, wholesaleQty: scope === 'category' ? catQty : itemQty, wholesaleMoq: moq });
}

// Wholesale Specification Matrix Modal
function MatrixOrderModal({
  product,
  category,
  categoryQtyInCart = 0,
  productQtyInCart = 0,
  sizeQtyInCart = {},
  onClose,
  onAddBatchToCart,
  onAddExtras,
  onZoomImage,
}: {
  product: Product;
  category?: Category | null;
  categoryQtyInCart?: number;
  productQtyInCart?: number;
  /** Pieces of this product already in the cart, per size (normalised size key) */
  sizeQtyInCart?: Record<string, number>;
  onClose: () => void;
  onAddBatchToCart: (
    items: { color: string | null; size: string | null; quantity: number }[]
  ) => void;
  onAddExtras?: (product: Product, picks: ExtraPicks) => void;
  onZoomImage: (url: string) => void;
}) {
  const productCode = product.name || product.title || 'Product';
  // Customer-facing name (if the admin entered one) replaces a product code like "PC 0000 1"
  const productTitle = getDisplayName(product) || productCode;
  const extras = useMemo(() => getProductExtras(product), [product]);
  const [extraPicks, setExtraPicks] = useState<ExtraPicks>({});
  const moq = getProductWholesaleMOQ(product, category);
  const moqScope = getProductMOQScope(product, category);
  const bulkOnly = isBulkOnly(product);

  // Extract all sizes and colors
  const sizes = useMemo(() => {
    const list: string[] = [];
    const addSize = (val: unknown) => {
      if (!val) return;
      const str = String(val).trim();
      if (!str) return;
      const parts = str.split(/[,/|;\n]+/);
      for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed && !list.includes(trimmed)) {
          list.push(trimmed);
        }
      }
    };

    if (Array.isArray(product.sizes)) {
      for (const s of product.sizes) addSize(s);
    }
    if (product.size_options) {
      addSize(product.size_options);
    }
    if (product.size) {
      addSize(product.size);
    }
    if (Array.isArray(product.variants)) {
      for (const v of product.variants) {
        if (v?.size) addSize(v.size);
      }
    }
    if (list.length === 0) {
      for (const size of getDescriptionList(product.description, 'sizes')) addSize(size);
    }
    return list;
  }, [product]);

  const colors = useMemo(() => {
    const list: string[] = [];
    const addColor = (val: unknown) => {
      if (!val) return;
      const str = String(val).trim();
      if (!str) return;
      const parts = str.split(/[,/|;\n]+/);
      for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed && !list.includes(trimmed)) {
          list.push(trimmed);
        }
      }
    };

    if (Array.isArray(product.colors)) {
      for (const c of product.colors) addColor(c);
    }
    if (product.color_options) {
      addColor(product.color_options);
    }
    if (Array.isArray(product.variants)) {
      for (const v of product.variants) {
        if (v?.color) addColor(v.color);
      }
    }
    if (list.length === 0) {
      for (const color of getDescriptionList(product.description, 'colors')) addColor(color);
    }
    return list;
  }, [product]);

  // Active filter tab if multiple colors exist
  const [activeColorTab, setActiveColorTab] = useState<string>(colors[0] || 'All');

  // Matrix quantities state: key is `color:::size`
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  function getKey(color: string | null, size: string | null) {
    return `${color || ''}:::${size || ''}`;
  }

  function getQty(color: string | null, size: string | null) {
    return quantities[getKey(color, size)] || 0;
  }

  function setQty(color: string | null, size: string | null, qty: number) {
    const key = getKey(color, size);
    setQuantities((prev) => ({
      ...prev,
      [key]: Math.max(0, qty),
    }));
  }

  function adjustQty(color: string | null, size: string | null, delta: number) {
    const current = getQty(color, size);
    setQty(color, size, current + delta);
  }

  // Quick fill buttons
  function quickFillActive(delta: number) {
    setQuantities((prev) => {
      const next = { ...prev };
      const targetColors = colors.length > 0 ? (activeColorTab === 'All' ? colors : [activeColorTab]) : [null];
      const targetSizes = sizes.length > 0 ? sizes : [null];

      for (const c of targetColors) {
        for (const s of targetSizes) {
          const k = getKey(c, s);
          next[k] = Math.max(0, (next[k] || 0) + delta);
        }
      }
      return next;
    });
  }

  const totalSelected = useMemo(() => {
    return Object.values(quantities).reduce((sum, q) => sum + (q || 0), 0);
  }, [quantities]);

  const totalTowardsCategory = categoryQtyInCart + totalSelected;
  const itemTotalWithCart = productQtyInCart + totalSelected;
  const wholesaleQty = moqScope === 'category' ? totalTowardsCategory : itemTotalWithCart;
  const carton = getCartonPricing(product);
  const wholesaleAvailable = hasWholesaleTier(product, moq);
  // Price level these pieces get, counting what is already in the cart
  const tier = resolvePriceTier(product, { itemQty: itemTotalWithCart, wholesaleQty, wholesaleMoq: moq });

  // Sizes with their own prices reach their Wholesale / Carton MOQ on their own (pieces of that size only)
  const perSize = hasPerSizeMoq(product);
  const sizeTotalWithCart = useCallback(
    (size: string | null): number => {
      const k = sizeKey(size);
      let sum = sizeQtyInCart[k] || 0;
      for (const [key, qty] of Object.entries(quantities)) {
        if (qty && sizeKey(key.split(':::')[1] || null) === k) sum += qty;
      }
      return sum;
    },
    [quantities, sizeQtyInCart]
  );
  const tierForSize = useCallback(
    (size: string | null): PriceTier => {
      if (!perSize) return tier;
      const sizeQty = sizeTotalWithCart(size);
      return resolvePriceTier(product, {
        itemQty: sizeQty,
        wholesaleQty: moqScope === 'category' ? totalTowardsCategory : sizeQty,
        wholesaleMoq: moq,
      });
    },
    [perSize, tier, sizeTotalWithCart, product, moqScope, totalTowardsCategory, moq]
  );

  // Subtotal respects optional per-size prices
  const selectedSubtotal = useMemo(() => {
    let sum = 0;
    for (const [key, qty] of Object.entries(quantities)) {
      if (!qty) continue;
      const s = key.split(':::')[1] || null;
      sum += qty * getUnitPrice(product, tierForSize(s), s);
    }
    return sum;
  }, [quantities, product, tierForSize]);
  const priceRange = getPriceRange(product, tier, sizes);

  // Progress toward the next price level (or the bulk-only minimum)
  let goal: { label: string; target: number; current: number } | null = null;
  if (perSize && moqScope === 'item') goal = null; // each size shows its own progress in its row
  else if (tier === 'retail' && wholesaleAvailable) goal = { label: 'Wholesale price', target: moq, current: wholesaleQty };
  else if (bulkOnly && wholesaleQty < moq) goal = { label: 'minimum order', target: moq, current: wholesaleQty };
  else if (carton && tier !== 'carton') goal = { label: 'Carton/Bulk price', target: carton.moq, current: itemTotalWithCart };
  const progressPercent = goal ? Math.min(100, Math.round((goal.current / Math.max(1, goal.target)) * 100)) : 100;

  function handleConfirm() {
    if (totalSelected === 0) return;
    const items: { color: string | null; size: string | null; quantity: number }[] = [];
    for (const [key, qty] of Object.entries(quantities)) {
      if (qty > 0) {
        const [c, s] = key.split(':::');
        items.push({
          color: c || null,
          size: s || null,
          quantity: qty,
        });
      }
    }
    onAddBatchToCart(items);
    if (onAddExtras && Object.values(extraPicks).some((q) => q > 0)) onAddExtras(product, extraPicks);
    onClose();
  }

  // Determine list of displayed variants
  const displayedColors = colors.length > 0 ? (activeColorTab === 'All' ? colors : [activeColorTab]) : [null];
  const displayedSizes = sizes.length > 0 ? sizes : [null];
  const shipRange = getShippingFeeRange(product, displayedSizes);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-5 backdrop-blur-xs">
      <div
        className="relative flex flex-col max-h-[92vh] w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            {product.image_url ? (
              <img
                {...shopThumbProps(product.image_url)}
                alt={productTitle}
                onClick={() => onZoomImage(product.image_url!)}
                className="h-11 w-11 shrink-0 rounded-lg border border-stone-200 bg-white object-contain cursor-pointer"
              />
            ) : null}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-[#fa9d26] px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                  {bulkOnly ? 'Wholesale · Bulk Order Sheet' : 'Batch Order Sheet'}
                </span>
                <span className="text-xs text-stone-500 font-medium">
                  {priceRange.min !== priceRange.max
                    ? `₦${priceRange.min.toLocaleString()} – ₦${priceRange.max.toLocaleString()} / pc`
                    : `₦${priceRange.min.toLocaleString()} / pc`}
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-bold text-stone-900 truncate mt-0.5">
                {productTitle}
              </h2>
              <div className="text-[11px] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                {shipRange.air[0] > 0 ? (
                  <span className="text-stone-600">Air: {feeRangeText(shipRange.air)}</span>
                ) : (
                  <span className="text-red-600 font-medium">Can&apos;t be shipped by air</span>
                )}
                <span className="text-stone-300">•</span>
                {shipRange.sea[0] > 0 ? (
                  <span className="text-stone-600">Sea: {feeRangeText(shipRange.sea)}</span>
                ) : (
                  <span className="text-red-600 font-medium">Can&apos;t be shipped by sea</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <WishlistHeart productId={product.id} size="sm" />
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700 transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* All price levels with their minimum orders */}
        <div className="border-b border-amber-200/80 bg-amber-50/70 px-4 py-2 text-xs text-amber-900 space-y-1.5">
          <div className="flex items-start gap-1.5">
            {moqScope === 'category' ? <Sparkles className="h-4 w-4 text-[#fa9d26] shrink-0 mt-0.5" /> : <Box className="h-4 w-4 text-[#fa9d26] shrink-0 mt-0.5" />}
            <div>
              {bulkOnly ? (
                <><strong>Wholesale · Bulk Purchase:</strong> Sold in bulk only. Minimum order is <strong>{moq} pieces</strong>{moqScope === 'category' ? ' across this category' : ''}.</>
              ) : (
                <><strong>Prices update automatically</strong> as your quantity reaches each minimum order.</>
              )}
            </div>
          </div>
          <PriceLadder product={product} category={category} activeTier={tier} />
          <SizeChartButton product={product} productName={productTitle} />
          {getMaterial(product) && (
            <p className="text-[11px] text-stone-700"><span className="text-stone-500">Material:</span> <strong className="font-semibold text-stone-900">{getMaterial(product)}</strong></p>
          )}
        </div>

        {/* Color Tabs if colors exist */}
        {colors.length > 1 && (
          <div className="flex items-center gap-2 border-b border-stone-200 bg-stone-100/60 px-4 py-2 overflow-x-auto">
            <span className="text-[11px] font-semibold text-stone-500 shrink-0">Filter Color:</span>
            <button
              type="button"
              onClick={() => setActiveColorTab('All')}
              className={`rounded-full px-3 py-1 text-xs font-medium transition shrink-0 ${
                activeColorTab === 'All'
                  ? 'bg-stone-900 text-white font-bold shadow-2xs'
                  : 'bg-white text-stone-700 border border-stone-200 hover:bg-stone-50'
              }`}
            >
              All Colors ({colors.length})
            </button>
            {colors.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setActiveColorTab(col)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition shrink-0 ${
                  activeColorTab === col
                    ? 'bg-[#fa9d26] text-white font-bold shadow-2xs'
                    : 'bg-white text-stone-700 border border-stone-200 hover:bg-stone-50'
                }`}
              >
                {col}
              </button>
            ))}
          </div>
        )}

        {/* Quick Batch Buttons Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-4 py-2 text-xs">
          <span className="text-stone-600 text-[11px] font-medium">
            Quick fill ({displayedColors.length * displayedSizes.length} variant{displayedColors.length * displayedSizes.length > 1 ? 's' : ''}):
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => quickFillActive(1)}
              className="rounded-md bg-white border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 shadow-2xs active:bg-stone-200 transition"
            >
              +1 each
            </button>
            <button
              type="button"
              onClick={() => quickFillActive(5)}
              className="rounded-md bg-white border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 shadow-2xs active:bg-stone-200 transition"
            >
              +5 each
            </button>
            <button
              type="button"
              onClick={() => quickFillActive(10)}
              className="rounded-md bg-white border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 shadow-2xs active:bg-stone-200 transition"
            >
              +10 each
            </button>
            {totalSelected > 0 && (
              <button
                type="button"
                onClick={() => setQuantities({})}
                className="text-[11px] font-semibold text-red-600 hover:underline ml-1"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Variant Quantity Selection Table */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2.5 sm:space-y-3">
          <div className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white overflow-hidden shadow-2xs">
            {displayedColors.map((color) => {
              return displayedSizes.map((size) => {
                const qty = getQty(color, size);
                const rowTier = tierForSize(size);
                const unitPrice = getUnitPrice(product, rowTier, size);
                const rowTotal = qty * unitPrice;
                // Per-size MOQ: how many more of this size for the next price
                let rowHint: string | null = null;
                if (perSize && size) {
                  const have = sizeTotalWithCart(size);
                  if (rowTier === 'retail' && wholesaleAvailable && moqScope === 'item' && have < moq) {
                    rowHint = `${moq - have} more of this size for Wholesale ₦${getUnitPrice(product, 'wholesale', size).toLocaleString()}`;
                  } else if (bulkOnly && moqScope === 'item' && have < moq) {
                    rowHint = `Minimum ${moq} pcs of this size`;
                  } else if (carton && rowTier !== 'carton' && have < carton.moq) {
                    rowHint = `${carton.moq - have} more of this size for Carton/Bulk ₦${getUnitPrice(product, 'carton', size).toLocaleString()}`;
                  }
                }

                return (
                  <div
                    key={getKey(color, size)}
                    className={`p-3 sm:p-3.5 transition ${
                      qty > 0 ? 'bg-amber-50/60' : 'hover:bg-stone-50/60'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4">
                      {/* Left: Size & Color Info - clearly visible and wrapping without truncation */}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          {/* Prominent Size Tag */}
                          {size ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-2.5 py-1 text-xs font-bold text-white shadow-2xs">
                              <span className="text-stone-300 font-normal text-[11px]">Size:</span>
                              <span className="break-words">{size}</span>
                            </span>
                          ) : (
                            !color && (
                              <span className="inline-flex items-center rounded-md bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 border border-stone-200">
                                Standard Spec
                              </span>
                            )
                          )}

                          {/* Color Badge if present */}
                          {color && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-800 border border-stone-200">
                              <span className="text-stone-500 font-normal text-[11px]">Color:</span>
                              <span>{color}</span>
                            </span>
                          )}

                          {/* Price Tag */}
                          <span className="text-xs text-stone-500 font-medium">
                            ₦{unitPrice.toLocaleString()}/pc
                            {perSize && rowTier !== 'retail' && (
                              <span className="ml-1 font-bold text-[#b86200]">{TIER_LABEL[rowTier]}</span>
                            )}
                          </span>
                        </div>
                        {rowHint && <p className="mt-1 text-[10px] font-medium text-amber-700">{rowHint}</p>}
                      </div>

                      {/* Right: Quantity Stepper & Total */}
                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-1.5 sm:pt-0 border-t border-stone-100 sm:border-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-medium text-stone-500 sm:hidden">
                            Quantity:
                          </span>
                          <div className="flex items-center rounded-lg border border-stone-300 bg-white shadow-2xs">
                            <button
                              type="button"
                              onClick={() => adjustQty(color, size, -1)}
                              disabled={qty <= 0}
                              className="h-8 w-8 sm:h-7 sm:w-7 flex items-center justify-center rounded-l text-stone-600 hover:bg-stone-100 active:bg-stone-200 disabled:opacity-30 transition"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                            </button>
                            <input
                              type="number"
                              min="0"
                              value={qty === 0 ? '' : qty}
                              placeholder="0"
                              onChange={(e) => setQty(color, size, parseInt(e.target.value, 10) || 0)}
                              className="h-8 w-14 sm:h-7 sm:w-12 text-center text-xs font-bold text-stone-900 border-x border-stone-200 focus:outline-hidden"
                            />
                            <button
                              type="button"
                              onClick={() => adjustQty(color, size, 1)}
                              className="h-8 w-8 sm:h-7 sm:w-7 flex items-center justify-center rounded-r text-stone-600 hover:bg-stone-100 active:bg-stone-200 transition"
                              aria-label="Increase quantity"
                            >
                              <Plus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                            </button>
                          </div>
                        </div>

                        {/* Row Total */}
                        <div className="min-w-[70px] sm:w-20 text-right text-xs font-bold text-stone-900">
                          {qty > 0 ? (
                            <span className="text-[#fa9d26]">₦{rowTotal.toLocaleString()}</span>
                          ) : (
                            <span className="text-stone-300 font-normal">₦0</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              });
            })}
          </div>
        </div>

        {/* Sticky Footer with Progress & Add Button */}
        <div className="border-t border-stone-200 bg-stone-50 p-4 space-y-3">
          {extras.length > 0 && <ExtrasPicker extras={extras} picks={extraPicks} onChange={setExtraPicks} large />}
          {/* Progress bar towards MOQ */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-semibold text-stone-700">
                Selected for this design: <strong className="text-stone-900">{totalSelected}</strong> pcs
              </span>
              <span className={`text-[11px] font-bold ${goal ? 'text-[#d97706]' : 'text-emerald-700'}`}>
                {goal
                  ? `Need ${Math.max(0, goal.target - goal.current)} more pcs for ${goal.label} (${goal.target} pcs${moqScope === 'category' && goal.label !== 'Carton/Bulk price' ? ' in category' : ''})`
                  : perSize && moqScope === 'item'
                    ? `Wholesale MOQ ${moq} pcs per size`
                    : `${TIER_LABEL[tier]} price applied`}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200">
              <div
                className={`h-full transition-all duration-300 ${
                  progressPercent >= 100 ? 'bg-emerald-600' : 'bg-[#fa9d26]'
                }`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center justify-between sm:block">
              <div className="text-[11px] text-stone-500">Subtotal for Selected:</div>
              <div className="text-base sm:text-lg font-extrabold text-stone-900">
                ₦{selectedSubtotal.toLocaleString()}
              </div>
            </div>

            <button
              type="button"
              disabled={totalSelected === 0}
              onClick={handleConfirm}
              className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-[#fa9d26] px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-[#e68c1d] disabled:opacity-40 active:scale-98"
            >
              <Check className="h-4 w-4" />
              Add {totalSelected} Pieces to Preorder Cart
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


// Estimated air/sea shipping per piece, using the selected size's own fee when it has one.
function getProductShippingFees(product: Product, size?: string | null): { air: number; sea: number } {
  return applySizeShipping(product, getBaseShippingFees(product), size);
}

// Lowest and highest fee across sizes, for places where no size is picked yet.
function getShippingFeeRange(product: Product, sizes: (string | null)[]): { air: [number, number]; sea: [number, number] } {
  const list = (sizes.length > 0 ? sizes : [null]).map((sz) => getProductShippingFees(product, sz));
  const range = (k: 'air' | 'sea'): [number, number] => [Math.min(...list.map((f) => f[k])), Math.max(...list.map((f) => f[k]))];
  return { air: range('air'), sea: range('sea') };
}

function feeRangeText([min, max]: [number, number]): string {
  return min === max ? `₦${min.toLocaleString()}` : `₦${min.toLocaleString()} – ₦${max.toLocaleString()}`;
}

// Resolve each shipping method independently; blank or zero never falls back to the other method.
function getBaseShippingFees(product: Product): { air: number; sea: number } {
  if (product.description) {
    const airMatch = product.description.match(/<!--dainty_ship_air:([0-9]+(?:\.[0-9]+)?)-->/);
    const seaMatch = product.description.match(/<!--dainty_ship_sea:([0-9]+(?:\.[0-9]+)?)-->/);
    if (airMatch !== null || seaMatch !== null) {
      return {
        air: airMatch ? Number(airMatch[1]) : 0,
        sea: seaMatch ? Number(seaMatch[1]) : 0,
      };
    }
  }

  const hasAir = product.est_shipping_fee_air !== undefined && product.est_shipping_fee_air !== null;
  const hasSea = product.est_shipping_fee_sea !== undefined && product.est_shipping_fee_sea !== null;
  if (hasAir || hasSea) {
    return {
      air: hasAir && Number(product.est_shipping_fee_air) > 0 ? Number(product.est_shipping_fee_air) : 0,
      sea: hasSea && Number(product.est_shipping_fee_sea) > 0 ? Number(product.est_shipping_fee_sea) : 0,
    };
  }

  // A legacy generic fee does not identify Air vs Sea, so fail safe and show neither as available.
  return { air: 0, sea: 0 };
}

function cleanProductDescription(description?: string | null): string {
  return (description || '')
    .replace(/<!--dainty_[\s\S]*?-->/g, '')
    .replace(/(?:^|\s*[•|]\s*)(?:sizes?|models?):\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)colors?:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)shipping:\s*(?:sea|air)\s+cargo\s+only/gi, '')
    .replace(/(?:^|\s*[•|]\s*)(?:wholesale\s+)?moq:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)(?:moq\s+)?scope:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)minimum\s+order(?:\s+quantity)?:\s*[^•\n]*/gi, '')
    .replace(/(?:^|\s*[•|]\s*)category\s+moq:\s*[^•\n]*/gi, '')
    .replace(/(?:\s*•\s*){2,}/g, ' • ')
    .replace(/^\s*•\s*|\s*•\s*$/g, '')
    .trim();
}

function getDescriptionList(description: string | null | undefined, field: 'sizes' | 'colors'): string[] {
  if (!description) return [];
  const match = description.match(new RegExp(`<!--dainty_${field}:(.*?)-->`));
  if (match) {
    try {
      const parsed = JSON.parse(match[1]);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
    } catch {
      // Continue to the human-readable legacy description fallback below.
    }
  }
  const label = field === 'sizes' ? '(?:sizes?|models?)' : 'colors?';
  const legacy = description.match(new RegExp(`${label}:\\s*([^•\\n]+)`, 'i'));
  return legacy?.[1]
    ? legacy[1].split(/[,/|;]+/).map((item) => item.trim()).filter(Boolean)
    : [];
}

function getProductAllImages(product: Product | null | undefined): string[] {
  if (!product) return [];
  const list: string[] = [];

  const add = (url: unknown) => {
    if (typeof url === 'string') {
      const clean = url.trim();
      if (clean && !list.includes(clean)) list.push(clean);
    }
  };

  add(product.image_url);

  // Check product.images array or string
  if (Array.isArray(product.images)) {
    for (const img of product.images) add(img);
  } else if (typeof product.images === 'string') {
    try {
      const parsed = JSON.parse(product.images);
      if (Array.isArray(parsed)) {
        for (const img of parsed) add(img);
      } else {
        add(product.images);
      }
    } catch {
      for (const part of (product.images as string).split(',')) {
        add(part);
      }
    }
  }

  // Check embedded fallback in description
  if (product.description && product.description.includes('<!--dainty_images:')) {
    try {
      const match = product.description.match(/<!--dainty_images:(.*?)-->/);
      if (match && match[1]) {
        const parsed = JSON.parse(match[1]);
        if (Array.isArray(parsed)) {
          for (const img of parsed) add(img);
        }
      }
    } catch {}
  }

  // Check variants
  if (Array.isArray(product.variants)) {
    for (const v of product.variants) {
      if (v?.image_url) add(v.image_url);
    }
  }

  return list;
}


function formatCategoryPhrase(count: number, rawName: string): string {
  const name = (rawName || 'Product').trim();
  const clean = name.replace(/[’`]/g, "'");
  const lower = clean.toLowerCase();

  // Special handling for Men / Men's category
  if (
    lower === 'men' ||
    lower === "men's" ||
    lower === 'mens' ||
    lower.includes("men's") ||
    lower.startsWith('men ') ||
    lower === 'men category'
  ) {
    const itemWord = count === 1 ? 'men item' : 'men items';
    return `${count} different ${itemWord}`;
  }

  // Special handling for Women / Women's category
  if (
    lower === 'women' ||
    lower === "women's" ||
    lower === 'womens' ||
    lower.includes("women's") ||
    lower.startsWith('women ') ||
    lower === 'women category'
  ) {
    const itemWord = count === 1 ? 'women item' : 'women items';
    return `${count} different ${itemWord}`;
  }

  // Special handling for Kids / Children
  if (['kids', "kid's", 'children', "children's", 'babies', 'baby'].some((k) => lower.includes(k))) {
    const itemWord = count === 1 ? 'kid item' : 'kids items';
    return `${count} different ${itemWord}`;
  }

  // iPhone Cases / Phone cases
  if (lower.includes('case') || lower.includes('iphone')) {
    const base = lower.includes('iphone') ? 'iPhone case' : 'case';
    const itemWord = count === 1 ? base : `${base}s`;
    return `${count} different ${itemWord}`;
  }

  // Bags / Handbags / Backpacks
  if (lower.includes('bag')) {
    let itemWord = 'bags';
    if (lower.endsWith('bags')) {
      itemWord = count === 1 ? lower.slice(0, -1) : lower;
    } else if (lower.endsWith('bag')) {
      itemWord = count === 1 ? lower : `${lower}s`;
    } else {
      itemWord = count === 1 ? 'bag' : 'bags';
    }
    return `${count} different ${itemWord}`;
  }

  // Shoes / Footwear / Sneakers
  if (lower.includes('shoe') || lower.includes('sneaker') || lower.includes('heel')) {
    const itemWord = lower.endsWith('s')
      ? count === 1
        ? lower.slice(0, -1)
        : lower
      : count === 1
      ? lower
      : `${lower}s`;
    return `${count} different ${itemWord}`;
  }

  // Watches
  if (lower.includes('watch')) {
    const itemWord = count === 1 ? 'watch' : 'watches';
    return `${count} different ${itemWord}`;
  }

  // Dresses
  if (lower.includes('dress')) {
    const itemWord = count === 1 ? 'dress' : 'dresses';
    return `${count} different ${itemWord}`;
  }

  // Clothing / Apparel
  if (['clothes', 'clothing', 'apparel', 'wear'].includes(lower)) {
    const itemWord = count === 1 ? 'clothing item' : 'clothing items';
    return `${count} different ${itemWord}`;
  }

  // Jewelry
  if (lower.includes('jewel')) {
    const itemWord = count === 1 ? 'jewelry item' : 'jewelry items';
    return `${count} different ${itemWord}`;
  }

  // Accessories
  if (lower.includes('accessor')) {
    const itemWord = count === 1 ? 'accessory' : 'accessories';
    return `${count} different ${itemWord}`;
  }

  // Departments or collective nouns (Kitchen, Home, Electronics, Gadgets, Beauty, Hair, Decor)
  if (['kitchen', 'home', 'electronic', 'beauty', 'hair', 'gadget', 'decor'].some((k) => lower.includes(k))) {
    let adj = clean;
    if (adj.endsWith('s') && count === 1) {
      adj = adj.slice(0, -1);
    }
    const itemWord = count === 1 ? `${adj.toLowerCase()} item` : `${adj.toLowerCase()} items`;
    return `${count} different ${itemWord}`;
  }

  // General standard plural / singular rule for any new category added in the future
  let singular = lower;
  let plural = lower;

  if (lower.endsWith('ies')) {
    singular = lower.slice(0, -3) + 'y';
    plural = lower;
  } else if (lower.endsWith('es') && ['ches', 'shes', 'xes', 'zes'].some((end) => lower.endsWith(end))) {
    singular = lower.slice(0, -2);
    plural = lower;
  } else if (lower.endsWith('s') && !lower.endsWith('ss')) {
    singular = lower.slice(0, -1);
    plural = lower;
  } else {
    singular = lower;
    if (lower.endsWith('y') && !/[aeiou]y$/.test(lower)) {
      plural = lower.slice(0, -1) + 'ies';
    } else if (['ch', 'sh', 'x', 'z', 's'].some((end) => lower.endsWith(end))) {
      plural = lower + 'es';
    } else {
      plural = lower + 's';
    }
  }

  const selectedWord = count === 1 ? singular : plural;
  return `${count} different ${selectedWord}`;
}

const ProductCard = React.memo(function ProductCard({
  product,
  categoryMap,
  onAddToCart,
  onAddExtras,
  onOpenMatrix,
  onZoomImage,
  onOpenProduct,
  variant = 'card',
}: {
  product: Product;
  categoryMap: Map<string, Category>;
  onAddToCart: (
    product: Product,
    selectedColor: string | null,
    selectedSize: string | null,
    selectedImage: string | null,
    quantity: number
  ) => void;
  onAddExtras?: (product: Product, picks: ExtraPicks) => void;
  onOpenMatrix: (product: Product) => void;
  onZoomImage: (url: string) => void;
  onOpenProduct?: (product: Product) => void;
  variant?: 'card' | 'page';
}) {
  const isPage = variant === 'page';
  const openProduct = !isPage && onOpenProduct ? () => onOpenProduct(product) : null;
  const extras = useMemo(() => getProductExtras(product), [product]);
  const [extraPicks, setExtraPicks] = useState<ExtraPicks>({});
  const extraCount = Object.values(extraPicks).reduce((sum, q) => sum + (q > 0 ? q : 0), 0);
  const productCode = product.name || product.title || 'Product';
  // Customer-facing name (if the admin entered one) replaces a product code like "PC 0000 1"
  const productTitle = getDisplayName(product) || productCode;
  const bulkOnly = isBulkOnly(product);
  const cat = product.category_id ? (categoryMap.get(String(product.category_id)) || categoryMap.get(product.category_id)) : null;
  const moq = getProductWholesaleMOQ(product, cat);
  const moqScope = getProductMOQScope(product, cat);
  // Retail, Wholesale and Carton/Bulk prices are all shown; the cart applies the right one by quantity
  const hasBulkTiers = bulkOnly || hasWholesaleTier(product, moq) || Boolean(getCartonPricing(product));

  // Gather all available images with deep array/fallback parsing
  const allImages = useMemo(() => getProductAllImages(product), [product]);

  const cleanDescription = useMemo(
    () => cleanProductDescription(product.description),
    [product.description]
  );

  // Gather all available color options (optional)
  const allColors = useMemo(() => {
    const list: string[] = [];
    const addColor = (val: unknown) => {
      if (!val) return;
      const str = String(val).trim();
      if (!str) return;
      const parts = str.split(/[,/|;\n]+/);
      for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed && !list.includes(trimmed)) list.push(trimmed);
      }
    };

    if (Array.isArray(product.colors)) {
      for (const c of product.colors) addColor(c);
    }
    if (product.color_options) {
      addColor(product.color_options);
    }
    if (Array.isArray(product.variants)) {
      for (const v of product.variants) {
        if (v?.color) addColor(v.color);
      }
    }
    if (list.length === 0) {
      for (const color of getDescriptionList(product.description, 'colors')) addColor(color);
    }
    return list;
  }, [product]);

  // Gather all available size/model options (optional)
  const allSizes = useMemo(() => {
    const list: string[] = [];
    const addSize = (val: unknown) => {
      if (!val) return;
      const str = String(val).trim();
      if (!str) return;
      const parts = str.split(/[,/|;\n]+/);
      for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed && !list.includes(trimmed)) list.push(trimmed);
      }
    };

    if (Array.isArray(product.sizes)) {
      for (const s of product.sizes) addSize(s);
    }
    if (product.size_options) {
      addSize(product.size_options);
    }
    if (product.size) {
      addSize(product.size);
    }
    if (Array.isArray(product.variants)) {
      for (const v of product.variants) {
        if (v?.size) addSize(v.size);
      }
    }
    if (list.length === 0) {
      for (const size of getDescriptionList(product.description, 'sizes')) addSize(size);
    }
    return list;
  }, [product]);

  const hasVariants = allSizes.length > 0 || allColors.length > 0;

  const [activeImage, setActiveImage] = useState<string>(allImages[0] || '');
  const [selectedColor, setSelectedColor] = useState<string | null>(allColors[0] || null);
  const [selectedSize, setSelectedSize] = useState<string | null>(allSizes[0] || product.size || null);
  const displayPrice = getUnitPrice(product, startingTier(product), selectedSize);

  // Bulk-only items with a per-item MOQ and no variants start at the MOQ; everything else starts at 1
  const defaultQty = bulkOnly && moqScope === 'item' && !hasVariants ? moq : 1;
  const [orderQty, setOrderQty] = useState<number>(defaultQty);

  // Active image falls back safely to first photo if current active is invalid
  const displayActiveImage = (activeImage && allImages.includes(activeImage)) ? activeImage : (allImages[0] || '');

  function handleSelectColor(colorName: string, index?: number) {
    setSelectedColor(colorName);
    if (typeof index === 'number' && allImages[index]) {
      setActiveImage(allImages[index]);
    }
  }

  const { air: airFee, sea: seaFee } = getProductShippingFees(product, selectedSize);
  const hasAir = airFee > 0;
  const hasSea = seaFee > 0;

  const mediaBlock = (
    <>
        {/* Crisp product image container with Temu style badges and Zoom */}
        <div className="relative aspect-square w-full overflow-hidden bg-stone-50 flex items-center justify-center p-2 sm:p-3 group/img">
          {activeImage ? (
            <img
              {...shopThumbProps(activeImage)}
              alt={productTitle}
              onClick={() => (openProduct ? openProduct() : onZoomImage(activeImage))}
              className="max-h-full max-w-full object-contain cursor-pointer transition-transform duration-300 group-hover:scale-105"
              loading="lazy"
decoding="async"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[11px] text-stone-400">
              No image
            </div>
          )}

          {/* Carousel Arrows and Indicator for multiple photos */}
          {allImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const curIdx = allImages.indexOf(activeImage);
                  const nextIdx = curIdx <= 0 ? allImages.length - 1 : curIdx - 1;
                  setActiveImage(allImages[nextIdx]);
                  if (allColors[nextIdx]) setSelectedColor(allColors[nextIdx]);
                }}
                className="absolute left-1.5 top-1/2 -translate-y-1/2 h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-white/95 text-stone-800 shadow-md flex items-center justify-center hover:bg-white hover:scale-110 transition z-10 opacity-90 sm:opacity-0 group-hover:opacity-100 cursor-pointer"
                aria-label="Previous photo"
              >
                <ChevronLeft className="h-4 w-4 sm:h-5 sm:w-5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const curIdx = allImages.indexOf(activeImage);
                  const nextIdx = curIdx >= allImages.length - 1 ? 0 : curIdx + 1;
                  setActiveImage(allImages[nextIdx]);
                  if (allColors[nextIdx]) setSelectedColor(allColors[nextIdx]);
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-white/95 text-stone-800 shadow-md flex items-center justify-center hover:bg-white hover:scale-110 transition z-10 opacity-90 sm:opacity-0 group-hover:opacity-100 cursor-pointer"
                aria-label="Next photo"
              >
                <ChevronRight className="h-4 w-4 sm:h-5 sm:w-5" />
              </button>

              <span className="absolute bottom-2 left-2 rounded-full bg-stone-900/80 px-2 py-0.5 text-[9px] sm:text-[10px] font-bold text-white shadow-xs backdrop-blur-xs z-10">
                {Math.max(1, allImages.indexOf(displayActiveImage) + 1)} / {allImages.length}
              </span>
            </>
          )}

          {activeImage && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onZoomImage(displayActiveImage);
              }}
              title="Click to view full photo clearly"
              className={`absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-stone-900/80 px-1.5 py-0.5 sm:px-2 sm:py-1 text-[10px] sm:text-[11px] font-medium text-white ${isPage ? 'opacity-100' : 'opacity-0'} backdrop-blur-xs transition group-hover:opacity-100 hover:bg-stone-900 z-10 cursor-pointer`}
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">Zoom</span>
            </button>
          )}

          <WishlistHeart productId={product.id} className="absolute top-2 right-2 z-20" />

          {/* Product Badges (Temu style tag) */}
          <div className="absolute top-2 left-2 flex flex-col gap-1 items-start z-10">
            {bulkOnly && (
              <span className="rounded-md bg-stone-900 px-1.5 sm:px-2 py-0.5 text-[9px] sm:text-[10px] font-extrabold text-white shadow-xs tracking-wide uppercase">
                Wholesale · Bulk
              </span>
            )}
            {bulkOnly && (
              <span className="rounded-md bg-[#fa9d26] px-1.5 sm:px-2 py-0.5 text-[9px] sm:text-[10px] font-extrabold text-white shadow-xs tracking-wide uppercase">
                {moqScope === 'category'
                  ? `Mix MOQ: ${moq}`
                  : `MOQ: ${moq} pcs`}
              </span>
            )}
            {!hasAir && (
              <span className="rounded-md bg-red-600/90 px-1.5 py-0.5 text-[9px] sm:text-[10px] font-medium text-white shadow-xs">
                No Air
              </span>
            )}
            {!hasSea && (
              <span className="rounded-md bg-red-600/90 px-1.5 py-0.5 text-[9px] sm:text-[10px] font-medium text-white shadow-xs">
                No Sea
              </span>
            )}
          </div>
        </div>

        {/* Thumbnail switcher if multiple images exist */}
        {allImages.length > 1 && (
          <div className="flex items-center gap-1 overflow-x-auto border-t border-stone-100 bg-stone-50/60 p-1.5 sm:p-2">
            {allImages.map((img, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setActiveImage(img);
                  if (allColors[idx]) setSelectedColor(allColors[idx]);
                }}
                className={`relative ${isPage ? 'h-14 w-14 sm:h-16 sm:w-16' : 'h-8 w-8 sm:h-10 sm:w-10'} shrink-0 overflow-hidden rounded-md border bg-white p-0.5 transition ${
                  activeImage === img ? 'border-[#fa9d26] ring-2 ring-[#fa9d26]/20' : 'border-stone-200 opacity-70 hover:opacity-100'
                }`}
              >
                <img {...shopThumbProps(img)} alt={`Angle ${idx + 1}`} loading="lazy" decoding="async" className="h-full w-full object-contain" />
              </button>
            ))}
          </div>
        )}
    </>
  );

  const detailsBlock = (
    <>
        {/* Product Details (Temu High-Density Typography) */}
        <div className="p-2.5 sm:p-4">
          {cat && (
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-[#b86200] block">
              {cat.name}
            </span>
          )}
          {isPage ? (
            <>
            <h1 className="mt-1 text-lg sm:text-2xl font-bold text-stone-900 leading-snug">{productTitle}</h1>
            {productTitle !== productCode && (
              <p className="mt-0.5 text-[11px] font-medium text-stone-500">Code: {productCode}</p>
            )}
            </>
          ) : (
          <h2
              onClick={openProduct || undefined}
              className="cursor-pointer mt-0.5 text-xs sm:text-sm font-semibold text-stone-900 line-clamp-2 leading-snug group-hover:text-[#fa9d26] transition-colors min-h-[2rem] sm:min-h-[2.5rem]">
              {productTitle}
            </h2>
          )}

          {/* Temu Style Price Highlight */}
          <div className="mt-1.5">
            <div className="flex items-baseline gap-1 flex-wrap">
              <span className={`${isPage ? 'text-2xl sm:text-3xl' : 'text-sm sm:text-lg'} font-black text-[#fa9d26] tracking-tight`}>
                ₦{Number(displayPrice).toLocaleString()}
              </span>
              {bulkOnly ? (
                <span className="text-[10px] sm:text-xs font-semibold text-stone-500">/ piece (wholesale)</span>
              ) : (
                <span className="text-[10px] sm:text-xs font-medium text-stone-400">retail</span>
              )}
            </div>

            {/* Every price level with its minimum order */}
            {hasBulkTiers && (
              <div className="mt-1.5">
                <PriceLadder product={product} category={cat} size={selectedSize} compact />
              </div>
            )}

            {/* Compact Shipping Estimates */}
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] sm:text-[11px]">
              {hasAir ? (
                <span className="text-stone-600 font-medium">Air: ₦{airFee.toLocaleString()}</span>
              ) : (
                <span className="text-red-500 font-medium">No Air shipping</span>
              )}
              <span className="text-stone-300">•</span>
              {hasSea ? (
                <span className="text-stone-600 font-medium">Sea: ₦{seaFee.toLocaleString()}</span>
              ) : (
                <span className="text-red-500 font-medium">No Sea shipping</span>
              )}
            </div>
          </div>

          {/* Size / Model chips only if sizes exist */}
          {allSizes.length > 1 ? (
            <div className="mt-2.5">
              <span className="text-[10px] sm:text-[11px] font-medium text-stone-600 block mb-1">
                Size: <span className="font-bold text-stone-900">{selectedSize || 'Select'}</span>
              </span>
              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pr-0.5">
                {allSizes.map((sz, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedSize(sz)}
                    className={`rounded-md px-2 py-0.5 text-[10px] sm:text-xs font-medium transition ${
                      selectedSize === sz
                        ? 'bg-[#fa9d26] text-white shadow-xs font-semibold'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          ) : allSizes.length === 1 ? (
            <div className="mt-2 inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-[10px] sm:text-xs font-medium text-stone-800 border border-stone-200">
              <span className="text-stone-500">Size:</span>
              <span className="font-bold text-stone-900">{allSizes[0]}</span>
            </div>
          ) : product.size ? (
            <div className="mt-2 inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-[10px] sm:text-xs font-medium text-stone-800 border border-stone-200">
              <span className="text-stone-500">Size:</span>
              <span className="font-bold text-stone-900">{product.size}</span>
            </div>
          ) : null}

          {/* Optional size chart */}
          <div>
            <SizeChartButton product={product} productName={product.name || product.title || undefined} className="mt-1.5" />
          </div>

          {/* Optional material used */}
          {getMaterial(product) && (
            <div className="mt-2 inline-flex max-w-full items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-[10px] sm:text-xs font-medium text-stone-800 border border-stone-200">
              <span className="text-stone-500 shrink-0">Material:</span>
              <span className="font-bold text-stone-900 truncate">{getMaterial(product)}</span>
            </div>
          )}

          {/* Color chips only if colors exist */}
          {allColors.length > 0 && (
            <div className="mt-2">
              <span className="text-[10px] sm:text-[11px] font-medium text-stone-600 block mb-1">
                Color: <span className="font-bold text-stone-900">{selectedColor || 'Select'}</span>
              </span>
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto pr-0.5">
                {allColors.map((col, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectColor(col, idx)}
                    className={`rounded-md px-2 py-0.5 text-[10px] sm:text-xs font-medium transition ${
                      selectedColor === col
                        ? 'bg-stone-900 text-white shadow-xs font-semibold'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                    }`}
                  >
                    {col}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isPage && cleanDescription ? (
            <p className="mt-2 line-clamp-2 text-[10px] sm:text-xs text-stone-500">{cleanDescription}</p>
          ) : null}

          {!isPage && openProduct && (
            <button
              type="button"
              onClick={openProduct}
              className="mt-1.5 inline-flex items-center gap-0.5 text-[10px] sm:text-xs font-bold text-[#b86200] hover:text-[#fa9d26]"
            >
              View details <ChevronRight className="h-3 w-3" />
            </button>
          )}
        </div>
    </>
  );

  const actionsBlock = (
    <>
      {/* Pricing & Actions */}
      <div className="border-t border-stone-100 p-2 sm:p-3 bg-stone-50/70 space-y-2">
        {/* Quantity Stepper */}
        <div className="flex items-center justify-between">
          <span className="text-[10px] sm:text-xs font-bold text-stone-600">Qty</span>
          <div className="flex items-center rounded-lg border border-stone-200 bg-white p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => setOrderQty((q) => Math.max(1, q - 1))}
              className="h-5 w-5 sm:h-6 sm:w-6 flex items-center justify-center rounded text-stone-600 hover:bg-stone-100 active:scale-95"
              title="Decrease quantity"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="text-[11px] sm:text-xs font-bold text-stone-900 px-1.5 sm:px-2 min-w-[22px] sm:min-w-[28px] text-center">
              {orderQty}
            </span>
            <button
              type="button"
              onClick={() => setOrderQty((q) => q + 1)}
              className="h-5 w-5 sm:h-6 sm:w-6 flex items-center justify-center rounded text-stone-600 hover:bg-stone-100 active:scale-95"
              title="Increase quantity"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        </div>

        {extras.length > 0 && <ExtrasPicker extras={extras} picks={extraPicks} onChange={setExtraPicks} page={isPage} onZoomImage={onZoomImage} />}

        {/* Multi-Variant Batch Order button if item has variants in wholesale */}
        {bulkOnly && (
          <p className="text-[10px] sm:text-[11px] font-semibold text-[#b86200] leading-snug">
            Wholesale · Bulk purchase: minimum {moq} pcs{moqScope === 'category' && cat ? ` across ${cat.name}` : ''}
          </p>
        )}
        {hasBulkTiers && hasVariants && (
          <button
            type="button"
            onClick={() => onOpenMatrix(product)}
            className="w-full flex items-center justify-center gap-1 rounded-lg sm:rounded-xl bg-stone-900 hover:bg-stone-800 text-white py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold transition shadow-xs active:scale-98"
          >
            <Layers className="h-3 sm:h-3.5 w-3 sm:w-3.5 text-[#fa9d26]" />
            <span>Batch Order</span>
          </button>
        )}

        {/* Temu Style Orange Add to Preorder Cart Button */}
        <button
          type="button"
          onClick={() => {
            onAddToCart(product, selectedColor, selectedSize, displayActiveImage, orderQty);
            if (extraCount > 0 && onAddExtras) {
              onAddExtras(product, extraPicks);
              setExtraPicks({});
            }
          }}
          className="w-full flex items-center justify-center gap-1 rounded-lg sm:rounded-xl bg-[#fa9d26] hover:bg-[#e68a15] text-white py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold transition shadow-xs active:scale-98"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add {orderQty} to Cart{extraCount > 0 ? ` + ${extraCount} extra${extraCount === 1 ? '' : 's'}` : ''}</span>
        </button>
      </div>
    </>
  );

  if (isPage) {
    return (
      <div className="grid gap-4 md:grid-cols-2 md:gap-6 items-start">
        <div className="group overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs md:sticky md:top-24">
          {mediaBlock}
        </div>
        <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
          {detailsBlock}
          {actionsBlock}

      {isPage && (
        <div className="border-t border-stone-100 p-4 sm:p-5">
          <h2 className="text-sm font-bold text-stone-900">Product description</h2>
          {cleanDescription ? (
            <p className="mt-2 whitespace-pre-line text-xs sm:text-sm leading-relaxed text-stone-700">{cleanDescription}</p>
          ) : (
            <p className="mt-2 text-xs sm:text-sm text-stone-500">No extra description for this item yet. Message us on WhatsApp if you have any questions.</p>
          )}
          {getMaterial(product) && (
            <p className="mt-3 text-xs sm:text-sm text-stone-700"><span className="text-stone-500">Material:</span> <strong className="font-semibold text-stone-900">{getMaterial(product)}</strong></p>
          )}
        </div>
      )}
        </div>
      </div>
    );
  }

  return (
    <div className="group flex flex-col justify-between overflow-hidden rounded-xl sm:rounded-2xl border border-stone-200/90 bg-white shadow-2xs hover:shadow-md hover:border-[#fa9d26]/50 transition-all duration-200">
      <div>
        {mediaBlock}
        {detailsBlock}
      </div>
      {actionsBlock}
    </div>
  );
});


const CART_STORAGE_KEY = 'dainty_preorder_cart_v1';


function WhatsAppIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  );
}

function getCleanWhatsAppPhone(raw?: string | null): string {
  const digits = (raw || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    return '234' + digits.slice(1);
  }
  return digits;
}

export type StorefrontInitialData = {
  products: Product[];
  categories: Category[];
  settings: StoreSettings | null;
};

// initialData / initialProductId are given by the product pages (/product/<slug>) so the
// item is in the first HTML for search engines; the full live catalogue still loads as before.
export default function StorefrontPage({
  initialData,
  initialProductId,
}: { initialData?: StorefrontInitialData; initialProductId?: string } = {}) {
  const [settings, setSettings] = useState<StoreSettings | null>(initialData?.settings ?? null);
  const [categories, setCategories] = useState<Category[]>(initialData?.categories ?? []);
  const [products, setProducts] = useState<Product[]>(initialData?.products ?? []);
  const [loading, setLoading] = useState(!(initialData?.products?.length));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [shippingMethod, setShippingMethod] = useState<'air' | 'sea'>('air');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [focusProductId, setFocusProductId] = useState<string | null>(initialProductId ?? null);
  const [focusFromInstagram, setFocusFromInstagram] = useState(false);
  const [isCategoriesOnlyView, setIsCategoriesOnlyView] = useState<boolean>(false);

  const selectedCategoryName = useMemo(() => {
    if (selectedCategory === 'all') return 'All Products';
    const cat = categories.find((c) => c.id === selectedCategory);
    return cat?.name || 'Category';
  }, [selectedCategory, categories]);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [cart, setCart] = useState<CartItem[]>([]);
  const lastCartRef = useRef<CartItem[]>([]);
  useEffect(() => {
    if (cart.length > 0) lastCartRef.current = cart;
  }, [cart]);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const totalCartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
    const [matrixProduct, setMatrixProduct] = useState<Product | null>(null);
  const [loadedOrderNotice, setLoadedOrderNotice] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [activeOrderId, setActiveOrderId] = useState<string>('');
  // Custom item sourcing request modal state
  const [isRequestModalOpen, setIsRequestModalOpen] = useState(false);
  const [isHowItWorksOpen, setIsHowItWorksOpen] = useState(false);
  // The floating WhatsApp button steps aside while the shopper scrolls so it never sits on top of prices.
  const [isScrollingPage, setIsScrollingPage] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      setIsScrollingPage(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setIsScrollingPage(false), 700);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, []);
  const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(false);
  const [requestItemName, setRequestItemName] = useState('');
  const [requestOrderType, setRequestOrderType] = useState<'retail' | 'wholesale'>('wholesale');
  const [requestQuantity, setRequestQuantity] = useState('');
  const [requestShipping, setRequestShipping] = useState<'air' | 'sea' | 'either'>('air');
  const [requestNotes, setRequestNotes] = useState('');

  function buildDirectWhatsAppChatUrl(customText?: string) {
    const cleanPhone = getCleanWhatsAppPhone(settings?.whatsapp_number);
    const text = encodeURIComponent(
      customText || 'Hello Dainty Import, I would like to make an inquiry about China preorders.'
    );
    return cleanPhone ? `https://wa.me/${cleanPhone}?text=${text}` : `https://wa.me/?text=${text}`;
  }

  function handleSendCustomRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!requestItemName.trim()) return;

    const lines: string[] = [
      `*Custom Sourcing Request - Dainty Import*`,
      '',
      `*Item Description:* ${requestItemName.trim()}`,
      `*Order Type:* ${requestOrderType === 'wholesale' ? 'Wholesale (Bulk Purchase)' : 'Retail'}`,
      requestQuantity.trim() ? `*Quantity Needed:* ${requestQuantity.trim()}` : '',
      `*Preferred Shipping:* ${
        requestShipping === 'air'
          ? 'Air Cargo (Within 3 weeks)'
          : requestShipping === 'sea'
          ? 'Sea Cargo (Within 3 months)'
          : 'Air or Sea (Best rate)'
      }`,
      requestNotes.trim() ? `*Details / Specifications:* ${requestNotes.trim()}` : '',
      '',
      `Hello Dainty Import, please help me source this item from Chinese suppliers and give me a price quotation.`,
    ].filter(Boolean);

    const cleanPhone = getCleanWhatsAppPhone(settings?.whatsapp_number);
    const encoded = encodeURIComponent(lines.join('\n'));
    const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setIsRequestModalOpen(false);
    setRequestItemName('');
    setRequestNotes('');
    setRequestQuantity('');
  }


  const [orderPaymentConfirmed, setOrderPaymentConfirmed] = useState(false);

  // Sync real-time payment status for active preorder
  useEffect(() => {
    if (!activeOrderId) return;
    let active = true;
    async function checkPaymentStatus() {
      try {
        const { data } = await fetchOrderById(activeOrderId as string);
        if (active && data) {
          const s = String(data.status || '').toLowerCase().trim();
          const paid = ['paid', 'ordered', 'shipped', 'waiting_for_clearance', 'ready_for_delivery', 'delivered'].includes(s) || Boolean(data.payment_date);
          setOrderPaymentConfirmed(paid);
        }
      } catch (e) {
        console.warn('Check payment status error:', e);
      }
    }
    checkPaymentStatus();

    const channel = supabase
      .channel(`cart_status_${activeOrderId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'preorders', filter: `id=eq.${activeOrderId}` },
        (payload) => {
          if (active && payload.new) {
            const s = String((payload.new as { status?: string }).status || '').toLowerCase().trim();
            const paid = ['paid', 'ordered', 'shipped', 'waiting_for_clearance', 'ready_for_delivery', 'delivered'].includes(s) || Boolean((payload.new as { payment_date?: string }).payment_date);
            setOrderPaymentConfirmed(paid);
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [activeOrderId]);
  const isInitialCartLoadRef = useRef(false);

  useEffect(() => {
    // 1. Instant Cache-First Display from sessionStorage (0ms perceived load)
    try {
      const cached = sessionStorage.getItem('dainty_catalog_cache_v2');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.products) && parsed.products.length > 0) {
          setProducts(parsed.products);
          if (Array.isArray(parsed.categories)) setCategories(parsed.categories);
          if (parsed.settings) setSettings(parsed.settings);
          setLoading(false);
        }
      }
    } catch {}

    async function loadStoreData() {
      // Only show skeleton loader if we have no cached products yet
      setLoading((prev) => (products.length > 0 ? false : true));
      setErrorMsg(null);

      const [settingsRes, categoriesRes, productsRes] = await Promise.all([
        supabase.from('store_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('categories').select('*').order('name', { ascending: true }),
        supabase.from('products').select('*').order('created_at', { ascending: false }),
      ]);

      if (settingsRes.error || categoriesRes.error || productsRes.error) {
        setErrorMsg(
          settingsRes.error?.message ||
            categoriesRes.error?.message ||
            productsRes.error?.message ||
            'Could not load store data from Supabase.'
        );
      } else {
        setSettings(settingsRes.data);
        const fetchedCats: Category[] = categoriesRes.data || [];
        const normalizedCats = fetchedCats;

        setCategories(normalizedCats);
        const freshProducts = productsRes.data || [];
        setProducts(freshProducts);

        // Update sessionStorage cache for subsequent visits
        try {
          sessionStorage.setItem(
            'dainty_catalog_cache_v2',
            JSON.stringify({
              products: freshProducts,
              categories: normalizedCats,
              settings: settingsRes.data,
              timestamp: Date.now(),
            })
          );
        } catch {}
      }
      setLoading(false);
    }

    loadStoreData();
  }, []);


  // Restore cart from URL (?order=...) or local phone storage so cart persists across page reloads
  useEffect(() => {
    if (products.length === 0 || typeof window === 'undefined') return;

    // 1. Check if there is a shared order in the URL (?order=... or ?cart=...)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('openCart') === '1' || urlParams.get('cart') === 'open') {
      setIsCartOpen(true);
    }
    if (urlParams.get('categories') === '1') {
      setIsCategoriesOnlyView(true);
    }
    if (urlParams.get('request') === '1') {
      setIsRequestModalOpen(true);
    }
    const productParam = urlParams.get('product');
    if (productParam && products.some((p) => p.id === productParam)) {
      setFocusProductId(productParam);
      setFocusFromInstagram(urlParams.get('from') === 'instagram');
    } else if (initialProductId && urlParams.get('from') === 'instagram') {
      setFocusFromInstagram(true);
    }
    const orderParam = urlParams.get('order') || urlParams.get('cart');

    if (orderParam) {
      try {
        const decoded = decodeURIComponent(orderParam);
        const json = decodeURIComponent(atob(decoded));
        const data = JSON.parse(json);

        if (data && Array.isArray(data.c)) {
          const restoredCart: CartItem[] = [];
          for (const item of data.c) {
            const prod = resolveCartProduct(products, String(item.p || ''));
            if (prod) {
              restoredCart.push({
                product: prod,
                quantity: Number(item.q) || 1,
                selectedSize: item.s || null,
                selectedColor: item.c || null,
                selectedImage: item.img || null,
              });
            }
          }

          if (restoredCart.length > 0) {
            setTimeout(() => {
              setCart(restoredCart);
              if (data.sm === 'air' || data.sm === 'sea') {
                setShippingMethod(data.sm);
              }
              setIsCartOpen(true);
              setLoadedOrderNotice(`Viewing shared order (${restoredCart.length} item${restoredCart.length > 1 ? 's' : ''})`);
            }, 0);
            isInitialCartLoadRef.current = true;
            return;
          }
        }
      } catch (err) {
        console.error('Failed to parse shared cart parameter:', err);
      }
    }

    // 2. If no shared URL parameter, restore saved cart from phone / browser localStorage
    if (!isInitialCartLoadRef.current) {
      try {
        const raw = localStorage.getItem(CART_STORAGE_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && Array.isArray(saved.items)) {
            const restoredCart: CartItem[] = [];
            for (const item of saved.items) {
              const prod = resolveCartProduct(products, String(item.productId || ''));
              if (prod) {
                restoredCart.push({
                  product: prod,
                  quantity: Number(item.quantity) || 1,
                  selectedSize: item.selectedSize || null,
                  selectedColor: item.selectedColor || null,
                  selectedImage: item.selectedImage || null,
                });
              }
            }
            if (restoredCart.length > 0) {
              const rCart = restoredCart;
              const rShip = saved.shippingMethod;
              setTimeout(() => {
                setCart(rCart);
                if (rShip === 'air' || rShip === 'sea') {
                  setShippingMethod(rShip);
                }
              }, 0);
            }
          }
        }
      } catch (err) {
        console.warn('Could not restore cart from localStorage:', err);
      } finally {
        isInitialCartLoadRef.current = true;
      }
    }
  }, [products]);

  // Save cart and shipping method to phone/browser localStorage whenever updated
  useEffect(() => {
    if (!isInitialCartLoadRef.current || typeof window === 'undefined') return;
    try {
      const payload = {
        items: cart.map((i) => ({
          productId: i.product.id,
          quantity: i.quantity,
          selectedSize: i.selectedSize || null,
          selectedColor: i.selectedColor || null,
          selectedImage: i.selectedImage || null,
        })),
        shippingMethod,
        updatedAt: Date.now(),
      };
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
      console.warn('Failed to save cart to localStorage:', e);
    }
  }, [cart, shippingMethod]);



  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  // Filter products by category and search
  // Random shop order: reshuffled on every visit, stable while the customer browses
  const [shuffleSeed, setShuffleSeed] = useState<number>(0);
  useEffect(() => {
    const timer = setTimeout(() => setShuffleSeed(Math.floor(Math.random() * 2147483646) + 1), 0);
    return () => clearTimeout(timer);
  }, []);
  const shuffledProducts = useMemo(() => {
    const score = (id: string) => {
      let h = shuffleSeed ^ 2166136261;
      const key = String(id || '');
      for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      h ^= h >>> 15;
      h = Math.imul(h, 2246822507);
      h ^= h >>> 13;
      return h >>> 0;
    };
    return products
      .map((p) => ({ p, k: score(p.id) }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.p);
  }, [products, shuffleSeed]);

  const filteredProducts = useMemo(() => {
    return shuffledProducts.filter((p) => {
      const matchCat = selectedCategory === 'all' || p.category_id === selectedCategory;
      if (!matchCat) return false;
      if (!deferredSearchQuery.trim()) return true;

      const q = deferredSearchQuery.toLowerCase();
      const title = (p.name || p.title || '').toLowerCase();
      const desc = (p.description || '').toLowerCase();
      const sizeStr = (p.size || '').toLowerCase();
      const colorStr = (p.color_options || (p.colors || []).join(' ')).toLowerCase();

      return title.includes(q) || desc.includes(q) || sizeStr.includes(q) || colorStr.includes(q);
    });
  }, [shuffledProducts, selectedCategory, deferredSearchQuery]);

  // Leave the product page as soon as the customer searches or picks a category
  // (not on first load, so a product page opened directly stays open)
  const skipFirstLeaveRef = useRef(true);
  useEffect(() => {
    if (skipFirstLeaveRef.current) {
      skipFirstLeaveRef.current = false;
      return;
    }
    setFocusProductId(null);
  }, [selectedCategory, searchQuery, isCategoriesOnlyView]);

  // Product page: the item being viewed (?product=<id>) and more items from its category
  const viewedProduct = useMemo(
    () => (focusProductId ? products.find((p) => p.id === focusProductId) || null : null),
    [products, focusProductId]
  );
  const viewedCategory = viewedProduct?.category_id ? categoryMap.get(String(viewedProduct.category_id)) || null : null;
  const relatedProducts = useMemo(() => {
    if (!viewedProduct) return [];
    const others = shuffledProducts.filter((p) => p.id !== viewedProduct.id);
    if (!viewedProduct.category_id) return [];
    return others.filter((p) => p.category_id === viewedProduct.category_id).slice(0, 12);
  }, [shuffledProducts, viewedProduct]);
  const relatedCategoryCount = useMemo(
    () => (viewedProduct?.category_id ? products.filter((p) => p.category_id === viewedProduct.category_id && p.id !== viewedProduct.id).length : 0),
    [products, viewedProduct]
  );

  const handleOpenProduct = useCallback((product: Product) => {
    setFocusProductId(product.id);
    setFocusFromInstagram(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.pathname = productPath(product);
      url.searchParams.delete('product');
      url.searchParams.delete('from');
      window.history.pushState({ daintyProduct: product.id }, '', url.toString());
      window.scrollTo({ top: 0 });
    }
  }, []);

  function handleCloseProduct() {
    if (typeof window !== 'undefined' && window.history.state?.daintyProduct) {
      window.history.back();
      return;
    }
    setFocusProductId(null);
  }

  // Browser back/forward moves between the shop and product pages
  useEffect(() => {
    function onPop() {
      const url = new URL(window.location.href);
      const slug = url.pathname.startsWith('/product/') ? url.pathname.slice('/product/'.length) : '';
      const id = slug ? findProductBySlug(products, slug)?.id || null : url.searchParams.get('product');
      setFocusProductId(id && products.some((p) => p.id === id) ? id : null);
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [products]);

  // Keep the address bar in step when the product page is closed
  useEffect(() => {
    if (focusProductId || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('product') || url.pathname.startsWith('/product/')) {
      url.searchParams.delete('product');
      url.searchParams.delete('from');
      if (url.pathname.startsWith('/product/')) url.pathname = '/';
      window.history.replaceState(null, '', url.toString());
    }
  }, [focusProductId]);

  // Zero-cost bandwidth optimization: lazy pagination
  const [visibleProductCount, setVisibleProductCount] = useState<number>(32);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  // Reset pagination when category or search query changes
  useEffect(() => {
    setVisibleProductCount(32);
  }, [selectedCategory, deferredSearchQuery]);

  const visibleProducts = useMemo(() => {
    return filteredProducts.slice(0, visibleProductCount);
  }, [filteredProducts, visibleProductCount]);

  // Smooth infinite loading as the customer scrolls down
  useEffect(() => {
    if (visibleProductCount >= filteredProducts.length) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleProductCount((prev) => Math.min(prev + 32, filteredProducts.length));
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleProductCount, filteredProducts.length]);

  const handleOpenMatrix = useCallback((p: Product) => {
    setMatrixProduct(p);
  }, []);

  const handleZoomImage = useCallback((url: string) => {
    setZoomedImage(url);
  }, []);

  // Group quantities by category to support category-level wholesale MOQ
  const categoryQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      const cId = item.product.category_id || 'uncategorized';
      map.set(cId, (map.get(cId) || 0) + item.quantity);
    }
    return map;
  }, [cart]);

  // Pieces of each product in the cart (all sizes and colours together)
  const productQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) map.set(item.product.id, (map.get(item.product.id) || 0) + item.quantity);
    return map;
  }, [cart]);

  // Pieces of each product in the cart per size (used when sizes have their own prices and MOQs)
  const productSizeQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      const k = `${item.product.id}:::${sizeKey(item.selectedSize)}`;
      map.set(k, (map.get(k) || 0) + item.quantity);
    }
    return map;
  }, [cart]);

  // Pieces counted toward this line's own MOQs: its size only when sizes have their own prices
  const lineItemQty = useCallback(
    (item: CartItem): number =>
      hasPerSizeMoq(item.product)
        ? productSizeQtyMap.get(`${item.product.id}:::${sizeKey(item.selectedSize)}`) || 0
        : productQtyMap.get(item.product.id) || 0,
    [productQtyMap, productSizeQtyMap]
  );

  // Retail, Wholesale or Carton/Bulk price for a cart line, chosen automatically from the quantities
  const getLineTier = useCallback(
    (item: CartItem): PriceTier => {
      const cat = item.product.category_id ? categoryMap.get(item.product.category_id) : null;
      const moq = getProductWholesaleMOQ(item.product, cat);
      const scope = getProductMOQScope(item.product, cat);
      const itemQty = lineItemQty(item);
      const wholesaleQty =
        scope === 'category' ? categoryQtyMap.get(item.product.category_id || 'uncategorized') || 0 : itemQty;
      return resolvePriceTier(item.product, { itemQty, wholesaleQty, wholesaleMoq: moq });
    },
    [categoryMap, lineItemQty, categoryQtyMap]
  );

  // "Add N more for Wholesale / Carton price" hint for a cart line
  const getNextTierHint = useCallback(
    (item: CartItem): string | null => {
      const tier = getLineTier(item);
      const cat = item.product.category_id ? categoryMap.get(item.product.category_id) : null;
      const moq = getProductWholesaleMOQ(item.product, cat);
      const scope = getProductMOQScope(item.product, cat);
      const itemQty = lineItemQty(item);
      const perSizeLine = hasPerSizeMoq(item.product) && Boolean(item.selectedSize);
      const wholesaleQty =
        scope === 'category' ? categoryQtyMap.get(item.product.category_id || 'uncategorized') || 0 : itemQty;
      const carton = getCartonPricing(item.product);
      if (tier === 'retail' && hasWholesaleTier(item.product, moq) && wholesaleQty < moq) {
        return `Add ${moq - wholesaleQty} more${scope === 'category' ? ` from ${cat?.name || 'this category'}` : perSizeLine ? ` of this size` : ''} for Wholesale ₦${getUnitPrice(item.product, 'wholesale', item.selectedSize).toLocaleString()}`;
      }
      if (carton && tier !== 'carton' && itemQty < carton.moq && !(isBulkOnly(item.product) && wholesaleQty < moq)) {
        return `Add ${carton.moq - itemQty} more${perSizeLine ? ' of this size' : ''} for Carton/Bulk ₦${getUnitPrice(item.product, 'carton', item.selectedSize).toLocaleString()}`;
      }
      return null;
    },
    [getLineTier, categoryMap, lineItemQty, categoryQtyMap]
  );

  // A method is unavailable if any item in the cart has a blank or zero estimate for it.
  // Keep the customer's selected method unchanged; never silently switch to the other method.
  const cartHasSeaOnlyItems = useMemo(() => {
    return cart.some((item) => !isExtraLineId(item.product.id) && getProductShippingFees(item.product, item.selectedSize).air <= 0);
  }, [cart]);

  const cartHasAirOnlyItems = useMemo(() => {
    return cart.some((item) => !isExtraLineId(item.product.id) && getProductShippingFees(item.product, item.selectedSize).sea <= 0);
  }, [cart]);

  const cartHasUnavailableSelectedMethod =
    shippingMethod === 'air' ? cartHasSeaOnlyItems : cartHasAirOnlyItems;

  const addToCart = useCallback(
    (
      product: Product,
      selectedColor: string | null,
      selectedSize: string | null,
      selectedImage: string | null,
      quantityToAdd: number
    ) => {
      setIsCartOpen(true);
      setCart((prev) => {
        const matchItem = (item: CartItem) =>
          item.product.id === product.id &&
          (item.selectedColor || '') === (selectedColor || '') &&
          (item.selectedSize || '') === (selectedSize || '');

        const existing = prev.find(matchItem);
        if (existing) {
          return prev.map((item) =>
            matchItem(item) ? { ...item, quantity: item.quantity + quantityToAdd } : item
          );
        }
        return [
          ...prev,
          {
            product,
            quantity: quantityToAdd,
            selectedColor: selectedColor || null,
            selectedSize: selectedSize || product.size || null,
            selectedImage: selectedImage || product.image_url || null,
          },
        ];
      });
    },
    []
  );

  // Optional extras go in as their own cart lines; the customer chose how many of each
  const addExtrasToCart = useCallback((parent: Product, picks: ExtraPicks) => {
    const lines = getProductExtras(parent)
      .filter((ex) => (picks[ex.id] || 0) > 0)
      .map((ex) => ({ product: makeExtraProduct(parent, ex), qty: Math.floor(picks[ex.id]) }));
    if (lines.length === 0) return;
    setIsCartOpen(true);
    setCart((prev) => {
      let next = prev;
      for (const { product, qty } of lines) {
        const existing = next.find((it) => it.product.id === product.id);
        next = existing
          ? next.map((it) => (it.product.id === product.id ? { ...it, quantity: it.quantity + qty } : it))
          : [...next, { product, quantity: qty, selectedColor: null, selectedSize: null, selectedImage: product.image_url }];
      }
      return next;
    });
  }, []);

  function handleAddBatchToCart(
    product: Product,
    variants: { color: string | null; size: string | null; quantity: number }[]
  ) {
    for (const v of variants) {
      if (v.quantity > 0) {
        addToCart(product, v.color, v.size, product.image_url, v.quantity);
      }
    }
  }

  function updateQuantity(
    productId: string,
    selectedColor: string | null | undefined,
    selectedSize: string | null | undefined,
    delta: number
  ) {
    setCart((prev) =>
      prev
        .map((item) => {
          const isMatch =
            item.product.id === productId &&
            (item.selectedColor || '') === (selectedColor || '') &&
            (item.selectedSize || '') === (selectedSize || '');
          return isMatch ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item;
        })
        .filter((item) => item.quantity > 0)
    );
  }

  function removeItem(
    productId: string,
    selectedColor: string | null | undefined,
    selectedSize: string | null | undefined
  ) {
    setCart((prev) =>
      prev.filter(
        (item) =>
          !(
            item.product.id === productId &&
            (item.selectedColor || '') === (selectedColor || '') &&
            (item.selectedSize || '') === (selectedSize || '')
          )
      )
    );
  }

  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => {
      const price = getUnitPrice(item.product, getLineTier(item), item.selectedSize);
      return sum + Number(price || 0) * item.quantity;
    }, 0);
  }, [cart, getLineTier]);

  // Shipping fees purely based on per-item estimate, NO weight calculation
  const estimatedShipping = useMemo(() => {
    return cart.reduce((sum, item) => {
      const { air: airFee, sea: seaFee } = getProductShippingFees(item.product, item.selectedSize);
      const perItemFee = shippingMethod === 'air' ? airFee : seaFee;
      return sum + perItemFee * item.quantity;
    }, 0);
  }, [cart, shippingMethod]);

  // Shipping timelines: Air within 3 weeks, Sea within 3 months
  const shippingTimeline = shippingMethod === 'air' ? 'Within 3 weeks' : 'Within 3 months';
  const [clientDate, setClientDate] = useState<Date | null>(null);
  useEffect(() => {
    setClientDate(new Date());
  }, []);

  const activeShippingBatch = useMemo(
    () => getShippingBatch(shippingMethod, clientDate),
    [shippingMethod, clientDate]
  );

  // Generate unique short order reference ID for active cart
  useEffect(() => {
    if (cart.length > 0 && !activeOrderId) {
      const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      let id = 'ORD-';
      for (let i = 0; i < 5; i++) {
        id += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      const timer = setTimeout(() => setActiveOrderId(id), 0);
      return () => clearTimeout(timer);
    } else if (cart.length === 0 && activeOrderId) {
      const timer = setTimeout(() => setActiveOrderId(''), 0);
      return () => clearTimeout(timer);
    }
  }, [cart, activeOrderId]);

  // Sync active preorder to Supabase preorders table and localStorage for tracking and admin visibility
  async function saveCheckoutOrderToSupabase(orderId: string, customer?: CustomerInfo, initialStatus: string = 'unpaid', receiptUrl?: string | null) {
    const itemsToSave = cart.length > 0 ? cart : lastCartRef.current;
    if (!orderId || itemsToSave.length === 0) return;

    const noteTags: string[] = [];
    if (activeShippingBatch?.batchName) {
      noteTags.push(`<!--dainty_batch:${activeShippingBatch.batchName}-->`);
    }
    if (receiptUrl) {
      noteTags.push(`<!--dainty_receipt:${receiptUrl}-->`);
    }
    const adminNotes = noteTags.length > 0 ? noteTags.join('\n') : null;

    const itemsMapped = itemsToSave.map((i) => ({
      productId: i.product.id,
      title: i.product.name || i.product.title || 'Product',
      ...(cartLineLabel(i.product).code ? { displayName: cartLineLabel(i.product).name } : {}),
      price: getUnitPrice(i.product, tierForCartLine(i, itemsToSave, categoryMap), i.selectedSize),
      priceTier: tierForCartLine(i, itemsToSave, categoryMap),
      quantity: i.quantity,
      selectedSize: i.selectedSize || null,
      selectedColor: i.selectedColor || null,
      selectedImage: i.selectedImage || i.product.image_url || (i.product.images && i.product.images[0]) || null,
      estShippingAir: getProductShippingFees(i.product, i.selectedSize).air,
      estShippingSea: getProductShippingFees(i.product, i.selectedSize).sea,
      ...(isExtraLineId(i.product.id)
        ? { isExtra: true, extraOf: parseExtraLineId(i.product.id)?.productId || null }
        : {}),
    }));

    const calculatedPieces = totalCartCount || itemsMapped.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const calculatedAmount = subtotal || itemsMapped.reduce((sum, item) => sum + (Number(item.price || 0) * (item.quantity || 1)), 0);

    // Only include columns that exist in the preorders schema
    const orderRecord: Record<string, any> = {
      id: orderId,
      items: itemsMapped,
      total_pieces: calculatedPieces,
      total_amount: calculatedAmount,
      // Existing values only: any Wholesale or Carton/Bulk line marks the order as wholesale
      mode: itemsMapped.some((it) => it.priceTier !== 'retail') ? 'wholesale' : 'retail',
      shipping_method: shippingMethod,
      est_shipping_fee: estimatedShipping,
      shipping_timeline: shippingTimeline,
      status: initialStatus || 'unpaid',
      admin_notes: adminNotes,
      created_at: new Date().toISOString(),
    };

    if (customer?.name) orderRecord.customer_name = customer.name;
    if (customer?.phone) orderRecord.customer_phone = customer.phone;
    if (customer?.location || customer?.address) orderRecord.customer_address = customer.location || customer.address;

    try {
      localStorage.setItem(`dainty_order_${orderId}`, JSON.stringify({ ...orderRecord, receipt_url: receiptUrl || null }));
      const savedIdsStr = localStorage.getItem('dainty_customer_order_ids');
      const savedIds: string[] = savedIdsStr ? JSON.parse(savedIdsStr) : [];
      if (!savedIds.includes(orderId)) {
        savedIds.unshift(orderId);
        localStorage.setItem('dainty_customer_order_ids', JSON.stringify(savedIds));
      }
    } catch (e) {
      console.warn('LocalStorage order save notice:', e);
    }

    try {
      const { error: upsertErr } = await saveCustomerOrder(orderRecord);
      if (upsertErr) {
        console.error('Supabase preorder upsert error:', upsertErr);
      } else {
        // Signed-in customers: keep this order on their account
        claimOrderForAccount(orderId, orderRecord.customer_phone);
        // Keep the checkout email with the order, and the details on the signed-in account
        if (customer?.email) await saveOrderEmail(orderId, customer.email);
        if (customer) {
          void saveCheckoutDetails({
            name: customer.name,
            phone: customer.phone,
            location: customer.location || customer.address || '',
          });
        }
      }
    } catch (err) {
      console.error('Supabase preorders notice:', err);
    }
  }

  // Check Wholesale MOQ requirements for Item-Level (default) and Category-Level scopes
  const wholesaleMoqWarnings = useMemo(() => {
    // Only bulk-only items have a required minimum; other items simply pay the retail price below their MOQ.
    const moqCart = cart.filter((item) => isBulkOnly(item.product));
    if (moqCart.length === 0) return [];
    const warnings: { name: string; required: number; current: number; scope: 'item' | 'category' }[] = [];

    // Group 1: Product-level quantities
    const productQtyMap = new Map<string, number>();
    for (const item of moqCart) {
      productQtyMap.set(item.product.id, (productQtyMap.get(item.product.id) || 0) + item.quantity);
    }

    // Group 2: Category-level quantities
    const categoryQtyMap = new Map<string, number>();
    for (const item of moqCart) {
      const cId = item.product.category_id || 'uncategorized';
      categoryQtyMap.set(cId, (categoryQtyMap.get(cId) || 0) + item.quantity);
    }

    // Track checked categories to avoid duplicate warnings
    const checkedCategories = new Set<string>();

    for (const [prodId, totalQty] of productQtyMap.entries()) {
      const item = moqCart.find((c) => c.product.id === prodId);
      if (!item) continue;

      const cat = item.product.category_id ? categoryMap.get(item.product.category_id) : null;
      const moq = getProductWholesaleMOQ(item.product, cat);
      const scope = getProductMOQScope(item.product, cat);

      if (scope === 'category') {
        const catId = item.product.category_id || 'uncategorized';
        if (!checkedCategories.has(catId)) {
          checkedCategories.add(catId);
          const catTotal = categoryQtyMap.get(catId) || 0;
          if (catTotal < moq) {
            warnings.push({
              name: `${cat?.name || 'Category'} Bulk Purchase`,
              required: moq,
              current: catTotal,
              scope: 'category',
            });
          }
        }
      } else if (hasPerSizeMoq(item.product)) {
        // Sizes with their own prices: each size needs its own minimum
        const sizeTotals = new Map<string, { label: string; qty: number }>();
        for (const it of moqCart) {
          if (it.product.id !== prodId) continue;
          const k = sizeKey(it.selectedSize);
          const prev = sizeTotals.get(k);
          sizeTotals.set(k, { label: it.selectedSize || '', qty: (prev?.qty || 0) + it.quantity });
        }
        for (const { label, qty } of sizeTotals.values()) {
          if (qty < moq) {
            warnings.push({
              name: `${cartLineText(item.product)}${label ? ` (${label})` : ''}`,
              required: moq,
              current: qty,
              scope: 'item',
            });
          }
        }
      } else {
        // Per-item MOQ by default
        if (totalQty < moq) {
          warnings.push({
            name: cartLineText(item.product),
            required: moq,
            current: totalQty,
            scope: 'item',
          });
        }
      }
    }

    return warnings;
  }, [cart, categoryMap]);


  function buildShareableCartUrl(): string {
    if (typeof window === 'undefined') return '';
    const origin = window.location.origin;
    const id = activeOrderId || 'ORD-NEW';
    return `${origin}/order?id=${id}`;
  }

  function handleCopyCartLink() {
    const url = buildShareableCartUrl();
    if (url && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  }

  function buildWhatsAppLink(customer?: CustomerInfo) {
    const cleanPhone = getCleanWhatsAppPhone(settings?.whatsapp_number);
    const shareableLink = buildShareableCartUrl();

    const lines: string[] = [
      `*Dainty Preorder*`,
      activeOrderId ? `*Order Ref:* #${activeOrderId}` : '',
      customer?.name ? `*Customer Name:* ${customer.name}` : '',
      customer?.phone ? `*Phone:* ${customer.phone}` : '',
      customer?.location ? `*Delivery Location:* ${customer.location}` : '',
      '',
      `*Total Items Ordered:* ${cart.length} item${cart.length === 1 ? '' : 's'}`,
      `*Total Pieces:* ${totalCartCount} pcs`,
      `*Total Product Price:* ₦${subtotal.toLocaleString()}`,
      `*Shipping Method:* ${shippingMethod.toUpperCase()}`,
      `*Est. Shipping Fee:* ${estimatedShipping > 0 ? `₦${estimatedShipping.toLocaleString()}` : 'To be confirmed upon arrival in Nigeria'}`,
      '',
      `*View Order:*`,
      shareableLink,
    ].filter(Boolean);

    const encoded = encodeURIComponent(lines.join('\n'));
    return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }


  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-stone-50 text-stone-900 flex flex-col">
      {/* Lightbox / Zoom modal */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs transition"
          onClick={() => setZoomedImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-2xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              className="absolute top-3 right-3 z-10 rounded-full bg-black/60 p-2 text-white hover:bg-black transition"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={zoomedImage}
              alt="High resolution product view"
              className="max-h-[82vh] max-w-[85vw] object-contain rounded-xl"
            />
          </div>
        </div>
      )}

      {/* Wholesale Variant Order Sheet Modal */}
      {matrixProduct && (
        <MatrixOrderModal
          product={matrixProduct}
          category={matrixProduct.category_id ? categoryMap.get(matrixProduct.category_id) : null}
          categoryQtyInCart={matrixProduct.category_id ? (categoryQtyMap.get(matrixProduct.category_id) || 0) : 0}
          productQtyInCart={productQtyMap.get(matrixProduct.id) || 0}
          sizeQtyInCart={Object.fromEntries(
            cart
              .filter((it) => it.product.id === matrixProduct.id)
              .reduce((m, it) => m.set(sizeKey(it.selectedSize), (m.get(sizeKey(it.selectedSize)) || 0) + it.quantity), new Map<string, number>())
          )}
          onClose={() => setMatrixProduct(null)}
          onAddBatchToCart={(items) => handleAddBatchToCart(matrixProduct, items)}
          onAddExtras={addExtrasToCart}
          onZoomImage={(url) => setZoomedImage(url)}
        />
      )}

      {/* China Sourcing Announcement Strip */}
      <div className="bg-[#fa9d26] text-white text-[10px] sm:text-[11px] font-semibold py-1.5 px-3 sm:px-4 text-center tracking-wide leading-tight w-full">
        China Sourcing • Sourced from Chinese Suppliers • Air Cargo ~3 Weeks • Sea Cargo ~3 Months • WhatsApp Order Confirmation
      </div>

      {/* Main Sticky Header */}
      <header className="sticky top-0 z-40 w-full border-b border-stone-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-col px-3.5 py-2 sm:px-6 sm:py-2.5 gap-2">
          {/* Logo & Brand Title */}
          <div className="flex items-center justify-between w-full">
            <Link
              href="/"
              onClick={(e) => {
                if (selectedCategory !== 'all' || isCategoriesOnlyView || searchQuery) {
                  e.preventDefault();
                  setSelectedCategory('all');
                  setIsCategoriesOnlyView(false);
                  setSearchQuery('');
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              className="flex items-center gap-2.5 shrink-0 hover:opacity-95 transition"
            >
              <img
                src="/logo.png"
                alt="Dainty Import"
                className="h-8 w-auto sm:h-9 object-contain"
              />
              <div>
                <h1 className="text-sm sm:text-base font-bold tracking-tight text-stone-900 leading-tight">Dainty Import</h1>
                <p className="text-[9px] sm:text-[11px] font-semibold text-[#fa9d26] uppercase tracking-wider">
                  China Direct Preorders
                </p>
              </div>
            </Link>

            <div className="flex items-center gap-2">
              {/* Desktop My Account Link */}
              <Link
                href="/me"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-[11px] sm:text-xs font-bold text-stone-700 shadow-2xs hover:border-[#fa9d26] hover:text-[#fa9d26] transition active:scale-95 shrink-0"
                title="My Account & Orders"
              >
                <User className="h-3.5 w-3.5 text-[#fa9d26]" />
                <span>My Account</span>
              </Link>

              {/* Quick How It Works Button in Header */}
              <button
                type="button"
                onClick={() => setIsHowItWorksOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50/95 px-3 py-1.5 text-[11px] sm:text-xs font-bold text-amber-900 shadow-2xs hover:bg-amber-100 transition active:scale-95 shrink-0"
                title="How Dainty Preorder Works"
              >
                <HelpCircle className="h-3.5 w-3.5 text-[#fa9d26]" />
                <span className="hidden sm:inline">HOW DAINTY PREORDER WORKS</span>
                <span className="sm:hidden">How It Works</span>
              </button>
            </div>
          </div>

          {/* Search Bar (positioned at the bottom of the logo) */}
          <div className="relative w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); if (isCategoriesOnlyView) setIsCategoriesOnlyView(false); }}
              placeholder="Search products, models, categories..."
              className="w-full rounded-full border border-stone-200 bg-stone-50 pl-9 pr-8 py-2 text-xs sm:text-sm text-stone-800 placeholder:text-stone-400 focus:border-[#fa9d26] focus:bg-white focus:outline-hidden shadow-2xs transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-stone-400 hover:text-stone-600 p-0.5"
                title="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="mx-auto w-full max-w-6xl px-3 sm:px-6 py-4 sm:py-8 pb-24 sm:pb-24 flex-1">
        {/* Dedicated Categories Only View */}
        {viewedProduct ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleCloseProduct}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-bold text-stone-700 shadow-2xs hover:border-[#fa9d26] hover:bg-stone-50 transition active:scale-95"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-[#fa9d26]" />
                <span>Back to shop</span>
              </button>
              {viewedCategory && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory(String(viewedCategory.id));
                    setIsCategoriesOnlyView(false);
                    setFocusProductId(null);
                    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
                  }}
                  className="font-semibold text-stone-500 hover:text-[#b86200]"
                >
                  {viewedCategory.name}
                </button>
              )}
              {focusFromInstagram && <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-[#b86200]">From our Instagram post</span>}
            </div>

            <ProductCard
              key={viewedProduct.id}
              variant="page"
              product={viewedProduct}
              categoryMap={categoryMap}
              onAddToCart={addToCart}
              onAddExtras={addExtrasToCart}
              onOpenMatrix={handleOpenMatrix}
              onZoomImage={handleZoomImage}
            />

            {relatedProducts.length > 0 && (
              <section className="space-y-3 pt-2">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-stone-900">More from {viewedCategory?.name || 'this category'}</h2>
                    <p className="text-[11px] text-stone-500">Other items you can preorder from the same category</p>
                  </div>
                  {viewedCategory && relatedCategoryCount > relatedProducts.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategory(String(viewedCategory.id));
                        setIsCategoriesOnlyView(false);
                        setFocusProductId(null);
                        if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
                      }}
                      className="shrink-0 inline-flex items-center gap-0.5 text-xs font-bold text-[#b86200] hover:text-[#fa9d26]"
                    >
                      View all <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {relatedProducts.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      categoryMap={categoryMap}
                      onAddToCart={addToCart}
                      onAddExtras={addExtrasToCart}
                      onOpenMatrix={handleOpenMatrix}
                      onZoomImage={handleZoomImage}
                      onOpenProduct={handleOpenProduct}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : isCategoriesOnlyView ? (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-stone-200 pb-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fa9d26]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#b86200] uppercase tracking-wider">
                  <Grid className="h-3 w-3" />
                  Categories
                </span>
                <h2 className="mt-1 text-xl sm:text-2xl font-bold tracking-tight text-stone-900">
                  Select a Product Category
                </h2>
                <p className="mt-0.5 text-xs sm:text-sm text-stone-600">
                  Tap any category below to browse items in that category.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setIsCategoriesOnlyView(false);
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-bold text-stone-700 shadow-2xs hover:bg-stone-50 transition active:scale-95"
              >
                <span>View All Products ({products.length})</span>
                <ChevronRight className="h-3.5 w-3.5 text-[#fa9d26]" />
              </button>
            </div>

            {/* Categories Grid */}
            <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 md:grid-cols-4">
              {/* All Products Card */}
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setIsCategoriesOnlyView(false);
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`group flex flex-col items-center justify-center rounded-2xl border p-4 text-center transition hover:shadow-md active:scale-98 ${
                  selectedCategory === 'all'
                    ? 'border-[#fa9d26] bg-[#fa9d26]/5 ring-2 ring-[#fa9d26]/20'
                    : 'border-stone-200 bg-white hover:border-amber-300'
                }`}
              >
                <div className="mb-3 flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-2xl bg-amber-50 text-[#fa9d26] group-hover:scale-105 transition">
                  <Grid className="h-7 w-7" />
                </div>
                <h3 className="text-sm font-bold text-stone-900 group-hover:text-[#fa9d26] transition">
                  All Products
                </h3>
                <p className="mt-1 text-[11px] font-semibold text-stone-500">
                  {products.length} total items
                </p>
                <span className="mt-3 inline-flex items-center gap-1 text-[10px] font-extrabold text-[#fa9d26]">
                  Browse All <ChevronRight className="h-3 w-3" />
                </span>
              </button>

              {/* Individual Categories Cards */}
              {categories.map((c) => {
                const categoryProducts = products.filter((p) => p.category_id === c.id);
                const count = categoryProducts.length;
                const previewImg = categoryProducts.find(
                  (p) => p.image_url || (p.images && p.images.length > 0)
                );
                const imgUrl = previewImg?.image_url || previewImg?.images?.[0] || null;

                const isIphoneCases = c.moq_scope === 'category' && Number(c.wholesale_moq) > 0;
                const isSelected = selectedCategory === c.id;

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(c.id);
                      setIsCategoriesOnlyView(false);
                      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-2xl border text-left transition hover:shadow-md active:scale-98 ${
                      isSelected
                        ? 'border-[#fa9d26] bg-[#fa9d26]/5 ring-2 ring-[#fa9d26]/20'
                        : 'border-stone-200 bg-white hover:border-amber-300'
                    }`}
                  >
                    <div className="relative aspect-4/3 w-full overflow-hidden bg-stone-100">
                      {imgUrl ? (
                        <img
                          {...shopThumbProps(imgUrl)}
                          alt={c.name}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                          loading="lazy"
decoding="async"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-stone-300">
                          <Layers className="h-8 w-8" />
                        </div>
                      )}

                      {isIphoneCases && (
                        <div className="absolute top-2 left-2 rounded-md bg-[#fa9d26] px-1.5 py-0.5 text-[9px] font-extrabold text-white shadow-xs">
                          {Number(c.wholesale_moq)} pcs MOQ
                        </div>
                      )}

                      <div className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                        {count} item{count === 1 ? '' : 's'}
                      </div>
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-3 sm:p-3.5">
                      <div>
                        <h3 className="text-sm font-bold text-stone-900 group-hover:text-[#fa9d26] transition line-clamp-1">
                          {c.name}
                        </h3>
                      </div>

                      <div className="mt-3 flex items-center justify-between pt-2 border-t border-stone-100">
                        <span className="text-[11px] font-bold text-[#b86200] group-hover:text-[#fa9d26] flex items-center gap-0.5">
                          View Items <ChevronRight className="h-3 w-3" />
                        </span>
                        {isIphoneCases && (
                          <span className="text-[9px] text-stone-400">Mix & match</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Custom Sourcing Request Callout */}
            <div className="rounded-2xl border border-dashed border-[#fa9d26]/40 bg-amber-50/50 p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
              <div>
                <h4 className="text-sm font-bold text-stone-900">Looking for a category or item not listed here?</h4>
                <p className="text-xs text-stone-600 mt-0.5">We source from China to you from verified Chinese suppliers.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRequestShipping(shippingMethod);
                  setIsRequestModalOpen(true);
                }}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-bold text-white hover:bg-stone-800 transition active:scale-95"
              >
                <span>Request Custom Item</span>
              </button>
            </div>
          </div>
        ) : (
          <div>

        {/* HOW DAINTY PREORDER WORKS Top Button */}
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setIsHowItWorksOpen(true)}
            className="w-full group flex items-center justify-between gap-3 rounded-2xl border border-[#fa9d26]/40 bg-gradient-to-r from-[#fff3e3] via-[#fffbf5] to-[#fff3e3] p-3.5 sm:p-4 shadow-2xs hover:border-[#fa9d26] hover:shadow-xs transition active:scale-[0.99] text-left"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#fa9d26] to-[#e08312] text-white shadow-xs">
                <HelpCircle className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-stone-900 group-hover:text-[#b86200] transition">
                    HOW DAINTY PREORDER WORKS
                  </span>
                  <span className="rounded-full bg-[#fa9d26]/20 px-2 py-0.5 text-[10px] font-bold text-[#b86200]">
                    Tap to Read
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-stone-600 mt-0.5">
                  Two-step payment · Shipping timeframes · Wholesale & Retail
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 text-xs font-bold text-[#b86200] shrink-0">
              <span className="hidden sm:inline">View Guide</span>
              <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </div>
          </button>
        </div>

        {/* Shipping Selector at the top of All Products */}
        <div className="mb-4 rounded-2xl border border-stone-200 bg-white p-3.5 shadow-2xs sm:p-4 space-y-3.5">
          {/* Shipping Method Option */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  Shipping Option
                </span>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                  {shippingTimeline}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-stone-500">
                {shippingMethod === 'air'
                  ? 'Air Cargo delivery within 3 weeks'
                  : 'Sea Cargo delivery within 3 months'}
              </p>
            </div>

            <div className="inline-flex shrink-0 rounded-xl border border-stone-200 bg-stone-100 p-1">
              <button
                type="button"
                disabled={cartHasSeaOnlyItems}
                onClick={() => setShippingMethod('air')}
                title={cartHasSeaOnlyItems ? 'At least one item in cart cannot be shipped by air' : 'Air Cargo delivery within 3 weeks'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                  cartHasSeaOnlyItems
                    ? 'opacity-40 cursor-not-allowed text-stone-400'
                    : shippingMethod === 'air'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Plane className="h-3.5 w-3.5 text-emerald-600" />
                <span>Air Cargo (3 wks)</span>
              </button>
              <button
                type="button"
                disabled={cartHasAirOnlyItems}
                onClick={() => setShippingMethod('sea')}
                title={cartHasAirOnlyItems ? 'At least one item in cart cannot be shipped by sea' : 'Sea Cargo delivery within 3 months'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                  cartHasAirOnlyItems
                    ? 'opacity-40 cursor-not-allowed text-stone-400'
                    : shippingMethod === 'sea'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Ship className="h-3.5 w-3.5 text-sky-600" />
                <span>Sea Cargo (3 mos)</span>
              </button>
            </div>
          </div>
        </div>

        
        {/* Active Category Header (when filtered to a specific category) */}
        {selectedCategory !== 'all' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#fa9d26]/40 bg-gradient-to-r from-amber-50 to-white p-3.5 sm:p-4 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setIsCategoriesOnlyView(true);
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 shadow-2xs hover:bg-stone-50 hover:border-[#fa9d26] transition active:scale-95"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-[#fa9d26]" />
                <span>All Categories</span>
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#b86200]">
                    Active Category
                  </span>

                </div>
                <h2 className="text-base sm:text-lg font-bold text-stone-900 leading-tight">
                  {selectedCategoryName}
                </h2>
                <p className="text-[11px] font-medium text-stone-500">
                  Showing {formatCategoryPhrase(filteredProducts.length, selectedCategoryName)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className="rounded-lg px-2.5 py-1 text-xs font-bold text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition"
            >
              Clear filter (Show all products)
            </button>
          </div>
        )}


        {errorMsg && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs sm:text-sm font-semibold text-stone-700 animate-pulse shadow-2xs">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-stone-300 border-t-[#fa9d26]" />
              <span>Connecting to Dainty Catalog...</span>
            </div>
            {/* Skeleton Grid */}
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="flex flex-col justify-between overflow-hidden rounded-2xl border border-stone-200 bg-white p-3 space-y-3 animate-pulse shadow-2xs"
                >
                  <div className="aspect-square w-full rounded-xl bg-stone-100" />
                  <div className="space-y-2">
                    <div className="h-3 w-16 rounded bg-amber-100" />
                    <div className="h-4 w-full rounded bg-stone-100" />
                    <div className="h-3 w-2/3 rounded bg-stone-100" />
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                    <div className="h-4 w-16 rounded bg-stone-100" />
                    <div className="h-7 w-16 rounded-xl bg-[#fa9d26]/20" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <p className="text-sm font-medium text-stone-600">
              {searchQuery
                ? `No products found matching "${searchQuery}".`
                : 'No products found in this category.'}
            </p>
            <p className="text-xs text-stone-500 max-w-md mx-auto">
              Looking for this or another item? We source from China to you from verified Chinese suppliers. Click below to request it!
            </p>
            <button
              type="button"
              onClick={() => {
                if (searchQuery) setRequestItemName(searchQuery);
                setRequestShipping(shippingMethod);
                setIsRequestModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#fa9d26] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#e68a15] transition active:scale-95"
            >
              <Sparkles className="h-4 w-4" />
              <span>Request {searchQuery ? `"${searchQuery}"` : 'Any Item'} from China</span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {visibleProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  categoryMap={categoryMap}
                  onAddToCart={addToCart}
                  onAddExtras={addExtrasToCart}
                  onOpenMatrix={handleOpenMatrix}
                  onZoomImage={handleZoomImage}
                  onOpenProduct={handleOpenProduct}
                />
              ))}
            </div>

            {/* Load More & Infinite Scroll Trigger */}
            {filteredProducts.length > visibleProducts.length && (
              <div className="mt-8 flex flex-col items-center justify-center gap-3 pb-6">
                <p className="text-xs text-stone-500 font-medium">
                  Showing {visibleProducts.length} of {filteredProducts.length} items
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleProductCount((prev) => Math.min(prev + 32, filteredProducts.length))}
                    className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-6 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-stone-800 active:scale-95 transition"
                  >
                    <span>Load More Products</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleProductCount(filteredProducts.length)}
                    className="inline-flex items-center rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 shadow-2xs hover:bg-stone-50 active:scale-95 transition"
                  >
                    <span>Show All</span>
                  </button>
                </div>
                {/* Sentinel for auto infinite scroll */}
                <div ref={loadMoreSentinelRef} className="h-4 w-full" aria-hidden="true" />
              </div>
            )}
          </>
        )}
      
          </div>
        )}
</main>



      {/* Backdrop for Collapsible Side Drawer */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-2xs transition-opacity duration-300"
          onClick={() => setIsCartOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Collapsible Slide-Over Cart Drawer by the Side (Mobile & Desktop) */}
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex h-full w-[88vw] max-w-[400px] sm:w-[420px] sm:max-w-[420px] flex-col bg-white shadow-2xl border-l border-stone-200 transition-transform duration-300 ease-in-out ${
          isCartOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        }`}
        aria-label="Preorder Cart Drawer"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <div className="relative">
              <ShoppingBag className="h-5 w-5 text-[#fa9d26]" />
              {totalCartCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#fa9d26] px-0.5 text-[8px] font-bold text-white">
                  {totalCartCount}
                </span>
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-stone-900 leading-tight">Preorder Cart</h2>
              <span className="text-[11px] text-stone-500">{totalCartCount} item{totalCartCount === 1 ? '' : 's'} selected</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {cart.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setIsCartOpen(false);
                  }}
                  className="text-xs text-stone-500 hover:text-red-600 transition px-1.5 py-1"
                >
                  Clear
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setIsCartOpen(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-100 hover:text-stone-900 transition shadow-2xs"
              title="Collapse Cart"
            >
              <span>Collapse</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Shared Order Notice Banner */}
        {loadedOrderNotice && (
          <div className="flex items-center justify-between bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-950 font-medium">
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#fa9d26] shrink-0" />
              {loadedOrderNotice}
            </span>
            <button
              type="button"
              onClick={() => setLoadedOrderNotice(null)}
              className="text-stone-400 hover:text-stone-700 p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Drawer Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Cargo Routing Notices */}
          {cartHasSeaOnlyItems && (
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-2.5 text-[11px] text-blue-900 flex items-start gap-2">
              <Ship className="h-4 w-4 mt-0.5 shrink-0 text-blue-600" />
              <span>Some items in your cart can only be shipped via Sea Cargo. Shipping is set to <strong>Sea Cargo (within 3 months)</strong>.</span>
            </div>
          )}
          {cartHasAirOnlyItems && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-[11px] text-emerald-900 flex items-start gap-2">
              <Plane className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
              <span>Some items in your cart can only be shipped via Air Cargo. Shipping is set to <strong>Air Cargo (within 3 weeks)</strong>.</span>
            </div>
          )}

          {/* Wholesale Warnings */}
          {wholesaleMoqWarnings.length > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900 space-y-1">
              <div className="font-bold flex items-center gap-1 text-amber-800">
                <AlertCircle className="h-3.5 w-3.5" />
                Wholesale Minimum Notice:
              </div>
              {wholesaleMoqWarnings.map((w, idx) => (
                <div key={idx} className="text-[11px] leading-snug">
                  • <strong>{w.name}</strong> ({w.scope === 'item' ? 'Item MOQ' : 'Category Bulk'}): Minimum order is <strong>{w.required} pcs</strong> (Currently: {w.current} pcs. Need {w.required - w.current} more piece(s)).
                </div>
              ))}
            </div>
          )}

          {/* Cart Items List */}
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-stone-500 space-y-2">
              <ShoppingBag className="h-10 w-10 text-stone-300" />
              <p className="text-sm font-semibold text-stone-700">Your cart is empty</p>
              <p className="text-xs text-stone-400 max-w-[220px]">
                Browse our China products and add items to your preorder.
              </p>
              <button
                type="button"
                onClick={() => setIsCartOpen(false)}
                className="mt-2 rounded-lg bg-[#fa9d26] px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-[#e68c1d] transition"
              >
                Browse Products
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {cart.map((item, idx) => {
                const lineTier = getLineTier(item);
                const unitPrice = getUnitPrice(item.product, lineTier, item.selectedSize) || 0;
                const tierHint = getNextTierHint(item);
                const fees = getProductShippingFees(item.product, item.selectedSize);
                const isExtra = isExtraLineId(item.product.id);
                const unavailable = !isExtra && (shippingMethod === 'air' ? !(fees.air > 0) : !(fees.sea > 0));
                const bulkTag = lineTier !== 'retail' ? TIER_LABEL[lineTier] : null;
                const meta = [isExtra ? 'Optional extra' : null, item.selectedSize, item.selectedColor, bulkTag].filter(Boolean).join(' · ');
                return (
                <div
                  key={idx}
                  className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-2 py-1.5"
                >
                  {item.selectedImage ? (
                    <img
                      {...shopThumbProps(item.selectedImage)}
                      alt={cartLineLabel(item.product).name}
                      loading="lazy"
                      decoding="async"
                      className="h-9 w-9 shrink-0 rounded-md border border-stone-200 object-contain bg-white"
                    />
                  ) : (
                    <div className="h-9 w-9 shrink-0 rounded-md border border-stone-200 bg-white flex items-center justify-center text-stone-400">
                      <ShoppingBag className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-stone-900">
                      {cartLineLabel(item.product).name}
                    </p>
                    {cartLineLabel(item.product).code && (
                      <p className="truncate text-[10px] text-stone-500">Product code: {cartLineLabel(item.product).code}</p>
                    )}
                    <p className="truncate text-[10px] text-stone-500">
                      {meta && <span>{meta} · </span>}
                      <span className="font-bold text-stone-900">₦{(unitPrice * item.quantity).toLocaleString()}</span>
                      {unavailable && <span className="font-medium text-red-600"> · No {shippingMethod}</span>}
                    </p>
                    {tierHint && <p className="text-[10px] font-semibold leading-tight text-[#b86200]">{tierHint}</p>}
                  </div>
                  <div className="flex shrink-0 items-center rounded-md border border-stone-300 bg-white">
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.product.id, item.selectedColor, item.selectedSize, -1)}
                      className="p-1 hover:bg-stone-100 text-stone-700"
                      aria-label="Decrease quantity"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-5 px-1 text-center text-xs font-bold text-stone-900">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.product.id, item.selectedColor, item.selectedSize, 1)}
                      className="p-1 hover:bg-stone-100 text-stone-700"
                      aria-label="Increase quantity"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeItem(item.product.id, item.selectedColor, item.selectedSize)}
                    className="shrink-0 p-1 text-stone-400 hover:text-red-600 transition"
                    title="Remove item"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Drawer Sticky Footer Checkout */}
        {cart.length > 0 && (
          <div className="border-t border-stone-200 bg-stone-50 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-stone-600">Product Total (To Pay Now):</span>
              <span className="font-extrabold text-base text-stone-900">₦{subtotal.toLocaleString()}</span>
            </div>

            <div className="flex items-center justify-between text-[11px] text-stone-500">
              <span>Est. Shipping ({shippingMethod.toUpperCase()} Cargo):</span>
              <span className={`font-medium ${cartHasUnavailableSelectedMethod ? 'text-red-700' : 'text-stone-700'}`}>
                {cartHasUnavailableSelectedMethod
                  ? `Can't be shipped by ${shippingMethod}`
                  : estimatedShipping > 0
                  ? `₦${estimatedShipping.toLocaleString()}`
                  : 'Exact fee confirmed upon arrival'}
              </span>
            </div>

            <div className="flex items-center justify-between text-[11px] text-stone-500">
              <span>Shipping Time Frame:</span>
              <span className="font-semibold text-stone-800">{shippingTimeline}</span>
            </div>

            {orderPaymentConfirmed && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-left">
                <div className="flex items-center justify-between mb-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Payment Confirmed
                  </span>
                  <span className="text-[10px] font-mono font-bold text-emerald-700">#{activeOrderId}</span>
                </div>
                <p className="text-[11px] text-emerald-800 mb-2">
                  Your purchase payment is confirmed! Click below to track your delivery.
                </p>
                <Link
                  href={`/track?id=${activeOrderId}`}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-stone-900 py-2 text-xs font-bold text-white shadow-xs hover:bg-stone-800 transition"
                >
                  <Truck className="h-3.5 w-3.5 text-[#fa9d26]" />
                  <span>Track Order</span>
                </Link>
              </div>
            )}

            {cartHasUnavailableSelectedMethod ? (
              <div className="mt-1 rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-center text-xs font-semibold text-red-700">
                Can&apos;t be shipped by {shippingMethod}. Remove the unavailable item or choose another available shipping method.
              </div>
            ) : wholesaleMoqWarnings.length > 0 ? (
              <div className="space-y-2 mt-1">
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 leading-snug">
                  <strong>Wholesale MOQ required:</strong> You must select up to the minimum order quantity for each wholesale item or category to checkout.
                </div>
                <button
                  type="button"
                  disabled
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-stone-200 py-3 text-sm font-bold text-stone-400 cursor-not-allowed shadow-none"
                  title="Wholesale minimum order quantity not reached"
                >
                  <MessageCircle className="h-4 w-4 text-stone-400" />
                  Checkout (MOQ Not Met)
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const ordId = activeOrderId || ('ORD-' + Math.floor(100000 + Math.random() * 900000));
                  if (!activeOrderId) setActiveOrderId(ordId);
                  setIsCheckoutModalOpen(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] hover:bg-[#20ba59] py-3 text-sm font-bold text-white shadow-md transition active:scale-98"
              >
                <MessageCircle className="h-4 w-4" />
                Checkout
              </button>
            )}

          </div>
        )}
      </aside>

      {/* Floating WhatsApp Action Button (Bottom Left, safely above bottom navigation bar) */}
      <a
        href={buildDirectWhatsAppChatUrl()}
        target="_blank"
        rel="noopener noreferrer"
        className={`fixed bottom-[76px] sm:bottom-20 right-0 sm:right-auto sm:left-6 z-40 flex items-center gap-2.5 rounded-l-full rounded-r-none sm:rounded-full bg-[#25D366] py-2 pl-2 pr-1.5 sm:px-4 sm:py-2.5 text-white shadow-lg hover:bg-[#20ba59] transition-all duration-300 transform sm:hover:scale-105 active:scale-95 border-2 border-r-0 sm:border-r-2 border-white/80 select-none ${isScrollingPage ? 'max-sm:translate-x-16 max-sm:opacity-0 max-sm:pointer-events-none' : ''}`}
        title="Chat with Dainty Import on WhatsApp"
        aria-label="Chat on WhatsApp"
      >
        <WhatsAppIcon className="h-4 w-4 sm:h-5 sm:w-5 fill-white shrink-0" />
        <span className="text-xs font-bold sm:inline hidden">Chat on WhatsApp</span>
      </a>

      {/* Detailed How Dainty Preorder Works Modal */}
      {isHowItWorksOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs transition animate-in fade-in"
          onClick={() => setIsHowItWorksOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-5 sm:p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-stone-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-[#b96b0c]">
                  <HelpCircle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-stone-900">
                    How Dainty Preorder Works
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    Complete guide to China preorders, shipping, and payments
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsHowItWorksOpen(false)}
                className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 transition"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Step-by-Step Detailed Content */}
            <div className="space-y-4 text-xs sm:text-sm text-stone-700">
              {/* 1. Direct China Sourcing & Pricing Modes */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fa9d26] text-[11px] font-black text-white">1</span>
                  <span>Direct China Sourcing & Pricing Modes</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed pl-7">
                  We source quality products directly from verified Chinese suppliers at direct supplier prices. Each item shows its prices with the minimum order (MOQ), and your cart applies the right price automatically:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pl-7 pt-1">
                  <div className="rounded-lg bg-white p-2.5 border border-stone-200/80">
                    <p className="text-xs font-bold text-stone-900">Retail</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">Single items for personal use at affordable preorder rates.</p>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-stone-200/80">
                    <p className="text-xs font-bold text-[#b86200]">Wholesale</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">Lower prices once you reach the wholesale MOQ.</p>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-stone-200/80">
                    <p className="text-xs font-bold text-[#b86200]">Carton/Bulk</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">Best price on selected items when you reach the carton MOQ.</p>
                  </div>
                </div>
              </div>

              {/* 2. Selecting Sizes, Colors & Custom Sourcing */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fa9d26] text-[11px] font-black text-white">2</span>
                  <span>Selecting Variants & Custom Requests</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed pl-7">
                  Select your exact sizes, colors, and quantities on any product. If you cannot find what you want on the website, tap the <strong>Request Any Item</strong> button to tell us what you need, and we will source it directly from China suppliers for you.
                </p>
              </div>

              {/* 3. Shipping Options & Time Frames */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fa9d26] text-[11px] font-black text-white">3</span>
                  <span>Shipping Options & Time Frames</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-7">
                  <div className="rounded-lg bg-white p-2.5 border border-emerald-200">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800 text-xs">
                      <Plane className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Air Cargo</span>
                    </div>
                    <p className="text-xs font-semibold text-stone-900 mt-1">Within 3 weeks</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">Fast delivery. Note: items that cannot be shipped by air must travel by sea.</p>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-sky-200">
                    <div className="flex items-center gap-1.5 font-bold text-sky-800 text-xs">
                      <Ship className="h-3.5 w-3.5 text-sky-600" />
                      <span>Sea Cargo</span>
                    </div>
                    <p className="text-xs font-semibold text-stone-900 mt-1">Within 3 months</p>
                    <p className="text-[11px] text-stone-500 mt-0.5">Economical shipping for heavier, bulky, or liquid items.</p>
                  </div>
                </div>
              </div>

              {/* 4. Two-Step Payment Terms (Crucial) */}
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50/60 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 font-bold text-amber-950">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fa9d26] text-[11px] font-black text-white">4</span>
                  <span>Two-Step Payment System (Important)</span>
                </div>
                <div className="space-y-2 pl-7 text-xs text-stone-700">
                  <div className="flex items-start gap-2">
                    <Check className="h-3.5 w-3.5 text-[#fa9d26] shrink-0 mt-0.5" />
                    <p>
                      <strong>Initial Payment:</strong> Covers only the buying price of the item from Chinese suppliers. Your order is purchased and processed once this payment is confirmed.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Check className="h-3.5 w-3.5 text-[#fa9d26] shrink-0 mt-0.5" />
                    <p>
                      <strong>Estimated Shipping Fee:</strong> The shipping fee shown on the site is an estimate. Exact shipping cost is confirmed when your order arrives in Nigeria based on actual weight/size.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Check className="h-3.5 w-3.5 text-[#fa9d26] shrink-0 mt-0.5" />
                    <p>
                      <strong>Shipping Payment on Arrival:</strong> Shipping fees are paid separately when your goods arrive in Nigeria. The shipping fee has to be paid for us to be able to clear it from our shipping company.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Check className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <p className="text-amber-900 font-semibold">
                      <strong>7-Day Payment Deadline:</strong> Shipping fee payment must be made within 7 days after the exact shipping cost notification is issued so we can clear your goods from our shipping company for pickup or delivery.
                    </p>
                  </div>
                </div>
              </div>

              {/* 5. Checkout & Order Tracking */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fa9d26] text-[11px] font-black text-white">5</span>
                  <span>Checkout & Tracking Your Order</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed pl-7">
                  Clicking <strong>Checkout</strong> in your cart takes you directly to WhatsApp with your full order summary. Your unique <strong>Order ID</strong> lets you track order progress anytime from the <strong>My Account</strong> tab (including when your goods arrive in Nigeria waiting for clearance, when shipping fees can be paid). Once your items are delivered, you can review individual items or reorder them anytime.
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="pt-2 border-t border-stone-100 flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <a
                href={settings?.whatsapp_number ? `https://wa.me/${getCleanWhatsAppPhone(settings.whatsapp_number)}` : '#'}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-[#b86200] hover:underline flex items-center gap-1.5"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Have questions? Chat on WhatsApp</span>
              </a>

              <button
                type="button"
                onClick={() => setIsHowItWorksOpen(false)}
                className="w-full sm:w-auto rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-stone-800 transition active:scale-95"
              >
                Got It, Let&apos;s Shop
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Item Sourcing Request Modal */}
      {isRequestModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs transition animate-in fade-in"
          onClick={() => setIsRequestModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-[#b96b0c]">
                  <PackagePlus className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-stone-900">Request Any Item from China</h3>
                  <p className="text-[11px] text-stone-500">We source from China to you</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRequestModalOpen(false)}
                className="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSendCustomRequest} className="space-y-3.5 text-left text-xs">
              <div>
                <label className="block font-bold text-stone-800 mb-1">
                  What item do you want to source? <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={requestItemName}
                  onChange={(e) => setRequestItemName(e.target.value)}
                  placeholder="e.g. Leather Handbags, Acrylic Display Boxes, iPhone 16 Cases..."
                  className="w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-stone-900 placeholder:text-stone-400 focus:border-[#fa9d26] focus:bg-white focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-stone-800 mb-1">Order Type</label>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-stone-200 bg-stone-100 p-1">
                    <button
                      type="button"
                      onClick={() => setRequestOrderType('retail')}
                      className={`rounded-lg py-1.5 text-center font-bold transition ${
                        requestOrderType === 'retail'
                          ? 'bg-white text-stone-900 shadow-xs'
                          : 'text-stone-600'
                      }`}
                    >
                      Retail
                    </button>
                    <button
                      type="button"
                      onClick={() => setRequestOrderType('wholesale')}
                      className={`rounded-lg py-1.5 text-center font-bold transition ${
                        requestOrderType === 'wholesale'
                          ? 'bg-[#fa9d26] text-white shadow-xs'
                          : 'text-stone-600'
                      }`}
                    >
                      Wholesale (MOQ)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-stone-800 mb-1">Estimated Quantity</label>
                  <input
                    type="text"
                    value={requestQuantity}
                    onChange={(e) => setRequestQuantity(e.target.value)}
                    placeholder="e.g. 50 pcs, 20 pairs, 1 sample..."
                    className="w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2 text-stone-900 placeholder:text-stone-400 focus:border-[#fa9d26] focus:bg-white focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-stone-800 mb-1">Preferred Shipping Method</label>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-stone-200 bg-stone-100 p-1">
                  <button
                    type="button"
                    onClick={() => setRequestShipping('air')}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-center font-bold transition ${
                      requestShipping === 'air'
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-600'
                    }`}
                  >
                    <Plane className="h-3 w-3 text-emerald-600" />
                    <span>Air (~3 wks)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRequestShipping('sea')}
                    className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-center font-bold transition ${
                      requestShipping === 'sea'
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-600'
                    }`}
                  >
                    <Ship className="h-3 w-3 text-sky-600" />
                    <span>Sea (~3 mos)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRequestShipping('either')}
                    className={`rounded-lg py-1.5 text-center font-bold transition ${
                      requestShipping === 'either'
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-600'
                    }`}
                  >
                    Best Rate
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-stone-800 mb-1">
                  More Information / Description <span className="font-normal text-stone-500">(tell us more about what you want)</span>
                </label>
                <textarea
                  rows={3}
                  value={requestNotes}
                  onChange={(e) => setRequestNotes(e.target.value)}
                  placeholder="Describe the product details, specifications, preferred colors, sizes, materials, brand or style..."
                  className="w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-stone-900 placeholder:text-stone-400 focus:border-[#fa9d26] focus:bg-white focus:outline-hidden"
                />
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-[11px] text-amber-900 flex items-start gap-2">
                <Info className="h-4 w-4 text-[#fa9d26] shrink-0 mt-0.5" />
                <span>
                  After clicking below, you can also attach sample pictures or videos of the item directly in our WhatsApp chat!
                </span>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] hover:bg-[#20ba59] py-3 text-sm font-bold text-white shadow-md transition active:scale-98"
                >
                  <WhatsAppIcon className="h-4 w-4 fill-white" />
                  <span>Send Request to WhatsApp</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bottom Navigation Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200 px-4 py-2 shadow-lg">
        <div className="mx-auto flex max-w-lg items-center justify-around">
          {/* 1. My Account (where Request was) */}
          <Link
            href="/me"
            className="flex flex-col items-center gap-0.5 text-stone-600 hover:text-[#fa9d26] transition active:scale-95"
          >
            <User className="h-4 w-4" />
            <span className="text-[10px] font-bold">My Account</span>
          </Link>

          {/* 2. Categories */}
          <button
            type="button"
            onClick={() => {
              setIsCategoriesOnlyView(true);
              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`flex flex-col items-center gap-0.5 transition active:scale-95 ${
              isCategoriesOnlyView ? 'text-[#fa9d26]' : 'text-stone-600 hover:text-[#fa9d26]'
            }`}
          >
            <Grid className="h-4 w-4" />
            <span className="text-[10px] font-bold">Categories</span>
          </button>

          {/* 3. Shop */}
          <button
            type="button"
            onClick={() => {
              setIsCategoriesOnlyView(false);
              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`flex flex-col items-center gap-0.5 transition active:scale-95 ${
              !isCategoriesOnlyView ? 'text-[#fa9d26]' : 'text-stone-600 hover:text-[#fa9d26]'
            }`}
          >
            <Home className="h-4 w-4" />
            <span className="text-[10px] font-bold">Shop</span>
          </button>

          {/* 4. Request (where Track was, Track is now under Me) */}
          <button
            type="button"
            onClick={() => {
              setRequestShipping(shippingMethod);
              setIsRequestModalOpen(true);
            }}
            className="flex flex-col items-center gap-0.5 text-stone-600 hover:text-[#fa9d26] transition active:scale-95"
          >
            <PackagePlus className="h-4 w-4 text-[#fa9d26]" />
            <span className="text-[10px] font-bold">Request</span>
          </button>

          {/* 5. Cart */}
          <button
            type="button"
            onClick={() => setIsCartOpen(true)}
            className="relative flex flex-col items-center gap-0.5 text-stone-900 hover:text-[#fa9d26] transition active:scale-95"
          >
            <div className="relative">
              <ShoppingBag className="h-4 w-4 text-[#fa9d26]" />
              {totalCartCount > 0 && (
                <span className="absolute -top-1 -right-2 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#fa9d26] px-0.5 text-[8px] font-black text-white">
                  {totalCartCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-bold">Cart</span>
          </button>
        </div>
      </nav>

      {/* Checkout and Payment Modal */}
      <CheckoutPaymentModal
        isOpen={isCheckoutModalOpen}
        onClose={() => setIsCheckoutModalOpen(false)}
        orderId={activeOrderId || 'ORD-NEW'}
        amount={subtotal}
        totalPieces={totalCartCount}
        shippingMethod={shippingMethod}
        shippingTimeline={shippingTimeline}
        whatsappNumber={settings?.whatsapp_number}
        onSaveOrderInfo={async (cust: CustomerInfo) => {
          const ordId = activeOrderId || ('ORD-' + Math.floor(100000 + Math.random() * 900000));
          if (!activeOrderId) setActiveOrderId(ordId);
          await saveCheckoutOrderToSupabase(ordId, cust);
        }}
        onPaymentSubmitted={async (ordId: string, cust?: CustomerInfo, receipt?: string | null) => {
          await saveCheckoutOrderToSupabase(ordId, cust, 'awaiting_confirmation', receipt);
          setCart([]);
          setIsCartOpen(false);
        }}
        onSendWhatsApp={(cust: CustomerInfo) => {
          const ordId = activeOrderId || ('ORD-' + Math.floor(100000 + Math.random() * 900000));
          if (!activeOrderId) setActiveOrderId(ordId);
          window.open(buildWhatsAppLink(cust), '_blank');
          setIsCheckoutModalOpen(false);
        }}
      />

    </div>
  );
}
