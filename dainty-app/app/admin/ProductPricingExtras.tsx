'use client';

import { SizePriceMap } from '../../lib/productPricing';

function splitSizes(text: string): string[] {
  const out: string[] = [];
  for (const part of (text || '').split(',')) {
    const s = part.trim();
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

/**
 * Optional extras for a product: "Bulk purchase only" (uses the MOQ as a required minimum)
 * and an optional price per size. Leaving everything empty keeps the product a normal item.
 */
export default function ProductPricingExtras({
  sizesText,
  bulkOnly,
  moq,
  sizePrices,
  onBulkOnlyChange,
  onSizePricesChange,
  compact = false,
}: {
  sizesText: string;
  bulkOnly: boolean;
  moq: string;
  sizePrices: SizePriceMap;
  onBulkOnlyChange: (v: boolean) => void;
  onSizePricesChange: (v: SizePriceMap) => void;
  compact?: boolean;
}) {
  const sizes = splitSizes(sizesText);
  const moqNum = Number(moq) || 0;

  function setPrice(size: string, field: 'r' | 'w', raw: string) {
    const next: SizePriceMap = { ...sizePrices };
    const entry = { ...(next[size] || {}) };
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n) || n <= 0) delete entry[field];
    else entry[field] = n;
    if (entry.r || entry.w) next[size] = entry;
    else delete next[size];
    onSizePricesChange(next);
  }

  const text = compact ? 'text-[11px]' : 'text-xs';

  return (
    <div className={`rounded-xl border border-stone-200 bg-white ${compact ? 'p-2.5' : 'p-3.5'} space-y-3`}>
      <label className={`flex items-start gap-2 cursor-pointer ${text}`}>
        <input
          type="checkbox"
          checked={bulkOnly}
          onChange={(e) => onBulkOnlyChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#fa9d26]"
        />
        <span>
          <span className="font-bold text-stone-800">Bulk purchase only (optional)</span>
          <span className="block text-[10px] text-stone-500 font-normal">
            Tick for items customers must buy in quantity. It shows as Wholesale · Bulk purchase, uses the wholesale price, and
            needs at least the MOQ{moqNum > 0 ? ` (${moqNum} pcs)` : ''} to check out, even when shoppers are on Retail.
            Leave unticked for normal retail items.
          </span>
          {bulkOnly && moqNum < 2 && (
            <span className="mt-1 block text-[10px] font-semibold text-red-600">Set the MOQ to 2 or more pieces for a bulk-only item.</span>
          )}
        </span>
      </label>

      {sizes.length > 0 && (
        <div className="border-t border-stone-100 pt-2.5">
          <div className={`flex items-center justify-between ${text}`}>
            <span className="font-bold text-stone-800">Price per size (optional)</span>
            <span className="text-[10px] text-stone-400">Leave blank to use the main price</span>
          </div>
          <div className="mt-1.5 space-y-1.5">
            <div className="grid grid-cols-[1fr_1fr_1fr] gap-1.5 text-[10px] font-semibold text-stone-500">
              <span>Size</span>
              <span>{bulkOnly ? 'Retail (not used)' : 'Retail (₦)'}</span>
              <span>Wholesale (₦)</span>
            </div>
            {sizes.map((size) => {
              const entry = sizePrices[size] || {};
              return (
                <div key={size} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-1.5">
                  <span className="truncate text-[11px] font-semibold text-stone-800" title={size}>{size}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={entry.r ?? ''}
                    disabled={bulkOnly}
                    onChange={(e) => setPrice(size, 'r', e.target.value)}
                    placeholder="Main price"
                    className="w-full rounded-md border border-stone-300 px-2 py-1 text-[11px] disabled:bg-stone-100 disabled:text-stone-400"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={entry.w ?? ''}
                    onChange={(e) => setPrice(size, 'w', e.target.value)}
                    placeholder="Main price"
                    className="w-full rounded-md border border-amber-300 bg-amber-50/40 px-2 py-1 text-[11px]"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
