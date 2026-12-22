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
 * Optional extras for a product: "Bulk purchase only", an optional Carton/Bulk price (per piece, with its own MOQ)
 * and an optional price per size. Leaving everything empty keeps the product a normal retail item.
 */
export default function ProductPricingExtras({
  sizesText,
  bulkOnly,
  moq,
  sizePrices,
  cartonPrice,
  cartonMoq,
  onBulkOnlyChange,
  onSizePricesChange,
  onCartonPriceChange,
  onCartonMoqChange,
  airFee = '',
  seaFee = '',
  compact = false,
}: {
  sizesText: string;
  bulkOnly: boolean;
  moq: string;
  sizePrices: SizePriceMap;
  cartonPrice: string;
  cartonMoq: string;
  onBulkOnlyChange: (v: boolean) => void;
  onSizePricesChange: (v: SizePriceMap) => void;
  onCartonPriceChange: (v: string) => void;
  onCartonMoqChange: (v: string) => void;
  /** The product's own air / sea fee; sizes can only change a method the product offers. */
  airFee?: string;
  seaFee?: string;
  compact?: boolean;
}) {
  const sizes = splitSizes(sizesText);
  const moqNum = Number(moq) || 0;
  const cartonPriceNum = Number(cartonPrice) || 0;
  const cartonMoqNum = Number(cartonMoq) || 0;
  const hasCarton = cartonPriceNum > 0 && cartonMoqNum > 0;
  const cartonHalf = (cartonPriceNum > 0) !== (cartonMoqNum > 0);

  const airOn = (Number(airFee) || 0) > 0;
  const seaOn = (Number(seaFee) || 0) > 0;

  function setPrice(size: string, field: 'r' | 'w' | 'c' | 'a' | 's', raw: string) {
    const next: SizePriceMap = { ...sizePrices };
    const entry = { ...(next[size] || {}) };
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n) || n <= 0) delete entry[field];
    else entry[field] = n;
    if (entry.r || entry.w || entry.c || entry.a || entry.s) next[size] = entry;
    else delete next[size];
    onSizePricesChange(next);
  }

  const text = compact ? 'text-[11px]' : 'text-xs';
  const cols = hasCarton ? 'grid-cols-[1fr_1fr_1fr_1fr]' : 'grid-cols-[1fr_1fr_1fr]';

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
            Tick for items customers must buy in quantity. Only the Wholesale and Carton/Bulk prices are shown (no retail
            price), and customers need at least the MOQ{moqNum > 0 ? ` (${moqNum} pcs)` : ''} to check out. Leave unticked
            for normal retail items.
          </span>
          {bulkOnly && moqNum < 2 && (
            <span className="mt-1 block text-[10px] font-semibold text-red-600">Set the MOQ to 2 or more pieces for a bulk-only item.</span>
          )}
        </span>
      </label>

      <div className="border-t border-stone-100 pt-2.5 space-y-1.5">
        <div className={`flex items-center justify-between ${text}`}>
          <span className="font-bold text-stone-800">Carton/Bulk price (optional)</span>
          <span className="text-[10px] text-stone-400">Leave blank if not sold by carton</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="block text-[10px] font-semibold text-stone-500">Price per piece (₦)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={cartonPrice}
              onChange={(e) => onCartonPriceChange(e.target.value)}
              placeholder="e.g. 1200"
              className="mt-0.5 w-full rounded-md border border-amber-300 bg-amber-50/40 px-2 py-1 text-[11px]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-stone-500">Carton MOQ (pieces)</label>
            <input
              type="number"
              min="1"
              step="1"
              value={cartonMoq}
              onChange={(e) => onCartonMoqChange(e.target.value)}
              placeholder="e.g. 100"
              className="mt-0.5 w-full rounded-md border border-amber-300 bg-amber-50/40 px-2 py-1 text-[11px]"
            />
          </div>
        </div>
        <p className="text-[10px] text-stone-500">
          Customers get this price automatically once they order the carton MOQ of this item.
        </p>
        {cartonHalf && (
          <p className="text-[10px] font-semibold text-red-600">Enter both the carton price and the carton MOQ, or leave both blank.</p>
        )}
        {hasCarton && moqNum > 1 && cartonMoqNum <= moqNum && (
          <p className="text-[10px] font-semibold text-amber-700">Tip: the carton MOQ is usually higher than the wholesale MOQ ({moqNum} pcs).</p>
        )}
      </div>

      {sizes.length > 0 && (
        <div className="border-t border-stone-100 pt-2.5">
          <div className={`flex items-center justify-between ${text}`}>
            <span className="font-bold text-stone-800">Price per size (optional)</span>
            <span className="text-[10px] text-stone-400">Leave blank to use the main price</span>
          </div>
          <p className="mt-1 text-[10px] text-stone-500">
            When sizes have their own prices, the Wholesale MOQ{moqNum > 1 ? ` (${moqNum} pcs)` : ''}
            {hasCarton ? ` and Carton MOQ (${cartonMoqNum} pcs)` : ''} count each size separately.
          </p>
          <div className="mt-1.5 space-y-1.5">
            <div className={`grid ${cols} gap-1.5 text-[10px] font-semibold text-stone-500`}>
              <span>Size</span>
              <span>{bulkOnly ? 'Retail (not used)' : 'Retail (₦)'}</span>
              <span>Wholesale (₦)</span>
              {hasCarton && <span>Carton (₦)</span>}
            </div>
            {sizes.map((size) => {
              const entry = sizePrices[size] || {};
              return (
                <div key={size} className={`grid ${cols} items-center gap-1.5`}>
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
                  {hasCarton && (
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={entry.c ?? ''}
                      onChange={(e) => setPrice(size, 'c', e.target.value)}
                      placeholder="Carton price"
                      className="w-full rounded-md border border-amber-300 bg-amber-50/40 px-2 py-1 text-[11px]"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {sizes.length > 0 && (
        <div className="border-t border-stone-100 pt-2.5">
          <div className={`flex items-center justify-between ${text}`}>
            <span className="font-bold text-stone-800">Shipping per size (optional)</span>
            <span className="text-[10px] text-stone-400">Leave blank to use the main shipping fee</span>
          </div>
          <p className="mt-1 text-[10px] text-stone-500">
            Estimated shipping per piece for sizes that cost more or less to ship.
            {!airOn || !seaOn
              ? ` Sizes can only use ${!airOn && !seaOn ? 'air or sea' : !airOn ? 'air' : 'sea'} shipping if you set the main ${!airOn && !seaOn ? 'air and sea fees' : !airOn ? 'air fee' : 'sea fee'} above.`
              : ''}
          </p>
          <div className="mt-1.5 space-y-1.5">
            <div className="grid grid-cols-[1fr_1fr_1fr] gap-1.5 text-[10px] font-semibold text-stone-500">
              <span>Size</span>
              <span>{airOn ? 'Air (₦/pc)' : 'Air (not offered)'}</span>
              <span>{seaOn ? 'Sea (₦/pc)' : 'Sea (not offered)'}</span>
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
                    aria-label={`Air shipping for ${size}`}
                    value={airOn ? entry.a ?? '' : ''}
                    disabled={!airOn}
                    onChange={(e) => setPrice(size, 'a', e.target.value)}
                    placeholder={airOn ? `Main ${airFee}` : 'No air'}
                    className="w-full rounded-md border border-sky-300 bg-sky-50/40 px-2 py-1 text-[11px] disabled:border-stone-200 disabled:bg-stone-100 disabled:text-stone-400"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`Sea shipping for ${size}`}
                    value={seaOn ? entry.s ?? '' : ''}
                    disabled={!seaOn}
                    onChange={(e) => setPrice(size, 's', e.target.value)}
                    placeholder={seaOn ? `Main ${seaFee}` : 'No sea'}
                    className="w-full rounded-md border border-teal-300 bg-teal-50/40 px-2 py-1 text-[11px] disabled:border-stone-200 disabled:bg-stone-100 disabled:text-stone-400"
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
