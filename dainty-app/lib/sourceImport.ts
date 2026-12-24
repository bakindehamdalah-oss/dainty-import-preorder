// "Send to Dainty" import: a bookmark the admin taps while viewing a supplier product page
// (1688 first; other sites best effort). It runs in the admin's own browser, reads the photos,
// title, options and source price from the page, and opens the admin Add Product screen with them.
// Nothing is saved until the admin reviews the draft and publishes it as usual.

export type SourceImportPayload = {
  v: 1;
  src: string; // supplier page link, shown to staff only, never saved to the product
  site: string;
  title: string;
  images: string[];
  colors: string[];
  sizes: string[];
  prices: { from: number; price: string }[];
  currency: string;
};

export const IMPORT_HASH_KEY = 'dainty-import';
export const IMPORT_STORAGE_KEY = 'dainty_admin_source_import';

// Runs on the supplier page. Kept ES5-style so it works as a bookmarklet in Safari and Chrome on phones.
function extractor(adminUrl: string) {
  /* eslint-disable */
  var w: any = window;
  var out: any = { v: 1, src: location.href.split('#')[0], site: location.hostname, title: '', images: [], colors: [], sizes: [], prices: [], currency: 'CNY' };
  function clean(u: any) {
    if (!u || typeof u !== 'string') return '';
    u = u.trim();
    if (u.indexOf('//') === 0) u = 'https:' + u;
    if (u.indexOf('http') !== 0) return '';
    u = u.replace(/(\.(jpe?g|png|webp))_[^/]*$/i, '$1').replace(/\?.*$/, function (q: string) { return /pddpic|yangkeduo/.test(u) ? '' : q; });
    return u;
  }
  function addImg(u: any) {
    var c = clean(u);
    if (c && out.images.indexOf(c) < 0 && !/\.svg$|\.gif$|-tps-\d+-\d+/i.test(c)) out.images.push(c);
  }
  function find(obj: any, key: string, depth: number): any {
    if (!obj || typeof obj !== 'object' || depth > 9) return null;
    if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
    for (var k in obj) {
      try { var r = find(obj[k], key, depth + 1); if (r) return r; } catch (e) {}
    }
    return null;
  }
  function addOpt(name: string, values: string[]) {
    var isColor = /colou?r|颜色|色|款式|style|pattern|图案/i.test(name || '');
    var list = isColor ? out.colors : out.sizes;
    for (var i = 0; i < values.length; i++) { var v = String(values[i] || '').trim(); if (v && list.indexOf(v) < 0) list.push(v); }
  }
  try {
    var data = w.context && w.context.result && w.context.result.data;
    var roots = [data, w.__INIT_DATA, w.__INIT_DATA__, w.__STORE_DATA, w.rawData, w.__GLOBAL_DATA];
    for (var r = 0; r < roots.length; r++) {
      var root = roots[r];
      if (!root) continue;
      var gallery = find(root, 'offerImgList', 0) || find(root, 'topGallery', 0) || find(root, 'imageList', 0) || find(root, 'images', 0);
      if (gallery && gallery.length) for (var g = 0; g < gallery.length; g++) addImg(typeof gallery[g] === 'string' ? gallery[g] : (gallery[g].url || gallery[g].imageUrl || gallery[g].fullPathImageURI));
      if (!out.title) out.title = find(root, 'subject', 0) || find(root, 'goodsName', 0) || '';
      var props = find(root, 'skuProps', 0);
      if (props && props.length) for (var p = 0; p < props.length; p++) {
        var vals: string[] = [];
        var pv = props[p].value || props[p].values || [];
        for (var q = 0; q < pv.length; q++) { vals.push(pv[q].name || pv[q].value || ''); if (pv[q].imageUrl) addImg(pv[q].imageUrl); }
        addOpt(props[p].prop || props[p].name || '', vals);
      }
      var skus = !props && find(root, 'skus', 0);
      if (skus && skus.length) for (var s = 0; s < skus.length; s++) {
        var specs = skus[s].specs || [];
        for (var t = 0; t < specs.length; t++) addOpt(specs[t].spec_key || '', [specs[t].spec_value || '']);
        if (skus[s].thumbUrl) addImg(skus[s].thumbUrl);
      }
      var pm = find(root, 'currentPrices', 0);
      if (pm && pm.length && !out.prices.length) for (var m = 0; m < pm.length; m++) out.prices.push({ from: Number(pm[m].beginAmount) || 1, price: String(pm[m].price) });
    }
  } catch (e) {}
  if (!out.title) {
    var h1 = document.querySelector('h1');
    var og = document.querySelector('meta[property="og:title"]') as any;
    out.title = (h1 && h1.textContent) || (og && og.content) || document.title || '';
  }
  out.title = String(out.title).replace(/\s*-\s*阿里巴巴\s*$/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (out.images.length < 2) {
    var imgs = document.images;
    for (var i = 0; i < imgs.length; i++) {
      var im = imgs[i] as any;
      if ((im.naturalWidth || 0) >= 300 && (im.naturalHeight || 0) >= 300) addImg(im.currentSrc || im.src || im.getAttribute('data-src'));
    }
  }
  out.images = out.images.slice(0, 40);
  out.colors = out.colors.slice(0, 60);
  out.sizes = out.sizes.slice(0, 60);
  if (!out.images.length) { alert('Send to Dainty could not find product photos on this page. Wait for the page to finish loading and try again.'); return; }
  var json = JSON.stringify(out);
  var b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  var target = adminUrl + '#dainty-import=' + b64;
  var win = window.open(target, '_blank');
  if (!win) location.href = target;
  /* eslint-enable */
}

export function buildBookmarklet(origin: string): string {
  const adminUrl = `${origin.replace(/\/$/, '')}/admin?tab=upload`;
  const body = `(${extractor.toString()})(${JSON.stringify(adminUrl)})`;
  return `javascript:${encodeURIComponent(body.replace(/\s*\n\s*/g, ' '))}`;
}

export function decodeImportPayload(encoded: string): SourceImportPayload | null {
  try {
    const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '==='.slice((b64.length + 3) % 4);
    const json = decodeURIComponent(escape(atob(padded)));
    const raw = JSON.parse(json);
    if (!raw || typeof raw !== 'object') return null;
    const strList = (v: unknown, max: number) =>
      (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, max);
    const images = strList(raw.images, 40).filter((u) => /^https:\/\//i.test(u));
    if (images.length === 0) return null;
    return {
      v: 1,
      src: typeof raw.src === 'string' && /^https?:\/\//i.test(raw.src) ? raw.src.slice(0, 500) : '',
      site: typeof raw.site === 'string' ? raw.site.slice(0, 100) : '',
      title: typeof raw.title === 'string' ? raw.title.slice(0, 200) : '',
      images,
      colors: strList(raw.colors, 60),
      sizes: strList(raw.sizes, 60),
      prices: (Array.isArray(raw.prices) ? raw.prices : [])
        .filter((p: { from?: unknown; price?: unknown }) => p && p.price != null)
        .slice(0, 6)
        .map((p: { from?: unknown; price?: unknown }) => ({ from: Number(p.from) || 1, price: String(p.price).slice(0, 20) })),
      currency: 'CNY',
    };
  } catch {
    return null;
  }
}

export function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

// Free, best-effort title translation from the admin's browser. Falls back to the original title.
export async function translateToEnglish(text: string): Promise<string | null> {
  if (!text || !hasChinese(text)) return null;
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(text)}`,
    );
    if (!res.ok) return null;
    const data = await res.json();
    const parts = Array.isArray(data?.[0]) ? data[0].map((s: unknown[]) => (typeof s?.[0] === 'string' ? s[0] : '')).join('') : '';
    return parts.trim() || null;
  } catch {
    return null;
  }
}
