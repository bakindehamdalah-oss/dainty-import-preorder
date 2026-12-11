// Builds Instagram carousel slides (1080 × 1350 JPEG) from existing product records.
// Runs in the dashboard browser. Only uses information already on the product;
// anything missing is left out, never invented.

import {
  getCartonPricing, getPriceRange, hasPerSizeMoq, hasWholesaleTier, isBulkOnly, PriceTier, TIER_LABEL,
} from './productPricing';

export const SLIDE_W = 1080;
export const SLIDE_H = 1350;
export const BRAND_ORANGE = '#fa9d26';
const INK = '#1c1917';
const MUTED = '#78716c';
const SOFT = '#f7f4ef';
const LINE = '#e7e2da';

export type SocialProduct = {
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
  images?: string[] | string | null;
  colors?: string[] | null;
  color_options?: string | null;
  variants?: { color?: string; size?: string; image_url?: string }[] | null;
  retail_price: number;
  wholesale_price: number;
  est_shipping_fee?: number | null;
  est_shipping_fee_air?: number | null;
  est_shipping_fee_sea?: number | null;
};

export type SocialCategory = { id: string; name: string; wholesale_moq?: number; moq_scope?: 'category' | 'item' };

export type PriceTierFact = {
  tier: PriceTier;
  label: string;
  /** Lowest and highest price per piece across sizes (equal when sizes share a price). */
  min: number;
  max: number;
  /** Minimum pieces for this price (1 for retail). */
  moq: number;
  /** Short MOQ note, e.g. "MOQ 10 pcs" or "1 pc+". */
  note: string;
};

export type ProductFacts = {
  id: string;
  name: string;
  categoryName: string | null;
  retailPrice: number;
  wholesalePrice: number;
  moq: number;
  moqScope: 'category' | 'item';
  /** Retail, Wholesale and optional Carton/Bulk prices with their MOQs, same rules as the storefront. */
  tiers: PriceTierFact[];
  bulkOnly: boolean;
  images: string[];
  colors: { name: string; image: string | null }[];
  sizes: string[];
  description: string;
  shipping: { air: boolean; sea: boolean };
  url: string;
};

export type SlideKey = 'intro' | 'photos' | 'colors' | 'specs' | 'description' | 'order';
export const SLIDE_ORDER: SlideKey[] = ['intro', 'photos', 'colors', 'specs', 'description', 'order'];
export const SLIDE_LABELS: Record<SlideKey, string> = {
  intro: 'Product introduction',
  photos: 'Product photographs',
  colors: 'Available colours',
  specs: 'Sizes & specifications',
  description: 'Product description',
  order: 'Ordering information',
};

export type CarouselSettings = {
  mainImage: string;
  photoImages: string[];
  useColorImages: boolean;
  removed: SlideKey[];
  texts: Partial<Record<'introTitle' | 'introTagline' | 'photosTitle' | 'colorsTitle' | 'specsTitle' | 'descriptionTitle' | 'descriptionBody' | 'orderTitle', string>>;
};

// ---------- Product facts (same rules the storefront uses) ----------

function splitList(val: unknown, into: string[]) {
  if (!val) return;
  for (const part of String(val).split(/[,/|;\n]+/)) {
    const t = part.trim();
    if (t && !into.includes(t)) into.push(t);
  }
}

function descriptionList(description: string | null | undefined, field: 'sizes' | 'colors'): string[] {
  if (!description) return [];
  const match = description.match(new RegExp(`<!--dainty_${field}:(.*?)-->`));
  if (match) {
    try {
      const parsed = JSON.parse(match[1]);
      if (Array.isArray(parsed)) return parsed.map((i) => String(i).trim()).filter(Boolean);
    } catch {}
  }
  const label = field === 'sizes' ? '(?:sizes?|models?)' : 'colors?';
  const legacy = description.match(new RegExp(`${label}:\\s*([^•\\n]+)`, 'i'));
  return legacy?.[1] ? legacy[1].split(/[,/|;]+/).map((i) => i.trim()).filter(Boolean) : [];
}

export function productImages(p: SocialProduct): string[] {
  const list: string[] = [];
  const add = (u: unknown) => {
    if (typeof u === 'string') {
      const c = u.trim();
      if (c && !list.includes(c)) list.push(c);
    }
  };
  add(p.image_url);
  if (Array.isArray(p.images)) p.images.forEach(add);
  else if (typeof p.images === 'string') {
    try {
      const parsed = JSON.parse(p.images);
      if (Array.isArray(parsed)) parsed.forEach(add);
      else add(p.images);
    } catch {
      p.images.split(',').forEach(add);
    }
  }
  if (p.description?.includes('<!--dainty_images:')) {
    try {
      const m = p.description.match(/<!--dainty_images:(.*?)-->/);
      if (m?.[1]) {
        const parsed = JSON.parse(m[1]);
        if (Array.isArray(parsed)) parsed.forEach(add);
      }
    } catch {}
  }
  if (Array.isArray(p.variants)) p.variants.forEach((v) => add(v?.image_url));
  return list;
}

export function cleanDescription(description?: string | null): string {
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
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function shippingFees(p: SocialProduct) {
  if (p.description) {
    const a = p.description.match(/<!--dainty_ship_air:([0-9]+(?:\.[0-9]+)?)-->/);
    const s = p.description.match(/<!--dainty_ship_sea:([0-9]+(?:\.[0-9]+)?)-->/);
    if (a !== null || s !== null) return { air: a ? Number(a[1]) : 0, sea: s ? Number(s[1]) : 0 };
  }
  return {
    air: Number(p.est_shipping_fee_air) > 0 ? Number(p.est_shipping_fee_air) : 0,
    sea: Number(p.est_shipping_fee_sea) > 0 ? Number(p.est_shipping_fee_sea) : 0,
  };
}

function moqScope(p: SocialProduct, cat?: SocialCategory | null): 'category' | 'item' {
  if (p.moq_scope === 'item' || p.moq_scope === 'category') return p.moq_scope;
  const m = p.description?.match(/<!--dainty_moq_scope:(category|item)-->/);
  if (m) return m[1] as 'category' | 'item';
  return cat?.moq_scope === 'category' ? 'category' : 'item';
}

function moqValue(p: SocialProduct, cat?: SocialCategory | null): number {
  if (moqScope(p, cat) === 'category' && Number(cat?.wholesale_moq) > 0) return Number(cat?.wholesale_moq);
  if (Number(p.wholesale_moq) > 0) return Number(p.wholesale_moq);
  if (Number(p.min_order_qty) > 0) return Number(p.min_order_qty);
  const m = p.description?.match(/<!--dainty_moq:(\d+)-->/);
  if (m && Number(m[1]) > 0) return Number(m[1]);
  return 1;
}

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL && /^https?:\/\//.test(process.env.NEXT_PUBLIC_SITE_URL)
  ? process.env.NEXT_PUBLIC_SITE_URL
  : 'https://preorder.daintyimport.com.ng').replace(/\/+$/, '');

export function displayHost(url = SITE_URL) {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

export function getProductFacts(p: SocialProduct, categories: SocialCategory[]): ProductFacts {
  const cat = p.category_id ? categories.find((c) => String(c.id) === String(p.category_id)) || null : null;
  const images = productImages(p);

  const colorNames: string[] = [];
  if (Array.isArray(p.colors)) p.colors.forEach((c) => splitList(c, colorNames));
  if (p.color_options) splitList(p.color_options, colorNames);
  if (Array.isArray(p.variants)) p.variants.forEach((v) => v?.color && splitList(v.color, colorNames));
  if (colorNames.length === 0) descriptionList(p.description, 'colors').forEach((c) => splitList(c, colorNames));

  const sizes: string[] = [];
  if (Array.isArray(p.sizes)) p.sizes.forEach((s) => splitList(s, sizes));
  if (p.size_options) splitList(p.size_options, sizes);
  if (p.size) splitList(p.size, sizes);
  if (Array.isArray(p.variants)) p.variants.forEach((v) => v?.size && splitList(v.size, sizes));
  if (sizes.length === 0) descriptionList(p.description, 'sizes').forEach((s) => splitList(s, sizes));

  // The storefront shows photo N when colour N is picked, so the same pairing is used here.
  const variantImage = (name: string) => p.variants?.find((v) => v?.color === name && v.image_url)?.image_url || null;
  const colors = colorNames.map((name, i) => ({ name, image: variantImage(name) || images[i] || null }));

  const fees = shippingFees(p);
  const moq = moqValue(p, cat);
  const scope = moqScope(p, cat);
  const bulkOnly = isBulkOnly(p);
  const carton = getCartonPricing(p);
  const tiers: PriceTierFact[] = [];
  const addTier = (tier: PriceTier, tierMoq: number, note: string) => {
    const r = getPriceRange(p, tier, sizes);
    if (r.max > 0) tiers.push({ tier, label: TIER_LABEL[tier], min: r.min, max: r.max, moq: tierMoq, note });
  };
  if (!bulkOnly) addTier('retail', 1, '1 pc+');
  if (hasWholesaleTier(p, moq)) {
    const wMoq = Math.max(1, moq);
    const perSize = hasPerSizeMoq(p) ? ' per size' : '';
    addTier('wholesale', wMoq, `MOQ ${wMoq} ${wMoq === 1 ? 'pc' : 'pcs'}${scope === 'category' ? (cat?.name ? ` (mix in ${cat.name})` : ' (mix in category)') : perSize}`);
  }
  if (carton) addTier('carton', carton.moq, `MOQ ${carton.moq} pcs${hasPerSizeMoq(p) ? ' per size' : ''}`);
  if (tiers.length === 0) addTier(bulkOnly ? 'wholesale' : 'retail', 1, '1 pc+');

  return {
    id: p.id,
    name: (p.name || p.title || 'Product').trim(),
    categoryName: cat?.name || null,
    retailPrice: Number(p.retail_price) || 0,
    wholesalePrice: Number(p.wholesale_price) || 0,
    moq,
    moqScope: scope,
    tiers,
    bulkOnly,
    images,
    colors,
    sizes,
    description: cleanDescription(p.description),
    shipping: { air: fees.air > 0, sea: fees.sea > 0 },
    url: `${SITE_URL}/?product=${encodeURIComponent(p.id)}`,
  };
}

export const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

/** "₦5,000" or "From ₦4,500" when sizes have different prices. */
export function tierPrice(t: PriceTierFact, withFrom = true): string {
  return t.min !== t.max && withFrom ? `From ${naira(t.min)}` : naira(t.min);
}

/** "₦4,500 – ₦6,000" or "₦5,000". */
export function tierRange(t: PriceTierFact): string {
  return t.min !== t.max ? `${naira(t.min)} – ${naira(t.max)}` : naira(t.min);
}

/** The first price level a customer pays (retail, or wholesale for bulk-only items). */
export function startingPrice(f: ProductFacts): PriceTierFact | null {
  return f.tiers[0] || null;
}

/** One-line summary of every price level, e.g. "Retail ₦5,000 · Wholesale ₦4,000 (MOQ 10 pcs)". */
export function tierSummary(f: ProductFacts): string {
  return f.tiers.map((t) => (t.tier === 'retail' ? `${t.label} ${tierPrice(t)}` : `${t.label} ${tierPrice(t)} (${t.note})`)).join(' · ');
}

/** Slides that have real information to show. */
export function availableSlides(f: ProductFacts, settings: CarouselSettings): SlideKey[] {
  const keys: SlideKey[] = [];
  keys.push('intro');
  if (settings.photoImages.length > 0) keys.push('photos');
  if (f.colors.length > 0) keys.push('colors');
  if (f.sizes.length > 0) keys.push('specs');
  if ((settings.texts.descriptionBody ?? f.description).trim()) keys.push('description');
  keys.push('order');
  return keys;
}

export function defaultSettings(f: ProductFacts): CarouselSettings {
  const main = f.images[0] || '';
  return {
    mainImage: main,
    photoImages: f.images.filter((u) => u !== main).slice(0, 4),
    useColorImages: true,
    removed: [],
    texts: {},
  };
}

// ---------- Caption ----------

function tag(s: string) {
  const t = s.replace(/[^a-zA-Z0-9]+/g, '');
  return t.length >= 3 && t.length <= 30 ? `#${t.charAt(0).toUpperCase()}${t.slice(1)}` : null;
}

export function buildCaption(f: ProductFacts, settings?: CarouselSettings): string {
  const lines: string[] = [];
  lines.push(`✨ ${f.name}`);
  lines.push('');
  if (f.bulkOnly) lines.push('📦 Bulk purchase only');
  if (f.tiers.length === 1 && f.tiers[0].tier === 'retail') {
    lines.push(`💰 Price: ${tierRange(f.tiers[0])}`);
  } else if (f.tiers.length) {
    lines.push('💰 Prices (per piece):');
    const icon: Record<PriceTier, string> = { retail: '🛍️', wholesale: '📦', carton: '🗃️' };
    for (const t of f.tiers) {
      const minText = t.tier === 'retail'
        ? 'from 1 piece'
        : `minimum ${t.moq} pieces${t.tier === 'wholesale' && f.moqScope === 'category' ? (f.categoryName ? `, mix across ${f.categoryName}` : ', mix across the category') : ''}`;
      lines.push(`${icon[t.tier]} ${t.label}: ${tierRange(t)} (${minText})`);
    }
    if (f.tiers.length > 1) lines.push('Prices update automatically in your cart as your quantity grows.');
  }
  if (f.tiers.some((t) => t.min !== t.max)) lines.push('Price depends on the size you choose.');
  if (f.colors.length) lines.push(`🎨 Colours: ${f.colors.map((c) => c.name).join(', ')}`);
  if (f.sizes.length) lines.push(`📏 Sizes: ${f.sizes.join(', ')}`);
  const desc = (settings?.texts.descriptionBody ?? f.description).replace(/\s+/g, ' ').trim();
  if (desc) {
    lines.push('');
    lines.push(desc.length > 400 ? `${desc.slice(0, 397).replace(/\s+\S*$/, '')}…` : desc);
  }
  lines.push('');
  lines.push('🛒 How to order:');
  lines.push(`1. Visit ${displayHost()} and search for "${f.name}"`);
  lines.push('2. Pay the item price to place your preorder');
  lines.push('3. Pay the exact shipping cost when your order arrives in Nigeria');
  lines.push('');
  lines.push(`🔗 ${f.url}`);
  lines.push('');
  const tags = ['#DaintyImport', '#ChinaPreorder', '#PreorderNigeria', '#ShopFromChina', '#NigeriaShopping'];
  const extra = [f.categoryName ? tag(f.categoryName) : null, ...f.name.split(/\s+/).slice(0, 4).map((w) => (w.length >= 4 ? tag(w) : null))];
  for (const t of extra) if (t && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
  lines.push(tags.slice(0, 12).join(' '));
  return lines.join('\n');
}

// ---------- Drawing ----------

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImg(src: string, cors: boolean): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Loads a product photo so it can be drawn onto a canvas (same-origin copy first, to avoid cross-site blocks). */
export function loadPhoto(url: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  const cached = imageCache.get(url);
  if (cached) return cached;
  const isSupabase = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\//i.test(url);
  const p = (async () => {
    if (url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) return loadImg(url, false);
    if (isSupabase) {
      const viaSite = await loadImg(`/_next/image?url=${encodeURIComponent(url)}&w=1080&q=75`, false);
      if (viaSite) return viaSite;
    }
    return loadImg(url, true);
  })();
  imageCache.set(url, p);
  p.then((img) => { if (!img) imageCache.delete(url); });
  return p;
}

export function forgetPhoto(url: string) {
  imageCache.delete(url);
}

let fontFamily = '"Geist", "Helvetica Neue", Arial, sans-serif';
export function setSlideFont(family: string) {
  if (family) fontFamily = `${family}, "Helvetica Neue", Arial, sans-serif`;
}
const font = (weight: number, size: number) => `${weight} ${size}px ${fontFamily}`;

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width <= maxW) line = test;
      else {
        if (line) out.push(line);
        // Break very long single words.
        let word = w;
        while (ctx.measureText(word).width > maxW && word.length > 1) {
          let cut = word.length - 1;
          while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > maxW) cut--;
          out.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function clampLines(ctx: CanvasRenderingContext2D, lines: string[], max: number, maxW: number) {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
  kept[max - 1] = `${last.replace(/\s+\S*$/, '') || last}…`;
  return kept;
}

/** Draws text that shrinks to fit; returns the y after the block. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, opts: { weight: number; size: number; min: number; maxLines: number; color: string; lineGap?: number; align?: CanvasTextAlign }) {
  let size = opts.size;
  let lines: string[] = [];
  for (; size >= opts.min; size -= 2) {
    ctx.font = font(opts.weight, size);
    lines = wrap(ctx, text, maxW);
    if (lines.length <= opts.maxLines) break;
  }
  size = Math.max(size, opts.min);
  ctx.font = font(opts.weight, size);
  lines = clampLines(ctx, wrap(ctx, text, maxW), opts.maxLines, maxW);
  ctx.fillStyle = opts.color;
  ctx.textBaseline = 'top';
  ctx.textAlign = opts.align || 'left';
  const lh = Math.round(size * (opts.lineGap ?? 1.18));
  const ax = opts.align === 'center' ? x + maxW / 2 : x;
  lines.forEach((l, i) => ctx.fillText(l, ax, y + i * lh));
  ctx.textAlign = 'left';
  return y + lines.length * lh;
}

function drawContain(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, w: number, h: number, pad = 0) {
  if (!img) {
    ctx.fillStyle = '#efebe5';
    ctx.fillRect(x, y, w, h);
    return;
  }
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const s = Math.min((w - pad * 2) / iw, (h - pad * 2) / ih);
  const dw = iw * s;
  const dh = ih * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function photoCard(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, w: number, h: number, r = 28, pad = 24) {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = SOFT;
  ctx.fill();
  ctx.clip();
  drawContain(ctx, img, x, y, w, h, pad);
  ctx.restore();
}

async function logo(white: boolean): Promise<HTMLCanvasElement | HTMLImageElement | null> {
  const img = await loadPhoto('/logo-transparent.png');
  if (!img || !white) return img;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext('2d') as CanvasRenderingContext2D;
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

async function frame(ctx: CanvasRenderingContext2D, index: number, total: number, dark = false) {
  ctx.fillStyle = dark ? BRAND_ORANGE : '#ffffff';
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
  const l = await logo(dark);
  if (l) {
    const h = 92;
    const w = (l.width / l.height) * h;
    ctx.drawImage(l, 58, 36, w, h);
  }
  ctx.font = font(700, 22);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillStyle = dark ? 'rgba(255,255,255,0.9)' : MUTED;
  ctx.fillText('SOURCED FROM CHINA · PREORDER', SLIDE_W - 64, 84);
  ctx.textAlign = 'left';

  // Footer
  ctx.fillStyle = dark ? 'rgba(255,255,255,0.35)' : LINE;
  ctx.fillRect(64, SLIDE_H - 96, SLIDE_W - 128, 2);
  ctx.font = font(600, 24);
  ctx.fillStyle = dark ? '#ffffff' : INK;
  ctx.textBaseline = 'middle';
  ctx.fillText(displayHost(), 64, SLIDE_H - 50);
  if (total > 1) {
    ctx.textAlign = 'right';
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.85)' : MUTED;
    ctx.fillText(`${index + 1} / ${total}`, SLIDE_W - 64, SLIDE_H - 50);
    ctx.textAlign = 'left';
  }
}

function heading(ctx: CanvasRenderingContext2D, title: string, sub: string | null, y = 170) {
  ctx.fillStyle = BRAND_ORANGE;
  rr(ctx, 64, y, 64, 8, 4);
  ctx.fill();
  const after = fitText(ctx, title, 64, y + 28, SLIDE_W - 128, { weight: 800, size: 64, min: 44, maxLines: 2, color: INK, lineGap: 1.08 });
  if (sub) {
    ctx.font = font(500, 30);
    ctx.fillStyle = MUTED;
    ctx.textBaseline = 'top';
    ctx.fillText(sub, 64, after + 12);
    return after + 60;
  }
  return after + 20;
}

let cssColorProbe: CanvasRenderingContext2D | null = null;
/** Returns a CSS colour only when the colour name is a real, recognisable colour (e.g. "Light Blue"). */
export function swatchFor(name: string): string | null {
  if (typeof document === 'undefined') return null;
  if (!cssColorProbe) cssColorProbe = document.createElement('canvas').getContext('2d');
  const ctx = cssColorProbe;
  if (!ctx) return null;
  const candidates = [name, name.replace(/\s+/g, ''), name.split(/\s+/).pop() || ''];
  for (const c of candidates) {
    const key = c.trim().toLowerCase();
    if (!key || !/^[a-z]+$/.test(key)) continue;
    ctx.fillStyle = '#010203';
    ctx.fillStyle = key;
    const v = String(ctx.fillStyle);
    if (v !== '#010203') return v;
  }
  return null;
}

/** Row of price cards: label, price per piece and MOQ for each price level. */
function drawTierCards(ctx: CanvasRenderingContext2D, f: ProductFacts, x: number, y: number, w: number, h: number) {
  const n = Math.max(1, f.tiers.length);
  const g = 18;
  const cw = (w - g * (n - 1)) / n;
  f.tiers.forEach((tr, i) => {
    const cx = x + i * (cw + g);
    const first = i === 0;
    rr(ctx, cx, y, cw, h, 22);
    ctx.fillStyle = first ? BRAND_ORANGE : SOFT;
    ctx.fill();
    if (!first) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = LINE;
      ctx.stroke();
    }
    const pad = 22;
    const maxW = cw - pad * 2;
    ctx.textBaseline = 'top';
    ctx.font = font(800, 22);
    ctx.fillStyle = first ? 'rgba(255,255,255,0.92)' : '#b86200';
    ctx.fillText(tr.label.toUpperCase(), cx + pad, y + 16);
    let size = n === 1 ? 46 : n === 2 ? 42 : 38;
    const price = tierPrice(tr);
    ctx.font = font(800, size);
    while (size > 24 && ctx.measureText(price).width > maxW) { size -= 2; ctx.font = font(800, size); }
    ctx.fillStyle = first ? '#fff' : INK;
    ctx.fillText(price, cx + pad, y + 44);
    ctx.font = font(600, 21);
    ctx.fillStyle = first ? 'rgba(255,255,255,0.92)' : MUTED;
    let note = tr.note;
    while (note.length > 1 && ctx.measureText(note).width > maxW) note = note.slice(0, -1);
    ctx.fillText(note === tr.note ? note : `${note}…`, cx + pad, y + h - 32);
  });
}

export type RenderInput = { facts: ProductFacts; settings: CarouselSettings; key: SlideKey; index: number; total: number };

export async function renderSlide({ facts: f, settings: s, key, index, total }: RenderInput): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = SLIDE_W;
  canvas.height = SLIDE_H;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.imageSmoothingQuality = 'high';
  const t = s.texts;

  if (key === 'intro') {
    await frame(ctx, index, total);
    const multiTier = f.tiers.length > 1 || f.bulkOnly;
    // Leave room under the title for the price cards when there is more than one price level.
    const photoH = multiTier ? 716 : 760;
    const img = await loadPhoto(s.mainImage || f.images[0] || '');
    if (img) photoCard(ctx, img, 64, 160, SLIDE_W - 128, photoH, 36, 36);
    else {
      // No product photo on record: show the brand mark instead of a made-up picture.
      ctx.save();
      rr(ctx, 64, 160, SLIDE_W - 128, photoH, 36);
      ctx.fillStyle = SOFT;
      ctx.fill();
      ctx.restore();
      const l = await logo(false);
      if (l) {
        const w = 520;
        const h = (l.height / l.width) * w;
        ctx.drawImage(l, (SLIDE_W - w) / 2, 160 + (photoH - h) / 2, w, h);
      }
    }
    // Preorder tag
    ctx.font = font(800, 24);
    const tagText = 'CHINA PREORDER';
    const tw = ctx.measureText(tagText).width + 40;
    rr(ctx, 96, 192, tw, 52, 26);
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, 116, 219);
    if (f.bulkOnly) {
      const bulkText = 'BULK PURCHASE ONLY';
      const bw = ctx.measureText(bulkText).width + 40;
      rr(ctx, 96 + tw + 14, 192, bw, 52, 26);
      ctx.fillStyle = INK;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(bulkText, 96 + tw + 34, 219);
    }

    let y = fitText(ctx, t.introTitle ?? f.name, 64, 160 + photoH + 36, SLIDE_W - 128, { weight: 800, size: 60, min: 40, maxLines: 2, color: INK, lineGap: 1.08 });
    const tagline = t.introTagline ?? (f.categoryName || '');
    if (tagline.trim()) {
      ctx.font = font(500, 28);
      ctx.fillStyle = MUTED;
      ctx.textBaseline = 'top';
      ctx.fillText(tagline.trim().slice(0, 60), 64, y + 6);
      y += 46;
    }
    y = Math.max(y + 18, multiTier ? 1060 : 1100);
    if (!multiTier) {
      ctx.font = font(800, 56);
      const only = f.tiers[0];
      const price = only ? tierPrice(only) : naira(f.retailPrice);
      const pw = ctx.measureText(price).width + 56;
      rr(ctx, 64, y, pw, 92, 22);
      ctx.fillStyle = BRAND_ORANGE;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(price, 92, y + 48);
    } else {
      drawTierCards(ctx, f, 64, Math.min(y, 1112), SLIDE_W - 128, 124);
    }
    return canvas;
  }

  if (key === 'photos') {
    await frame(ctx, index, total);
    const top = heading(ctx, t.photosTitle ?? 'A closer look', `${s.photoImages.length} real product ${s.photoImages.length === 1 ? 'photo' : 'photos'}`);
    const imgs = await Promise.all(s.photoImages.slice(0, 4).map(loadPhoto));
    const x = 64, w = SLIDE_W - 128, y = top + 10, h = SLIDE_H - 130 - y, g = 24;
    if (imgs.length === 1) photoCard(ctx, imgs[0], x, y, w, h);
    else if (imgs.length === 2) {
      const hh = (h - g) / 2;
      photoCard(ctx, imgs[0], x, y, w, hh);
      photoCard(ctx, imgs[1], x, y + hh + g, w, hh);
    } else if (imgs.length === 3) {
      const hh = (h - g) * 0.58;
      const ww = (w - g) / 2;
      photoCard(ctx, imgs[0], x, y, w, hh);
      photoCard(ctx, imgs[1], x, y + hh + g, ww, h - hh - g);
      photoCard(ctx, imgs[2], x + ww + g, y + hh + g, ww, h - hh - g);
    } else {
      const ww = (w - g) / 2, hh = (h - g) / 2;
      imgs.forEach((im, i) => photoCard(ctx, im, x + (i % 2) * (ww + g), y + Math.floor(i / 2) * (hh + g), ww, hh));
    }
    return canvas;
  }

  if (key === 'colors') {
    await frame(ctx, index, total);
    const n = f.colors.length;
    const top = heading(ctx, t.colorsTitle ?? 'Available colours', `${n} ${n === 1 ? 'option' : 'options'}`);
    const max = 12;
    const shown = f.colors.slice(0, n > max ? max - 1 : max);
    const more = n - shown.length;
    const cells = shown.length + (more > 0 ? 1 : 0);
    const cols = cells <= 2 ? cells : cells <= 4 ? 2 : 3;
    const rows = Math.ceil(cells / cols);
    const x0 = 64, w = SLIDE_W - 128, g = 22, y0 = top + 10, h = SLIDE_H - 130 - y0;
    const cw = (w - g * (cols - 1)) / cols;
    const ch = Math.min((h - g * (rows - 1)) / rows, cw * 1.25);
    const withImages = s.useColorImages && shown.some((c) => c.image);
    const imgs = withImages ? await Promise.all(shown.map((c) => (c.image ? loadPhoto(c.image) : Promise.resolve(null)))) : [];
    for (let i = 0; i < cells; i++) {
      const cx = x0 + (i % cols) * (cw + g);
      const cy = y0 + Math.floor(i / cols) * (ch + g);
      ctx.save();
      rr(ctx, cx, cy, cw, ch, 24);
      ctx.fillStyle = SOFT;
      ctx.fill();
      ctx.restore();
      if (i === shown.length) {
        ctx.font = font(800, 44);
        ctx.fillStyle = INK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${more} more`, cx + cw / 2, cy + ch / 2);
        ctx.textAlign = 'left';
        continue;
      }
      const c = shown[i];
      const labelH = Math.max(64, Math.min(84, ch * 0.22));
      const sw = swatchFor(c.name);
      if (withImages && imgs[i]) {
        ctx.save();
        rr(ctx, cx, cy, cw, ch - labelH, 24);
        ctx.clip();
        drawContain(ctx, imgs[i], cx, cy, cw, ch - labelH, 16);
        ctx.restore();
      } else if (sw) {
        const r = Math.min(cw, ch - labelH) * 0.3;
        ctx.beginPath();
        ctx.arc(cx + cw / 2, cy + (ch - labelH) / 2 + 8, r, 0, Math.PI * 2);
        ctx.fillStyle = sw;
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = LINE;
        ctx.stroke();
      }
      // label row
      const ly = withImages || sw ? cy + ch - labelH : cy + ch / 2 - labelH / 2;
      let lx = cx + 22;
      if (sw && withImages) {
        ctx.beginPath();
        ctx.arc(lx + 14, ly + labelH / 2, 14, 0, Math.PI * 2);
        ctx.fillStyle = sw;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = LINE;
        ctx.stroke();
        lx += 40;
      }
      const centered = !(withImages || sw);
      ctx.font = font(700, cols === 3 ? 28 : 32);
      ctx.fillStyle = INK;
      ctx.textBaseline = 'middle';
      const maxW = centered ? cw - 44 : cx + cw - 18 - lx;
      let label = c.name;
      while (label.length > 1 && ctx.measureText(label).width > maxW) label = label.slice(0, -1);
      if (label !== c.name) label = `${label.slice(0, -1)}…`;
      if (centered) {
        ctx.textAlign = 'center';
        ctx.fillText(label, cx + cw / 2, ly + labelH / 2);
        ctx.textAlign = 'left';
      } else ctx.fillText(label, lx, ly + labelH / 2);
    }
    return canvas;
  }

  if (key === 'specs') {
    await frame(ctx, index, total);
    let y = heading(ctx, t.specsTitle ?? 'Sizes & specifications', `${f.sizes.length} ${f.sizes.length === 1 ? 'size option' : 'size options'}`);
    // size chips
    ctx.font = font(700, 32);
    let x = 64;
    const chipH = 72;
    let chipRows = 0;
    const shownSizes: string[] = [];
    for (const sz of f.sizes) {
      const w = Math.min(ctx.measureText(sz).width + 52, SLIDE_W - 128);
      if (x + w > SLIDE_W - 64) { x = 64; y += chipH + 16; chipRows++; }
      if (chipRows >= 6) break;
      rr(ctx, x, y, w, chipH, 18);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.textBaseline = 'middle';
      let label = sz;
      while (label.length > 1 && ctx.measureText(label).width > w - 52) label = label.slice(0, -1);
      ctx.fillText(label === sz ? sz : `${label}…`, x + 26, y + chipH / 2 + 1);
      shownSizes.push(sz);
      x += w + 16;
    }
    if (shownSizes.length < f.sizes.length) {
      ctx.font = font(600, 28);
      ctx.fillStyle = MUTED;
      ctx.fillText(`+${f.sizes.length - shownSizes.length} more on the website`, 64, y + chipH + 40);
      y += 50;
    }
    y += chipH + 56;

    const rowsData: [string, string][] = [];
    if (f.colors.length) rowsData.push(['Colours', `${f.colors.length} ${f.colors.length === 1 ? 'option' : 'options'}`]);
    if (f.colors.length && f.sizes.length > 1) rowsData.push(['Variations', `${f.colors.length} colours × ${f.sizes.length} sizes`]);
    if (f.categoryName) rowsData.push(['Category', f.categoryName]);
    if (f.bulkOnly) rowsData.push(['Purchase type', 'Bulk purchase only']);
    for (const tr of f.tiers) {
      if (tr.tier === 'retail' && f.tiers.length === 1) continue;
      rowsData.push([tr.label, tr.tier === 'retail' ? tierPrice(tr) : `${tierPrice(tr)} · ${tr.note.replace(/ \(mix in .*\)$/, ' (mix)')}`]);
    }
    const ship = [f.shipping.air ? 'Air' : null, f.shipping.sea ? 'Sea' : null].filter(Boolean).join(' or ');
    if (ship) rowsData.push(['Shipping from China', `${ship} cargo`]);
    const rowH = 84;
    const room = Math.floor((SLIDE_H - 140 - y) / rowH);
    rowsData.slice(0, Math.max(0, room)).forEach(([k, v], i) => {
      const ry = y + i * rowH;
      ctx.fillStyle = i % 2 === 0 ? SOFT : '#fff';
      rr(ctx, 64, ry, SLIDE_W - 128, rowH - 8, 16);
      ctx.fill();
      ctx.textBaseline = 'middle';
      ctx.font = font(500, 28);
      ctx.fillStyle = MUTED;
      ctx.fillText(k, 92, ry + (rowH - 8) / 2);
      ctx.font = font(700, 30);
      ctx.fillStyle = INK;
      ctx.textAlign = 'right';
      let val = v;
      while (val.length > 1 && ctx.measureText(val).width > 560) val = val.slice(0, -1);
      ctx.fillText(val === v ? v : `${val}…`, SLIDE_W - 92, ry + (rowH - 8) / 2);
      ctx.textAlign = 'left';
    });
    return canvas;
  }

  if (key === 'description') {
    await frame(ctx, index, total);
    const top = heading(ctx, t.descriptionTitle ?? 'About this product', null);
    const body = (t.descriptionBody ?? f.description).trim();
    const bulletLines = body.split(/\n|•/).map((l) => l.replace(/^[-*\s]+/, '').trim()).filter(Boolean);
    const useBullets = bulletLines.length >= 2;
    const x = 64, maxW = SLIDE_W - 128, bottom = SLIDE_H - 140;
    let size = 54;
    for (; size >= 26; size -= 2) {
      ctx.font = font(500, size);
      const lh = size * 1.4;
      const needed = useBullets
        ? bulletLines.reduce((sum, l) => sum + wrap(ctx, l, maxW - 56).length * lh + size * 0.6, 0)
        : wrap(ctx, body, maxW).length * lh;
      if (top + 20 + needed <= bottom) break;
    }
    size = Math.max(size, 26);
    ctx.font = font(500, size);
    const lh = Math.round(size * 1.4);
    ctx.textBaseline = 'top';
    let y = top + 20;
    if (useBullets) {
      for (const l of bulletLines) {
        const lines = wrap(ctx, l, maxW - 56);
        if (y + lh > bottom) break;
        ctx.fillStyle = BRAND_ORANGE;
        ctx.beginPath();
        ctx.arc(x + 12, y + size * 0.62, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = INK;
        for (const line of lines) {
          if (y + lh > bottom) { ctx.fillText('…', x + 56, y); break; }
          ctx.fillText(line, x + 56, y);
          y += lh;
        }
        y += size * 0.6;
      }
    } else {
      const lines = clampLines(ctx, wrap(ctx, body, maxW), Math.floor((bottom - y) / lh), maxW);
      ctx.fillStyle = INK;
      lines.forEach((l, i) => ctx.fillText(l, x, y + i * lh));
    }
    return canvas;
  }

  // Ordering information
  await frame(ctx, index, total, true);
  fitText(ctx, t.orderTitle ?? 'How to order', 64, 190, SLIDE_W - 128, { weight: 800, size: 84, min: 56, maxLines: 2, color: '#fff', lineGap: 1.05 });
  // Price card
  const cardY = 330;
  const multi = f.tiers.length > 1 || f.bulkOnly;
  const rowH = 76;
  const cardH = multi ? 104 + f.tiers.length * rowH : 220;
  rr(ctx, 64, cardY, SLIDE_W - 128, cardH, 32);
  ctx.fillStyle = '#fff';
  ctx.fill();
  fitText(ctx, f.name, 104, cardY + 36, SLIDE_W - 208, { weight: 700, size: 34, min: 26, maxLines: 1, color: MUTED });
  if (!multi) {
    ctx.font = font(800, 88);
    ctx.fillStyle = INK;
    ctx.textBaseline = 'alphabetic';
    const only = f.tiers[0];
    ctx.fillText(only ? tierPrice(only) : naira(f.retailPrice), 104, cardY + 172);
  } else {
    f.tiers.forEach((tr, i) => {
      const ry = cardY + 92 + i * rowH;
      if (i > 0) {
        ctx.fillStyle = LINE;
        ctx.fillRect(104, ry, SLIDE_W - 208, 2);
      }
      const mid = ry + rowH / 2 + 2;
      ctx.textBaseline = 'middle';
      ctx.font = font(800, 32);
      ctx.fillStyle = tr.tier === 'retail' ? INK : '#b86200';
      ctx.fillText(tr.label, 104, mid - 14);
      ctx.font = font(500, 22);
      ctx.fillStyle = MUTED;
      let note = tr.note;
      while (note.length > 1 && ctx.measureText(note).width > 430) note = note.slice(0, -1);
      ctx.fillText(note === tr.note ? note : `${note}…`, 104, mid + 20);
      ctx.font = font(800, tr.min !== tr.max ? 40 : 46);
      ctx.fillStyle = INK;
      ctx.textAlign = 'right';
      ctx.fillText(tierPrice(tr), SLIDE_W - 104, mid);
      ctx.textAlign = 'left';
    });
  }
  const steps = [
    `Visit ${displayHost()}`,
    `Search for "${f.name.length > 40 ? `${f.name.slice(0, 38)}…` : f.name}"`,
    'Pay the item price to place your preorder',
    'Pay the exact shipping cost when it arrives in Nigeria',
  ];
  let y = cardY + cardH + 60;
  const stepGap = multi && f.tiers.length >= 3 ? 18 : 34;
  steps.forEach((step, i) => {
    ctx.beginPath();
    ctx.arc(104, y + 30, 30, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.font = font(800, 30);
    ctx.fillStyle = BRAND_ORANGE;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), 104, y + 31);
    ctx.textAlign = 'left';
    const after = fitText(ctx, step, 160, y + 8, SLIDE_W - 224, { weight: 700, size: 36, min: 28, maxLines: 2, color: '#fff', lineGap: 1.15 });
    y = Math.max(after, y + 60) + stepGap;
  });
  // URL pill
  ctx.font = font(800, 38);
  const host = displayHost();
  const uw = Math.min(ctx.measureText(host).width + 80, SLIDE_W - 128);
  const uy = SLIDE_H - 220;
  rr(ctx, (SLIDE_W - uw) / 2, uy, uw, 84, 42);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(host, SLIDE_W / 2, uy + 44);
  ctx.textAlign = 'left';
  return canvas;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the slide image.'))), 'image/jpeg', quality);
  });
}
