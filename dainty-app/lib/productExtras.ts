// Optional extras for a product (e.g. pillowcases with a blanket, a box with a watch).
// Stored as hidden metadata in the product description, like the other pricing tags,
// so no database change is needed:
//
//   <!--dainty_extras:[{"id":"x1a2","n":"Gift box","p":2500,"i":"https://.../box.jpg"}]-->
//
// In the cart an extra is its own line with its own quantity. Its id is
// "<productId>::extra::<extraId>" so it never clashes with a real product.

export type ProductExtra = { id: string; name: string; price: number; image: string | null };

const EXTRAS_RE = /<!--dainty_extras:([\s\S]*?)-->/;
export const EXTRA_ID_SEP = '::extra::';

export function getProductExtras(product: { description?: string | null } | null | undefined): ProductExtra[] {
  const d = product?.description;
  if (!d) return [];
  const m = d.match(EXTRAS_RE);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]);
    if (!Array.isArray(parsed)) return [];
    const out: ProductExtra[] = [];
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object') continue;
      const id = String(raw.id || '').trim();
      const name = String(raw.n || '').trim();
      const price = Number(raw.p);
      if (!id || !name || !Number.isFinite(price) || price <= 0) continue;
      if (out.some((e) => e.id === id)) continue;
      const image = typeof raw.i === 'string' && raw.i.trim() ? raw.i.trim() : null;
      out.push({ id, name, price, image });
    }
    return out;
  } catch {
    return [];
  }
}

export function newExtraId(): string {
  return `x${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Editable form rows used in the admin. */
export type ExtraDraft = { id: string; name: string; price: string; image: string };

export function extrasToDrafts(extras: ProductExtra[]): ExtraDraft[] {
  return extras.map((e) => ({ id: e.id, name: e.name, price: String(e.price), image: e.image || '' }));
}

/** Rows that are half filled in (name without price or price without name). */
export function incompleteExtra(drafts: ExtraDraft[] | undefined): ExtraDraft | null {
  for (const d of drafts || []) {
    const hasName = d.name.trim() !== '';
    const priceOk = Number(d.price) > 0;
    const anything = hasName || d.price.trim() !== '' || d.image.trim() !== '';
    if (anything && !(hasName && priceOk)) return d;
  }
  return null;
}

/** Hidden tag to append to the description. Returns '' when there are no complete extras. */
export function buildExtrasMetaTag(drafts: ExtraDraft[] | undefined): string {
  const clean: { id: string; n: string; p: number; i?: string }[] = [];
  for (const d of drafts || []) {
    const n = d.name.trim().slice(0, 80);
    const p = Number(d.price);
    if (!n || !Number.isFinite(p) || p <= 0) continue;
    const id = d.id.trim() || newExtraId();
    if (clean.some((c) => c.id === id)) continue;
    clean.push({ id, n, p, ...(d.image.trim() ? { i: d.image.trim() } : {}) });
  }
  if (clean.length === 0) return '';
  // "--" would end the HTML comment early; JSON-escape the second dash.
  return `<!--dainty_extras:${JSON.stringify(clean).replace(/--/g, '-\\u002d')}-->`;
}

export function extraLineId(productId: string, extraId: string): string {
  return `${productId}${EXTRA_ID_SEP}${extraId}`;
}

export function parseExtraLineId(id: string | null | undefined): { productId: string; extraId: string } | null {
  if (!id) return null;
  const at = id.indexOf(EXTRA_ID_SEP);
  if (at <= 0) return null;
  return { productId: id.slice(0, at), extraId: id.slice(at + EXTRA_ID_SEP.length) };
}

export function isExtraLineId(id: string | null | undefined): boolean {
  return parseExtraLineId(id) !== null;
}
