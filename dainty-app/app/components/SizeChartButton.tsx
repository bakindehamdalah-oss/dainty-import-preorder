'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Ruler, X } from 'lucide-react';
import { getSizeChart } from '../../lib/sizeChart';

/**
 * "Size chart" link shown on products that have one. Opens the chart picture and/or table.
 * Renders nothing for products without a size chart.
 */
export default function SizeChartButton({
  product,
  productName,
  className = '',
}: {
  product: { description?: string | null };
  productName?: string;
  className?: string;
}) {
  const chart = useMemo(() => getSizeChart(product), [product]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!chart) return null;

  const modal = open ? (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-5"
      onClick={(e) => {
        e.stopPropagation();
        setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Size chart"
      data-testid="size-chart-modal"
    >
      <div
        className="flex max-h-[92vh] w-full sm:max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
              <Ruler className="h-4 w-4 text-[#fa9d26]" /> Size chart
            </p>
            {productName && <p className="truncate text-xs text-stone-500">{productName}</p>}
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            aria-label="Close size chart"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-4">
          {chart.columns.length > 0 && chart.rows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-stone-200">
              <table className="w-full text-left text-xs sm:text-sm" data-testid="size-chart-table">
                <thead className="bg-amber-50">
                  <tr>
                    {chart.columns.map((c, i) => (
                      <th key={i} className="whitespace-nowrap px-3 py-2 font-bold text-stone-800">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {chart.rows.map((row, r) => (
                    <tr key={r} className="border-t border-stone-100">
                      {row.map((cell, c) => (
                        <td key={c} className={`whitespace-nowrap px-3 py-2 ${c === 0 ? 'font-bold text-stone-900' : 'text-stone-700'}`}>
                          {cell || '–'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {chart.image && (
            <div className="space-y-1.5">
              <a href={chart.image} target="_blank" rel="noopener noreferrer" title="Open full size">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={chart.image} alt="Size chart" className="w-full rounded-xl border border-stone-200 bg-white object-contain" />
              </a>
              <a
                href={chart.image}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#b86200] hover:underline"
              >
                <ExternalLink className="h-3 w-3" /> Open full size to zoom
              </a>
            </div>
          )}

          {chart.note && <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">{chart.note}</p>}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={`inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold text-[#b86200] underline-offset-2 hover:underline ${className}`}
        data-testid="size-chart-button"
      >
        <Ruler className="h-3 w-3" /> Size chart
      </button>
      {modal && typeof document !== 'undefined' ? createPortal(modal, document.body) : null}
    </>
  );
}
