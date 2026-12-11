'use client';

import { useState } from 'react';
import { ImagePlus, Plus, Ruler, Trash2, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { compressImageFiles } from '../../lib/imageCompressor';
import {
  DEFAULT_CHART_COLUMNS,
  hasSizeChartDraft,
  MAX_CHART_COLUMNS,
  MAX_CHART_ROWS,
  SizeChartDraft,
} from '../../lib/sizeChart';

const BUCKETS = ['product images', 'productimages', 'product-images'];

async function uploadChartPhoto(file: File): Promise<string | null> {
  const [optimized] = await compressImageFiles([file]);
  const f = optimized || file;
  const cleanName = f.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const filePath = `size-charts/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${cleanName}`;
  for (const bucket of BUCKETS) {
    try {
      const { error } = await supabase.storage.from(bucket).upload(filePath, f, { cacheControl: '31536000, immutable', upsert: true });
      if (!error) {
        const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
        if (data?.publicUrl) return data.publicUrl;
      }
    } catch {}
  }
  return null;
}

function splitSizes(sizes: string | undefined): string[] {
  const out: string[] = [];
  for (const part of String(sizes || '').split(/[,/|;\n]+/)) {
    const t = part.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/**
 * Optional size chart: upload a picture of the chart, type a table, or both. Leave empty for none.
 */
export default function ProductSizeChart({
  chart,
  onChange,
  sizes,
  compact = false,
}: {
  chart: SizeChartDraft;
  onChange: (next: SizeChartDraft) => void;
  /** The product's sizes (comma separated), used to fill the Size column */
  sizes?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(hasSizeChartDraft(chart));
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const text = compact ? 'text-[11px]' : 'text-xs';
  const hasTable = chart.columns.length > 0;
  const productSizes = splitSizes(sizes);

  async function handlePhoto(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    const url = await uploadChartPhoto(file);
    setUploading(false);
    if (url) onChange({ ...chart, image: url });
    else setUploadError('Could not upload that picture. Please try again.');
  }

  function startTable() {
    const firstCol = productSizes.length > 0 ? productSizes : ['', '', ''];
    onChange({
      ...chart,
      columns: [...DEFAULT_CHART_COLUMNS],
      rows: firstCol.map((s) => [s, '', '']),
    });
  }

  function fillSizes() {
    const existing = new Map(chart.rows.map((r) => [r[0]?.trim(), r]));
    const rows = productSizes.map((s) => existing.get(s) || [s, ...chart.columns.slice(1).map(() => '')]);
    onChange({ ...chart, rows });
  }

  const setHeader = (i: number, v: string) => onChange({ ...chart, columns: chart.columns.map((c, j) => (j === i ? v : c)) });
  const setCell = (r: number, c: number, v: string) =>
    onChange({ ...chart, rows: chart.rows.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? v : cell)) : row)) });
  const addColumn = () =>
    onChange({ ...chart, columns: [...chart.columns, ''], rows: chart.rows.map((r) => [...r, '']) });
  const removeColumn = (i: number) => {
    const columns = chart.columns.filter((_, j) => j !== i);
    onChange({ ...chart, columns, rows: columns.length ? chart.rows.map((r) => r.filter((_, j) => j !== i)) : [] });
  };
  const addRow = () => onChange({ ...chart, rows: [...chart.rows, chart.columns.map(() => '')] });
  const removeRow = (i: number) => onChange({ ...chart, rows: chart.rows.filter((_, j) => j !== i) });

  if (!open) {
    return (
      <div className={`rounded-xl border border-stone-200 bg-white ${compact ? 'p-2.5' : 'p-3.5'}`} data-testid="admin-size-chart">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`inline-flex items-center gap-1.5 ${text} font-bold text-[#b86200] hover:underline`}
          data-testid="admin-size-chart-open"
        >
          <Ruler className="h-3.5 w-3.5" /> Add a size chart (optional)
        </button>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border border-stone-200 bg-white ${compact ? 'p-2.5' : 'p-3.5'} space-y-2.5`} data-testid="admin-size-chart">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className={`${text} font-bold text-stone-800`}>Size chart (optional)</p>
          <p className="text-[10px] text-stone-500">
            Helps customers pick the right size. Upload the chart picture, type a table, or both. Leave empty if not needed.
          </p>
        </div>
        {hasSizeChartDraft(chart) && (
          <button
            type="button"
            onClick={() => onChange({ image: '', columns: [], rows: [], note: '' })}
            className="shrink-0 text-[10px] font-semibold text-stone-400 hover:text-red-600"
          >
            Remove chart
          </button>
        )}
      </div>

      {/* Picture */}
      <div className="flex items-center gap-2">
        {chart.image ? (
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={chart.image} alt="Size chart" className="h-20 w-20 rounded-md border border-stone-200 bg-white object-contain" />
            <button
              type="button"
              onClick={() => onChange({ ...chart, image: '' })}
              className="absolute -right-1.5 -top-1.5 rounded-full bg-stone-900 p-0.5 text-white"
              title="Remove picture"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-stone-300 bg-stone-50 text-stone-400 hover:border-[#fa9d26]">
            <ImagePlus className="h-5 w-5" />
            <span className="mt-0.5 text-[9px] font-semibold">{uploading ? 'Uploading...' : 'Chart picture'}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={uploading}
              onChange={(e) => { handlePhoto(e.target.files); e.target.value = ''; }}
              data-testid="admin-size-chart-photo"
            />
          </label>
        )}
        <p className="text-[10px] text-stone-500">Picture of the size chart (e.g. from the supplier).</p>
      </div>
      {uploadError && <p className="text-[10px] font-semibold text-red-600">{uploadError}</p>}

      {/* Typed table */}
      {!hasTable ? (
        <button
          type="button"
          onClick={startTable}
          className={`inline-flex items-center gap-1 rounded-lg border border-dashed border-[#fa9d26] px-2.5 py-1.5 ${text} font-bold text-[#b86200] hover:bg-amber-50`}
          data-testid="admin-size-chart-table"
        >
          <Plus className="h-3.5 w-3.5" /> Type a size table
        </button>
      ) : (
        <div className="space-y-1.5">
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1">
              <thead>
                <tr>
                  {chart.columns.map((col, i) => (
                    <th key={i} className="p-0 align-bottom">
                      <div className="flex items-center gap-0.5">
                        <input
                          value={col}
                          onChange={(e) => setHeader(i, e.target.value)}
                          placeholder={i === 0 ? 'Size' : 'e.g. Waist (cm)'}
                          maxLength={60}
                          className="w-24 rounded-md border border-stone-300 bg-amber-50 px-1.5 py-1 text-[11px] font-bold text-stone-800 focus:border-[#fa9d26] focus:outline-none"
                          data-testid="admin-size-chart-header"
                        />
                        {chart.columns.length > 1 && (
                          <button type="button" onClick={() => removeColumn(i)} className="text-stone-300 hover:text-red-600" title="Remove column">
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {chart.rows.map((row, r) => (
                  <tr key={r}>
                    {chart.columns.map((_, c) => (
                      <td key={c} className="p-0">
                        <input
                          value={row[c] || ''}
                          onChange={(e) => setCell(r, c, e.target.value)}
                          maxLength={60}
                          className={`w-24 rounded-md border border-stone-300 bg-white px-1.5 py-1 text-[11px] focus:border-[#fa9d26] focus:outline-none ${c === 0 ? 'font-semibold' : ''}`}
                          data-testid="admin-size-chart-cell"
                        />
                      </td>
                    ))}
                    <td className="p-0">
                      <button type="button" onClick={() => removeRow(r)} className="p-1 text-stone-300 hover:text-red-600" title="Remove row">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {chart.rows.length < MAX_CHART_ROWS && (
              <button type="button" onClick={addRow} className="rounded-md border border-stone-300 px-2 py-1 text-[10px] font-bold text-stone-700 hover:bg-stone-50">
                + Row
              </button>
            )}
            {chart.columns.length < MAX_CHART_COLUMNS && (
              <button type="button" onClick={addColumn} className="rounded-md border border-stone-300 px-2 py-1 text-[10px] font-bold text-stone-700 hover:bg-stone-50">
                + Column
              </button>
            )}
            {productSizes.length > 0 && (
              <button type="button" onClick={fillSizes} className="rounded-md border border-stone-300 px-2 py-1 text-[10px] font-bold text-stone-700 hover:bg-stone-50">
                Use this item&apos;s sizes
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange({ ...chart, columns: [], rows: [] })}
              className="rounded-md px-2 py-1 text-[10px] font-semibold text-stone-400 hover:text-red-600"
            >
              Remove table
            </button>
          </div>
        </div>
      )}

      <input
        value={chart.note}
        onChange={(e) => onChange({ ...chart, note: e.target.value })}
        placeholder="Note (optional), e.g. Measured flat. Allow 1–2 cm difference."
        maxLength={300}
        className={`w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 ${text} focus:border-[#fa9d26] focus:outline-none`}
        data-testid="admin-size-chart-note"
      />
    </div>
  );
}
