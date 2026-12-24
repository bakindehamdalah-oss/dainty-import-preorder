'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Link2, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { compressImageFiles } from '../../lib/imageCompressor';
import {
  buildBookmarklet,
  decodeImportPayload,
  hasChinese,
  IMPORT_HASH_KEY,
  IMPORT_STORAGE_KEY,
  SourceImportPayload,
  translateToEnglish,
} from '../../lib/sourceImport';

export type ImportedDraft = {
  name: string;
  colors: string;
  size: string;
  imageUrls: string[];
};

const BUCKETS = ['product images', 'productimages', 'product-images'];

async function uploadToStorage(file: File): Promise<string | null> {
  const cleanName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const filePath = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}-${cleanName}`;
  for (const bucket of BUCKETS) {
    try {
      const { error } = await supabase.storage.from(bucket).upload(filePath, file, { cacheControl: '31536000, immutable', upsert: true });
      if (!error) {
        const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
        if (data?.publicUrl) return data.publicUrl;
      }
    } catch {
      // try the next bucket name
    }
  }
  return null;
}

async function fetchAsFile(url: string, index: number): Promise<File | null> {
  try {
    const res = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return new File([blob], `import-${index + 1}.${ext}`, { type: blob.type });
  } catch {
    return null;
  }
}

/** Reads a pending import from the address bar (after "Send to Dainty") or from this browser tab. */
export function readPendingImport(): SourceImportPayload | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const marker = `#${IMPORT_HASH_KEY}=`;
  if (hash.startsWith(marker)) {
    const payload = decodeImportPayload(hash.slice(marker.length));
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState(null, '', url.toString());
    if (payload) {
      try { sessionStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify(payload)); } catch { /* ignore */ }
      return payload;
    }
  }
  try {
    const saved = sessionStorage.getItem(IMPORT_STORAGE_KEY);
    if (saved) return JSON.parse(saved) as SourceImportPayload;
  } catch { /* ignore */ }
  return null;
}

export function clearPendingImport() {
  try { sessionStorage.removeItem(IMPORT_STORAGE_KEY); } catch { /* ignore */ }
}

export function SendToDaintySetup() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // Built only after the panel is opened (in the browser), so the server and browser render the same markup.
  const href = open && typeof window !== 'undefined' ? buildBookmarklet(window.location.origin) : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-4">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-left">
        <span className="flex items-center gap-2 text-xs font-bold text-stone-900">
          <Link2 className="h-4 w-4 text-orange-600" /> Another way to upload: Send to Dainty from 1688
        </span>
        <span className="text-[11px] font-semibold text-orange-700">{open ? 'Hide' : 'How it works'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-xs text-stone-700">
          <p>
            Open a product on 1688 in Chrome or Safari, tap your <b>Send to Dainty</b> bookmark, and this page opens with the
            photos, title, colours and sizes ready to review. Your normal photo upload below still works the same.
          </p>
          <div className="space-y-1.5">
            <p className="font-bold text-stone-900">Set up the bookmark once</p>
            <p><b>On a laptop:</b> drag this button to your bookmarks bar:{' '}
              {href && (
                <a
                  href={href}
                  onClick={(e) => e.preventDefault()}
                  className="ml-1 inline-flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1 font-bold text-white"
                >
                  Send to Dainty
                </a>
              )}
            </p>
            <p><b>On a phone:</b></p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Tap <b>Copy bookmark code</b> below.</li>
              <li>Bookmark any page in your browser, then edit that bookmark.</li>
              <li>Rename it to <b>Send to Dainty</b> and replace its address with the copied code. Save.</li>
            </ol>
            <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-800">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy bookmark code'}
            </button>
          </div>
          <div className="space-y-1.5">
            <p className="font-bold text-stone-900">Using it</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>In the 1688 app, tap Share and copy the product link.</li>
              <li>Paste it into Chrome or Safari and let the page load fully. If 1688 shows a slider check, complete it.</li>
              <li>Safari: tap the bookmarks icon, then Send to Dainty. Chrome on Android: type &quot;Send to Dainty&quot; in the address bar and tap the bookmark.</li>
            </ol>
            <p className="text-stone-500">
              If the phone shows a cut-down page with few photos, switch the browser to &quot;Desktop site&quot; and try again.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export function SourceImportPanel({
  payload,
  disabled,
  onCreate,
  onClose,
}: {
  payload: SourceImportPayload;
  disabled?: boolean;
  onCreate: (draft: ImportedDraft) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(payload.images);
  const [name, setName] = useState(payload.title);
  const [colors, setColors] = useState(payload.colors.join(', '));
  const [sizes, setSizes] = useState(payload.sizes.join(', '));
  const [translating, setTranslating] = useState(false);
  const [working, setWorking] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    async function run() {
      const needs = [payload.title, payload.colors.join(', '), payload.sizes.join(', ')].some(hasChinese);
      if (!needs) return;
      setTranslating(true);
      const [t, c, s] = await Promise.all([
        translateToEnglish(payload.title),
        translateToEnglish(payload.colors.join(', ')),
        translateToEnglish(payload.sizes.join(', ')),
      ]);
      if (!active) return;
      if (t) setName((cur) => (cur === payload.title ? t : cur));
      if (c) setColors((cur) => (cur === payload.colors.join(', ') ? c.replace(/，/g, ',') : cur));
      if (s) setSizes((cur) => (cur === payload.sizes.join(', ') ? s.replace(/，/g, ',') : cur));
      setTranslating(false);
    }
    run();
    return () => { active = false; };
  }, [payload]);

  const priceText = useMemo(
    () => payload.prices.map((p) => `¥${p.price} (${p.from}+ pcs)`).join(' · '),
    [payload.prices],
  );

  function toggle(url: string) {
    setSelected((cur) => (cur.includes(url) ? cur.filter((u) => u !== url) : [...cur, url]));
  }

  async function create() {
    if (selected.length === 0) {
      setError('Select at least one photo.');
      return;
    }
    setError(null);
    setWorking(`Copying 0 of ${selected.length} photos...`);
    const ordered = payload.images.filter((u) => selected.includes(u));
    const files: File[] = [];
    let failed = 0;
    for (let i = 0; i < ordered.length; i++) {
      const f = await fetchAsFile(ordered[i], i);
      if (f) files.push(f); else failed++;
      setWorking(`Copying ${i + 1} of ${ordered.length} photos...`);
    }
    if (files.length === 0) {
      setWorking('');
      setError('Could not copy the photos from this page. Save them to your gallery and use the normal photo upload instead.');
      return;
    }
    setWorking('Compressing and uploading photos...');
    const optimized = await compressImageFiles(files);
    const urls: string[] = [];
    for (let i = 0; i < optimized.length; i += 6) {
      const chunk = await Promise.all(optimized.slice(i, i + 6).map(uploadToStorage));
      chunk.forEach((u) => { if (u) urls.push(u); else failed++; });
      setWorking(`Uploaded ${Math.min(i + 6, optimized.length)} of ${optimized.length}...`);
    }
    setWorking('');
    if (urls.length === 0) {
      setError('Failed to upload images. Please make sure the public bucket exists in Supabase Storage.');
      return;
    }
    onCreate({
      name: name.trim(),
      colors: colors.split(',').map((c) => c.trim()).filter(Boolean).join(', '),
      size: sizes.split(',').map((c) => c.trim()).filter(Boolean).join(', '),
      imageUrls: urls,
    });
    setDone(true);
    if (failed > 0) setError(`${failed} photo(s) could not be copied and were skipped.`);
  }

  const busy = Boolean(working) || disabled;

  return (
    <section className="rounded-2xl border border-orange-300 bg-white p-5 shadow-xs space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-stone-900">Imported from {payload.site || 'supplier page'}</h2>
          <p className="text-xs text-stone-500">Choose the photos and check the details. This creates a draft below; nothing goes live until you publish it.</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-stone-500 hover:bg-stone-100" aria-label="Close import">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="rounded-lg bg-stone-50 p-3 text-[11px] text-stone-600 space-y-1">
        <p><b>Staff only, not saved to the product:</b></p>
        {priceText && <p>Source price: {priceText}</p>}
        {payload.src && (
          <a href={payload.src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-orange-700 underline">
            Open source page <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-bold text-stone-700">Photos ({selected.length} of {payload.images.length} selected, first is the main photo)</span>
          <span className="space-x-3">
            <button type="button" className="text-orange-700 hover:underline" onClick={() => setSelected(payload.images)}>All</button>
            <button type="button" className="text-stone-500 hover:underline" onClick={() => setSelected([])}>None</button>
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
          {payload.images.map((u) => {
            const on = selected.includes(u);
            return (
              <button
                key={u}
                type="button"
                onClick={() => toggle(u)}
                className={`relative aspect-square overflow-hidden rounded-lg border-2 ${on ? 'border-orange-500' : 'border-stone-200 opacity-50'}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" loading="lazy" />
                {on && <span className="absolute right-1 top-1 rounded-full bg-orange-500 p-0.5 text-white"><Check className="h-3 w-3" /></span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className="text-[11px] font-bold text-stone-700">Product name {translating && <span className="font-normal text-stone-400">(translating...)</span>}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-bold text-stone-700">Colours (comma separated)</span>
          <input value={colors} onChange={(e) => setColors(e.target.value)} className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-bold text-stone-700">Sizes or models (comma separated)</span>
          <input value={sizes} onChange={(e) => setSizes(e.target.value)} className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs" />
        </label>
      </div>

      {error && <p className="text-xs font-medium text-red-600">{error}</p>}
      {done && !error && <p className="text-xs font-medium text-emerald-700">Draft created below. Set the category, prices and shipping, then publish as usual.</p>}

      <button
        type="button"
        onClick={create}
        disabled={busy || done}
        className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
      >
        <Download className="h-4 w-4" />
        {working || (done ? 'Draft created' : 'Create draft from these photos')}
      </button>
    </section>
  );
}
