// Optional size chart for a product: a picture (e.g. the supplier's chart), a typed table, or both.
// Stored as hidden metadata in the product description, like the other product tags,
// so no database change is needed:
//
//   <!--dainty_size_chart:{"i":"https://.../chart.jpg","c":["Size","Bust (cm)"],"r":[["S","84"]],"n":"Measured flat"}-->

export type SizeChart = { image: string | null; columns: string[]; rows: string[][]; note: string };

const CHART_RE = /<!--dainty_size_chart:([\s\S]*?)-->/;
export const MAX_CHART_COLUMNS = 8;
export const MAX_CHART_ROWS = 30;

const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');

/** The product's size chart, or null when it has none. */
export function getSizeChart(product: { description?: string | null } | null | undefined): SizeChart | null {
  const m = product?.description?.match(CHART_RE);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[1]);
    if (!raw || typeof raw !== 'object') return null;
    const image = str(raw.i, 1000) || null;
    const columns = Array.isArray(raw.c) ? raw.c.map((c: unknown) => str(c)).slice(0, MAX_CHART_COLUMNS) : [];
    const rows: string[][] = Array.isArray(raw.r)
      ? raw.r
          .filter((r: unknown) => Array.isArray(r))
          .map((r: unknown[]) => columns.map((_: string, i: number) => str(r[i])))
          .filter((r: string[]) => r.some((cell) => cell !== ''))
          .slice(0, MAX_CHART_ROWS)
      : [];
    const note = str(raw.n, 300);
    const hasTable = columns.length > 0 && rows.length > 0;
    if (!image && !hasTable) return null;
    return { image, columns: hasTable ? columns : [], rows: hasTable ? rows : [], note };
  } catch {
    return null;
  }
}

/** Editable form used in the admin. */
export type SizeChartDraft = { image: string; columns: string[]; rows: string[][]; note: string };

export const DEFAULT_CHART_COLUMNS = ['Size', 'Bust (cm)', 'Length (cm)'];

export function emptySizeChartDraft(): SizeChartDraft {
  return { image: '', columns: [], rows: [], note: '' };
}

export function sizeChartToDraft(chart: SizeChart | null): SizeChartDraft {
  if (!chart) return emptySizeChartDraft();
  return { image: chart.image || '', columns: [...chart.columns], rows: chart.rows.map((r) => [...r]), note: chart.note };
}

export function hasSizeChartDraft(d: SizeChartDraft | undefined | null): boolean {
  return Boolean(d && (d.image.trim() || (d.columns.length > 0 && d.rows.some((r) => r.some((c) => c.trim())))));
}

/** Hidden tag to append to the description. Returns '' when there is no chart. */
export function buildSizeChartMetaTag(d: SizeChartDraft | undefined | null): string {
  if (!d) return '';
  const image = d.image.trim();
  // Drop columns that are completely empty (no heading and no values)
  const keep = d.columns
    .map((c, i) => ({ c: c.trim().slice(0, 60), i }))
    .filter((x) => x.c !== '' || d.rows.some((r) => (r[x.i] || '').trim() !== ''));
  const columns = keep.map((x) => x.c).slice(0, MAX_CHART_COLUMNS);
  const rows = d.rows
    .map((r) => keep.map((x) => (r[x.i] || '').trim().slice(0, 60)))
    .filter((r) => r.some((c) => c !== ''))
    .slice(0, MAX_CHART_ROWS);
  const hasTable = columns.length > 0 && rows.length > 0;
  if (!image && !hasTable) return '';
  const note = d.note.trim().slice(0, 300);
  const data = { ...(image ? { i: image } : {}), ...(hasTable ? { c: columns, r: rows } : {}), ...(note ? { n: note } : {}) };
  // "--" would end the HTML comment early; JSON-escape the second dash.
  return `<!--dainty_size_chart:${JSON.stringify(data).replace(/--/g, '-\\u002d')}-->`;
}
