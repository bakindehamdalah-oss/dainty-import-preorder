// Optional customer-facing name for a product, e.g. "Pink Butterfly iPhone Case" for "PC 0000 1".
// The product's own name/title (the product code) is kept unchanged for internal identification,
// cart lines and orders. Stored as hidden metadata in the description, like Material used,
// so no database change is needed:
//
//   <!--dainty_display_name:"Pink Butterfly iPhone Case"-->

const DISPLAY_NAME_RE = /<!--dainty_display_name:([\s\S]*?)-->/;
export const MAX_DISPLAY_NAME_LENGTH = 80;

/** The customer-facing name, or '' when none was entered. */
export function getDisplayName(product: { description?: string | null } | null | undefined): string {
  const m = product?.description?.match(DISPLAY_NAME_RE);
  if (!m) return '';
  try {
    const v = JSON.parse(m[1]);
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME_LENGTH) : '';
  } catch {
    return '';
  }
}

/** Hidden tag to append to the description. Returns '' when no name is entered. */
export function buildDisplayNameMetaTag(name: string | undefined | null): string {
  const v = (name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
  if (!v) return '';
  return `<!--dainty_display_name:${JSON.stringify(v).replace(/--/g, '-\\u002d')}-->`;
}
