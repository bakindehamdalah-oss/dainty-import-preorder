// Optional "Material used" for a product (e.g. "Stainless steel", "100% cotton").
// Stored as hidden metadata in the product description, like the other product tags,
// so no database change is needed:
//
//   <!--dainty_material:"Stainless steel"-->

const MATERIAL_RE = /<!--dainty_material:([\s\S]*?)-->/;
export const MAX_MATERIAL_LENGTH = 120;

/** The product's material, or '' when none was entered. */
export function getMaterial(product: { description?: string | null } | null | undefined): string {
  const m = product?.description?.match(MATERIAL_RE);
  if (!m) return '';
  try {
    const v = JSON.parse(m[1]);
    return typeof v === 'string' ? v.trim().slice(0, MAX_MATERIAL_LENGTH) : '';
  } catch {
    return '';
  }
}

/** Hidden tag to append to the description. Returns '' when no material is entered. */
export function buildMaterialMetaTag(material: string | undefined | null): string {
  const v = (material || '').replace(/\s+/g, ' ').trim().slice(0, MAX_MATERIAL_LENGTH);
  if (!v) return '';
  // "--" would end the HTML comment early; JSON-escape the second dash.
  return `<!--dainty_material:${JSON.stringify(v).replace(/--/g, '-\\u002d')}-->`;
}
