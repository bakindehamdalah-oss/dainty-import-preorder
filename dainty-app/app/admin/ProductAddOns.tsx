'use client';

import { useState } from 'react';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { compressImageFiles } from '../../lib/imageCompressor';
import { ExtraDraft, newExtraId } from '../../lib/productExtras';

const BUCKETS = ['product images', 'productimages', 'product-images'];

async function uploadExtraPhoto(file: File): Promise<string | null> {
  const [optimized] = await compressImageFiles([file]);
  const f = optimized || file;
  const cleanName = f.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const filePath = `extras/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${cleanName}`;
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

/**
 * Optional extras customers can add with this product (e.g. a pair of pillowcases with a blanket,
 * a box with a watch). Each extra has a name, a price and an optional photo. Leave empty for none.
 */
export default function ProductAddOns({
  extras,
  onChange,
  compact = false,
}: {
  extras: ExtraDraft[];
  onChange: (next: ExtraDraft[]) => void;
  compact?: boolean;
}) {
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const text = compact ? 'text-[11px]' : 'text-xs';

  const update = (id: string, patch: Partial<ExtraDraft>) =>
    onChange(extras.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  async function handlePhoto(id: string, files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploadingId(id);
    const url = await uploadExtraPhoto(file);
    setUploadingId(null);
    if (url) update(id, { image: url });
    else setUploadError('Could not upload that photo. Please try again.');
  }

  return (
    <div className={`rounded-xl border border-stone-200 bg-white ${compact ? 'p-2.5' : 'p-3.5'} space-y-2`} data-testid="admin-extras">
      <div>
        <p className={`${text} font-bold text-stone-800`}>Optional extras (optional)</p>
        <p className="text-[10px] text-stone-500">
          Things customers can add with this item, like a pair of pillowcases with a blanket or a box with a watch.
          Customers tick the extra and choose how many. Leave empty if there are none.
        </p>
      </div>

      {extras.map((ex) => (
        <div key={ex.id} className="flex items-start gap-2 rounded-lg border border-stone-200 bg-stone-50 p-2">
          <div className="relative h-12 w-12 shrink-0">
            {ex.image ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ex.image} alt="" className="h-12 w-12 rounded-md border border-stone-200 bg-white object-contain" />
                <button
                  type="button"
                  onClick={() => update(ex.id, { image: '' })}
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-stone-900 p-0.5 text-white"
                  title="Remove photo"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            ) : (
              <label className="flex h-12 w-12 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-stone-300 bg-white text-stone-400 hover:border-[#fa9d26]" title="Add a photo (optional)">
                <ImagePlus className="h-4 w-4" />
                <span className="text-[8px] font-semibold">{uploadingId === ex.id ? '...' : 'Photo'}</span>
                <input type="file" accept="image/*" className="hidden" disabled={uploadingId === ex.id} onChange={(e) => { handlePhoto(ex.id, e.target.files); e.target.value = ''; }} />
              </label>
            )}
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-[1fr_96px] gap-1.5">
            <input
              type="text"
              value={ex.name}
              onChange={(e) => update(ex.id, { name: e.target.value })}
              placeholder="e.g. Pair of pillowcases"
              maxLength={80}
              className={`w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 ${text} focus:border-[#fa9d26] focus:outline-none`}
              data-testid="admin-extra-name"
            />
            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={ex.price}
              onChange={(e) => update(ex.id, { price: e.target.value })}
              placeholder="Price ₦"
              className={`w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 ${text} focus:border-[#fa9d26] focus:outline-none`}
              data-testid="admin-extra-price"
            />
          </div>
          <button
            type="button"
            onClick={() => onChange(extras.filter((e) => e.id !== ex.id))}
            className="shrink-0 p-1 text-stone-400 hover:text-red-600"
            title="Remove extra"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}

      {uploadError && <p className="text-[10px] font-semibold text-red-600">{uploadError}</p>}

      <button
        type="button"
        onClick={() => onChange([...extras, { id: newExtraId(), name: '', price: '', image: '' }])}
        className={`inline-flex items-center gap-1 rounded-lg border border-dashed border-[#fa9d26] px-2.5 py-1.5 ${text} font-bold text-[#b86200] hover:bg-amber-50`}
        data-testid="admin-add-extra"
      >
        <Plus className="h-3.5 w-3.5" /> Add an extra
      </button>
    </div>
  );
}
