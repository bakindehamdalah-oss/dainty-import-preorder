'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, History, Image as ImageIcon, Link2, Loader2,
  RefreshCw, RotateCcw, Save, Search, Send, Share2, Trash2, Unplug, X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  availableSlides, buildCaption, canvasToJpeg, CarouselSettings, defaultSettings, forgetPhoto, getProductFacts, naira,
  ProductFacts, renderSlide, setSlideFont, SLIDE_LABELS, SlideKey, SocialCategory, SocialProduct, swatchFor, tierPrice, tierSummary,
} from '../../lib/socialCarousel';
import { shopThumbProps } from '../../lib/shopImage';

type Connection = {
  igUserId: string;
  username: string | null;
  accountType: string | null;
  profilePictureUrl: string | null;
  connectedBy: string | null;
  connectedAt: string;
  tokenExpiresAt: string | null;
  expired: boolean;
};

type StatusResponse = {
  config: { configured: boolean; missing: string[]; redirectUri: string };
  tablesReady: boolean;
  connection: Connection | null;
};

type SavedSlide = { key: SlideKey; url: string; label: string };

type PostRow = {
  id: string;
  product_id: string;
  product_name: string;
  product_image: string | null;
  slides: SavedSlide[];
  settings: (CarouselSettings & { signature?: string }) | Record<string, never>;
  caption: string;
  status: 'draft' | 'publishing' | 'published' | 'failed';
  ig_username: string | null;
  ig_media_id: string | null;
  permalink: string | null;
  error_message: string | null;
  attempts: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
};

type Rendered = { key: SlideKey; canvas: HTMLCanvasElement; preview: string };

const BUCKETS = ['product images', 'productimages', 'product-images'];
const CAPTION_MAX = 2200;

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<{ ok: boolean; status: number; data: T & { error?: string; code?: string } }> {
  const res = await fetch(path, {
    method: init?.method || 'GET',
    headers: { ...(await authHeader()), ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({ error: `Unexpected response (${res.status})` }));
  return { ok: res.ok, status: res.status, data };
}

function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const STATUS_STYLE: Record<PostRow['status'], string> = {
  draft: 'bg-stone-100 text-stone-700 border-stone-200',
  publishing: 'bg-amber-50 text-amber-800 border-amber-200',
  published: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  failed: 'bg-red-50 text-red-700 border-red-200',
};
const STATUS_LABEL: Record<PostRow['status'], string> = { draft: 'Saved draft', publishing: 'Publishing', published: 'Published', failed: 'Failed' };

export default function SocialPublishing({
  products,
  categories,
  initialProductId,
  onInitialProductHandled,
}: {
  products: SocialProduct[];
  categories: SocialCategory[];
  initialProductId?: string | null;
  onInitialProductHandled?: () => void;
}) {
  const [view, setView] = useState<'create' | 'history'>('create');
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const [posts, setPosts] = useState<PostRow[]>([]);
  const [postsState, setPostsState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [historyFilter, setHistoryFilter] = useState<'all' | PostRow['status']>('all');

  const [search, setSearch] = useState('');
  const [productId, setProductId] = useState<string | null>(null);
  const [settings, setSettings] = useState<CarouselSettings | null>(null);
  const [caption, setCaption] = useState('');
  const [captionEdited, setCaptionEdited] = useState(false);
  const [rendered, setRendered] = useState<Rendered[]>([]);
  const [rendering, setRendering] = useState(false);
  const [current, setCurrent] = useState(0);
  const [postId, setPostId] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ signature: string; slides: SavedSlide[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [duplicateOf, setDuplicateOf] = useState<{ published_at: string; permalink: string | null } | null>(null);
  const [confirmRepublish, setConfirmRepublish] = useState(false);
  const [publishedResult, setPublishedResult] = useState<{ permalink: string | null } | null>(null);
  const renderSeq = useRef(0);

  const product = useMemo(() => products.find((p) => p.id === productId) || null, [products, productId]);
  const facts: ProductFacts | null = useMemo(() => (product ? getProductFacts(product, categories) : null), [product, categories]);

  const slideKeys: SlideKey[] = useMemo(() => {
    if (!facts || !settings) return [];
    return availableSlides(facts, settings).filter((k) => !settings.removed.includes(k));
  }, [facts, settings]);
  const possibleKeys: SlideKey[] = useMemo(() => (facts && settings ? availableSlides(facts, settings) : []), [facts, settings]);

  const signature = useMemo(
    () => (facts && settings ? JSON.stringify({ f: facts, s: settings, k: slideKeys }) : ''),
    [facts, settings, slideKeys],
  );
  const isSaved = !!saved && saved.signature === signature;

  const publishedByProduct = useMemo(() => {
    const m = new Map<string, PostRow>();
    for (const p of posts) if (p.status === 'published' && !m.has(p.product_id)) m.set(p.product_id, p);
    return m;
  }, [posts]);

  // ---------- Loading ----------

  const loadStatus = useCallback(async () => {
    const r = await api<StatusResponse>('/api/instagram/status');
    if (r.ok) {
      setStatus(r.data);
      setStatusError(null);
    } else setStatusError(r.data.error || `Could not check Instagram (${r.status}).`);
  }, []);

  const loadPosts = useCallback(async () => {
    const { data, error } = await supabase.from('instagram_posts').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) {
      setPostsState(/does not exist|could not find the table/i.test(error.message) ? 'missing' : 'error');
      return;
    }
    setPosts((data as PostRow[]) || []);
    setPostsState('ready');
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const fam = getComputedStyle(document.body).fontFamily;
      if (fam) setSlideFont(fam);
    }
    let active = true;
    (async () => {
      // Finish an Instagram connection when Meta sends the admin back here.
      const params = new URLSearchParams(window.location.search);
      const code = params.get('ig_code');
      const state = params.get('ig_state');
      const igError = params.get('ig_error');
      if (code || igError) {
        const url = new URL(window.location.href);
        ['ig_code', 'ig_state', 'ig_error'].forEach((k) => url.searchParams.delete(k));
        window.history.replaceState(null, '', url.toString());
      }
      if (igError) setNotice({ kind: 'error', text: `Instagram connection was not completed: ${igError}` });
      if (code && state) {
        setConnecting(true);
        const r = await api<{ username?: string }>('/api/instagram/finish', { method: 'POST', body: { code, state } });
        if (!active) return;
        setConnecting(false);
        setNotice(r.ok
          ? { kind: 'ok', text: `Instagram connected: @${r.data.username}` }
          : { kind: 'error', text: r.data.error || 'Instagram connection failed.' });
      }
      if (!active) return;
      await Promise.all([loadStatus(), loadPosts()]);
    })();
    return () => { active = false; };
  }, [loadStatus, loadPosts]);

  // ---------- Product selection ----------

  const openProduct = useCallback((id: string, fromPost?: PostRow | null, asNew = false) => {
    const p = products.find((x) => x.id === id);
    if (!p) {
      setNotice({ kind: 'error', text: 'That product is no longer in the catalogue.' });
      return;
    }
    const f = getProductFacts(p, categories);
    const draft = fromPost ?? posts.find((x) => x.product_id === id && (x.status === 'draft' || x.status === 'failed')) ?? null;
    const base = defaultSettings(f);
    let s = base;
    if (draft && draft.settings && 'mainImage' in draft.settings) {
      const ds = draft.settings as CarouselSettings;
      s = {
        ...base,
        ...ds,
        mainImage: f.images.includes(ds.mainImage) ? ds.mainImage : base.mainImage,
        photoImages: (ds.photoImages || []).filter((u) => f.images.includes(u)),
        texts: ds.texts || {},
        removed: ds.removed || [],
      };
    }
    setProductId(id);
    setSettings(s);
    const reuse = draft && !asNew && draft.status !== 'published';
    setPostId(reuse ? draft.id : null);
    const cap = draft?.caption || buildCaption(f, s);
    setCaption(cap);
    setCaptionEdited(!!draft?.caption);
    setSaved(reuse && draft.settings && 'signature' in draft.settings && draft.settings.signature
      ? { signature: String(draft.settings.signature), slides: draft.slides }
      : null);
    setCurrent(0);
    setPublishError(null);
    setPublishedResult(null);
    setDuplicateOf(null);
    setConfirmRepublish(false);
    setView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [products, categories, posts]);

  useEffect(() => {
    if (!initialProductId || postsState === 'loading') return;
    const t = window.setTimeout(() => {
      openProduct(initialProductId);
      onInitialProductHandled?.();
    }, 0);
    return () => window.clearTimeout(t);
  }, [initialProductId, postsState, openProduct, onInitialProductHandled]);

  // ---------- Rendering ----------

  useEffect(() => {
    if (!facts || !settings) return;
    const seq = ++renderSeq.current;
    const t = window.setTimeout(async () => {
      setRendering(true);
      try {
        const out: Rendered[] = [];
        for (let i = 0; i < slideKeys.length; i++) {
          const canvas = await renderSlide({ facts, settings, key: slideKeys[i], index: i, total: slideKeys.length });
          out.push({ key: slideKeys[i], canvas, preview: canvas.toDataURL('image/jpeg', 0.82) });
        }
        if (seq === renderSeq.current) {
          setRendered(out);
          setCurrent((c) => Math.min(c, Math.max(0, out.length - 1)));
        }
      } catch (e) {
        if (seq === renderSeq.current) setNotice({ kind: 'error', text: `Could not draw the slides: ${e instanceof Error ? e.message : String(e)}` });
      } finally {
        if (seq === renderSeq.current) setRendering(false);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [facts, settings, slideKeys]);

  async function regenerateSlide(key: SlideKey) {
    if (!facts || !settings) return;
    const idx = slideKeys.indexOf(key);
    if (idx < 0) return;
    const urls = key === 'intro' ? [settings.mainImage] : key === 'photos' ? settings.photoImages : key === 'colors' ? facts.colors.map((c) => c.image || '') : [];
    urls.filter(Boolean).forEach(forgetPhoto);
    const canvas = await renderSlide({ facts, settings, key, index: idx, total: slideKeys.length });
    setRendered((prev) => prev.map((r) => (r.key === key ? { key, canvas, preview: canvas.toDataURL('image/jpeg', 0.82) } : r)));
    setSaved(null);
    setCurrent(idx);
  }

  function updateSettings(patch: Partial<CarouselSettings>) {
    setSettings((s) => (s ? { ...s, ...patch } : s));
  }
  function updateText(key: keyof CarouselSettings['texts'], value: string) {
    setSettings((s) => (s ? { ...s, texts: { ...s.texts, [key]: value } } : s));
  }
  function resetText(key: keyof CarouselSettings['texts']) {
    setSettings((s) => {
      if (!s) return s;
      const texts = { ...s.texts };
      delete texts[key];
      return { ...s, texts };
    });
  }

  // ---------- Save ----------

  async function saveCarousel(): Promise<string | null> {
    if (!facts || !settings || !product) return null;
    if (rendering || rendered.length !== slideKeys.length) {
      setNotice({ kind: 'info', text: 'Slides are still being drawn. Try again in a second.' });
      return null;
    }
    if (caption.length > CAPTION_MAX) {
      setNotice({ kind: 'error', text: `The caption is ${caption.length} characters. Instagram allows ${CAPTION_MAX}.` });
      return null;
    }
    if (isSaved && postId) {
      const { error } = await supabase.from('instagram_posts').update({ caption, updated_at: new Date().toISOString() }).eq('id', postId);
      if (error) {
        setNotice({ kind: 'error', text: `Could not save the caption: ${error.message}` });
        return null;
      }
      await loadPosts();
      return postId;
    }
    setSaving(true);
    try {
      const id = postId || newId();
      const stamp = Date.now();
      const uploaded: SavedSlide[] = [];
      for (let i = 0; i < rendered.length; i++) {
        const r = rendered[i];
        const blob = await canvasToJpeg(r.canvas, 0.9);
        const path = `instagram/${product.id}/${id}/${i + 1}-${r.key}-${stamp}.jpg`;
        let url: string | null = null;
        let lastErr = '';
        for (const bucket of BUCKETS) {
          const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: true });
          if (!error) {
            url = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
            break;
          }
          lastErr = error.message;
        }
        if (!url) throw new Error(`Could not upload slide ${i + 1}: ${lastErr}`);
        uploaded.push({ key: r.key, url, label: SLIDE_LABELS[r.key] });
      }
      const { data: sess } = await supabase.auth.getSession();
      const row = {
        id,
        product_id: product.id,
        product_name: facts.name,
        product_image: settings.mainImage || facts.images[0] || null,
        slides: uploaded,
        settings: { ...settings, signature },
        caption,
        status: 'draft' as const,
        error_message: null,
        updated_at: new Date().toISOString(),
      };
      const { error } = postId
        ? await supabase.from('instagram_posts').update(row).eq('id', id)
        : await supabase.from('instagram_posts').insert({ ...row, created_by: sess.session?.user?.email || null });
      if (error) {
        throw new Error(/does not exist|could not find the table/i.test(error.message)
          ? 'The Instagram tables are missing. Run supabase/instagram.sql in Supabase first.'
          : error.message);
      }
      setPostId(id);
      setSaved({ signature, slides: uploaded });
      await loadPosts();
      return id;
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : 'Saving failed.' });
      return null;
    } finally {
      setSaving(false);
    }
  }

  // ---------- Publish ----------

  async function publish() {
    setPublishError(null);
    setPublishing(true);
    try {
      const id = await saveCarousel();
      if (!id) {
        setPublishError('The carousel could not be saved, so nothing was published.');
        return;
      }
      const r = await api<{ permalink?: string | null; warning?: string }>('/api/instagram/publish', {
        method: 'POST',
        body: { postId: id, confirmRepublish },
      });
      if (r.ok) {
        setPublishedResult({ permalink: r.data.permalink || null });
        setConfirmOpen(false);
        setNotice({ kind: 'ok', text: r.data.warning || 'Published successfully on Instagram.' });
        setPostId(null);
        setSaved(null);
      } else if (r.data.code === 'already_published') {
        const prev = (r.data as unknown as { previous?: { published_at: string; permalink: string | null } }).previous;
        setDuplicateOf(prev || { published_at: '', permalink: null });
        setPublishError(r.data.error || 'This product is already on Instagram.');
      } else {
        setPublishError(r.data.error || `Publishing failed (${r.status}).`);
      }
    } finally {
      setPublishing(false);
      loadPosts();
    }
  }

  async function retryPost(row: PostRow) {
    setNotice({ kind: 'info', text: `Retrying ${row.product_name}…` });
    const r = await api<{ permalink?: string | null }>('/api/instagram/publish', { method: 'POST', body: { postId: row.id } });
    if (r.ok) setNotice({ kind: 'ok', text: `${row.product_name} published successfully on Instagram.` });
    else if (r.data.code === 'already_published') {
      if (window.confirm(`${r.data.error}\n\nPublish it again?`)) {
        const again = await api('/api/instagram/publish', { method: 'POST', body: { postId: row.id, confirmRepublish: true } });
        setNotice(again.ok ? { kind: 'ok', text: `${row.product_name} published successfully on Instagram.` } : { kind: 'error', text: again.data.error || 'Publishing failed.' });
      }
    } else setNotice({ kind: 'error', text: r.data.error || 'Publishing failed.' });
    loadPosts();
  }

  async function deletePost(row: PostRow) {
    if (!window.confirm(`Delete this ${STATUS_LABEL[row.status].toLowerCase()} for ${row.product_name}?`)) return;
    const { error } = await supabase.from('instagram_posts').delete().eq('id', row.id);
    if (error) setNotice({ kind: 'error', text: error.message });
    if (row.id === postId) { setPostId(null); setSaved(null); }
    loadPosts();
  }

  // ---------- Connection ----------

  async function connectInstagram() {
    setConnecting(true);
    const r = await api<{ url: string }>('/api/instagram/connect', { method: 'POST', body: {} });
    if (r.ok && r.data.url) {
      window.location.href = r.data.url;
      return;
    }
    setConnecting(false);
    setNotice({ kind: 'error', text: r.data.error || 'Could not start the Instagram connection.' });
  }

  async function disconnectInstagram() {
    if (!window.confirm('Disconnect Instagram? Publishing history is kept, and you can reconnect any time.')) return;
    const r = await api('/api/instagram/disconnect', { method: 'POST', body: {} });
    setNotice(r.ok ? { kind: 'ok', text: 'Instagram disconnected.' } : { kind: 'error', text: r.data.error || 'Could not disconnect.' });
    loadStatus();
  }

  // ---------- Render ----------

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => !q || `${p.name || p.title || ''}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [products, search]);

  const connected = !!status?.connection && !status.connection.expired;
  const hashtagCount = (caption.match(/(^|\s)#[^\s#]+/g) || []).length;
  const alreadyPublished = product ? publishedByProduct.get(product.id) : undefined;
  const historyRows = posts.filter((p) => historyFilter === 'all' || p.status === historyFilter);

  return (
    <div className="space-y-5">
      {/* Title + tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900">Social Media Publishing</h2>
          <p className="text-xs text-stone-500">Turn any product into a branded Instagram carousel and publish it to your Instagram account.</p>
        </div>
        <div className="flex rounded-xl border border-stone-200 bg-white p-1 text-sm">
          <button type="button" onClick={() => setView('create')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${view === 'create' ? 'bg-[#fa9d26] text-white' : 'text-stone-600 hover:bg-stone-50'}`}>
            <Share2 className="h-4 w-4" /> Create post
          </button>
          <button type="button" onClick={() => { setView('history'); loadPosts(); }} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${view === 'history' ? 'bg-[#fa9d26] text-white' : 'text-stone-600 hover:bg-stone-50'}`}>
            <History className="h-4 w-4" /> Publishing history
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-sm ${
          notice.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : notice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <span className="flex items-start gap-2">
            {notice.kind === 'ok' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="break-words">{notice.text}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Instagram connection */}
      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" data-testid="ig-connection">
        {!status && !statusError && (
          <p className="flex items-center gap-2 text-sm text-stone-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking Instagram connection…</p>
        )}
        {statusError && (
          <div className="flex items-center justify-between gap-3 text-sm text-red-700">
            <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /> {statusError}</span>
            <button type="button" onClick={loadStatus} className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs text-stone-700"><RefreshCw className="inline h-3 w-3" /> Retry</button>
          </div>
        )}
        {status && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#feda75] via-[#d62976] to-[#4f5bd5] text-white">
                {status.connection?.profilePictureUrl
                  ? <img src={status.connection.profilePictureUrl} alt="" className="h-full w-full object-cover" />
                  : <ImageIcon className="h-5 w-5" />}
              </span>
              <div className="min-w-0">
                {status.connection ? (
                  <>
                    <p className="truncate text-sm font-bold text-stone-900">@{status.connection.username} <span className="ml-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-stone-600">{status.connection.accountType?.replace('MEDIA_', '') || 'Professional'}</span></p>
                    <p className={`text-xs ${status.connection.expired ? 'text-red-600' : 'text-stone-500'}`}>
                      {status.connection.expired
                        ? 'Login expired. Reconnect to keep publishing.'
                        : `Connected ${fmtDate(status.connection.connectedAt)}${status.connection.tokenExpiresAt ? ` · login valid until ${fmtDate(status.connection.tokenExpiresAt)}` : ''}`}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-bold text-stone-900">Instagram not connected</p>
                    <p className="text-xs text-stone-500">Connect the Dainty Import Instagram Business or Creator account to publish.</p>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {status.config.configured && status.tablesReady && (
                <button type="button" onClick={connectInstagram} disabled={connecting} className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-60">
                  {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                  {status.connection ? 'Reconnect' : 'Connect Instagram'}
                </button>
              )}
              {status.connection && (
                <button type="button" onClick={disconnectInstagram} className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50">
                  <Unplug className="h-4 w-4" /> Disconnect
                </button>
              )}
            </div>
            {(!status.config.configured || !status.tablesReady) && (
              <div className="w-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="ig-setup-needed">
                <p className="mb-1 font-bold">Setup needed before Instagram can connect</p>
                <ul className="list-disc space-y-1 pl-4">
                  {!status.tablesReady && <li>Run <code className="rounded bg-white px-1">supabase/instagram.sql</code> in the Supabase SQL Editor.</li>}
                  {status.config.missing.map((m) => (
                    <li key={m}>Add <code className="rounded bg-white px-1">{m}</code> to Vercel → Settings → Environment Variables (server only, not NEXT_PUBLIC), then redeploy.</li>
                  ))}
                  {!status.config.configured && (
                    <li>In your Meta app (Use cases → Manage messaging &amp; content on Instagram → API setup with Unified login), create a login configuration and add this redirect URI: <code className="break-all rounded bg-white px-1">{status.config.redirectUri}</code>. Use the Meta App ID and App secret (App settings → Basic) and the configuration ID.</li>
                  )}
                </ul>
                <p className="mt-2">You can still create, preview and save carousels now.</p>
              </div>
            )}
          </div>
        )}
      </section>

      {view === 'history' ? (
        <section className="rounded-2xl border border-stone-200 bg-white shadow-xs" data-testid="ig-history">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 p-4">
            <h3 className="text-sm font-bold text-stone-900">Publishing history</h3>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(['all', 'published', 'failed', 'draft', 'publishing'] as const).map((f) => (
                <button key={f} type="button" onClick={() => setHistoryFilter(f)} className={`rounded-full border px-2.5 py-1 font-semibold ${historyFilter === f ? 'border-[#fa9d26] bg-[#fa9d26] text-white' : 'border-stone-200 text-stone-600'}`}>
                  {f === 'all' ? 'All' : STATUS_LABEL[f]} {f === 'all' ? posts.length : posts.filter((p) => p.status === f).length}
                </button>
              ))}
              <button type="button" onClick={loadPosts} className="rounded-full border border-stone-200 px-2.5 py-1 text-stone-600"><RefreshCw className="inline h-3 w-3" /></button>
            </div>
          </div>
          {postsState === 'missing' && <p className="p-4 text-sm text-amber-800">Run <code>supabase/instagram.sql</code> in Supabase to start keeping a publishing history.</p>}
          {postsState === 'error' && <p className="p-4 text-sm text-red-700">Could not load the history.</p>}
          {postsState === 'ready' && historyRows.length === 0 && <p className="p-6 text-center text-sm text-stone-500">Nothing here yet.</p>}
          <ul className="divide-y divide-stone-100">
            {historyRows.map((row) => (
              <li key={row.id} className="flex flex-col gap-3 p-4 sm:flex-row" data-testid="ig-history-row">
                <div className="flex gap-3 sm:w-64 sm:shrink-0">
                  {row.slides?.[0]?.url || row.product_image
                    ? <img src={row.slides?.[0]?.url || row.product_image || ''} alt="" className="h-20 w-16 shrink-0 rounded-lg border border-stone-200 object-cover" />
                    : <div className="h-20 w-16 shrink-0 rounded-lg bg-stone-100" />}
                  <div className="min-w-0">
                    <p className="line-clamp-2 text-sm font-bold text-stone-900">{row.product_name}</p>
                    <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[row.status]}`}>{STATUS_LABEL[row.status]}</span>
                    <p className="mt-1 text-[11px] text-stone-500">{row.slides?.length || 0} slides{row.ig_username ? ` · @${row.ig_username}` : ''}</p>
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-1 text-xs">
                  <p className="text-stone-500">
                    {row.status === 'published' ? <>Published {fmtDate(row.published_at)}</> : <>Updated {fmtDate(row.updated_at)}</>}
                    {row.created_by ? ` · by ${row.created_by}` : ''}
                  </p>
                  <p className="line-clamp-3 whitespace-pre-line text-stone-700">{row.caption}</p>
                  {row.error_message && <p className="rounded-lg bg-red-50 p-2 text-red-700"><AlertCircle className="mr-1 inline h-3 w-3" />{row.error_message}</p>}
                </div>
                <div className="flex flex-wrap items-start gap-1.5 sm:w-44 sm:flex-col sm:items-stretch">
                  {row.permalink && (
                    <a href={row.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1.5 text-xs font-semibold text-white">
                      View on Instagram <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {row.status === 'published' && !row.permalink && row.ig_media_id && <span className="text-[11px] text-stone-500">Media ID {row.ig_media_id}</span>}
                  {row.status === 'failed' && connected && (
                    <button type="button" onClick={() => retryPost(row)} className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#fa9d26] px-2.5 py-1.5 text-xs font-semibold text-white"><RotateCcw className="h-3 w-3" /> Retry</button>
                  )}
                  {(row.status === 'draft' || row.status === 'failed') && (
                    <button type="button" onClick={() => openProduct(row.product_id, row)} className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700">Open</button>
                  )}
                  {row.status === 'published' && (
                    <button type="button" onClick={() => openProduct(row.product_id, row, true)} className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700">Reuse design</button>
                  )}
                  {(row.status === 'draft' || row.status === 'failed') && (
                    <button type="button" onClick={() => deletePost(row)} className="inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-stone-500 hover:text-red-600"><Trash2 className="h-3 w-3" /> Delete</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : !product || !facts || !settings ? (
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" data-testid="ig-product-picker">
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2">
            <Search className="h-4 w-4 text-stone-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search published products" className="w-full bg-transparent text-sm outline-none" />
          </div>
          {products.length === 0 && <p className="p-6 text-center text-sm text-stone-500">No published products yet.</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {filteredProducts.map((p) => {
              const f = getProductFacts(p, categories);
              const pub = publishedByProduct.get(p.id);
              return (
                <button key={p.id} type="button" onClick={() => openProduct(p.id)} className="group overflow-hidden rounded-xl border border-stone-200 bg-white text-left transition hover:border-[#fa9d26]" data-testid="ig-product-option">
                  <div className="relative aspect-square bg-stone-50">
                    {f.images[0] ? <img {...shopThumbProps(f.images[0])} alt="" loading="lazy" className="h-full w-full object-contain p-2" /> : null}
                    {pub && <span className="absolute left-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">On Instagram</span>}
                  </div>
                  <div className="p-2.5">
                    <p className="line-clamp-2 text-xs font-bold text-stone-900">{f.name}</p>
                    <p className="mt-0.5 text-xs font-extrabold text-[#c46f00]">{f.tiers[0] ? `${f.bulkOnly ? 'Wholesale ' : ''}${tierPrice(f.tiers[0])}` : naira(f.retailPrice)}</p>
                    {f.tiers.length > 1 && <p className="text-[10px] font-semibold text-stone-500">{f.tiers.length} price levels{f.bulkOnly ? ' · Bulk only' : ''}</p>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px]" data-testid="ig-workspace">
          {/* Left: details & editing */}
          <div className="space-y-5">
            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 gap-3">
                  {facts.images[0] && <img {...shopThumbProps(facts.images[0])} alt="" className="h-16 w-16 shrink-0 rounded-lg border border-stone-200 object-contain" />}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-stone-900" data-testid="ig-product-name">{facts.name}</p>
                    <p className="text-xs text-stone-500">
                      <span className="font-bold text-stone-900" data-testid="ig-product-price">{facts.tiers.length ? tierSummary(facts) : naira(facts.retailPrice)}</span>
                      {facts.bulkOnly && <> · Bulk purchase only</>}
                      {facts.categoryName && <> · {facts.categoryName}</>}
                    </p>
                    <a href={facts.url} target="_blank" rel="noreferrer" className="text-[11px] text-[#c46f00] underline">View on website</a>
                  </div>
                </div>
                <button type="button" onClick={() => { setProductId(null); setSettings(null); setRendered([]); }} className="shrink-0 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-600">Change product</button>
              </div>
              <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg bg-stone-50 p-2"><dt className="text-stone-500">Colours</dt><dd className="font-semibold text-stone-800" data-testid="ig-colours">{facts.colors.length ? facts.colors.map((c) => c.name).join(', ') : 'None listed'}</dd></div>
                <div className="rounded-lg bg-stone-50 p-2"><dt className="text-stone-500">Sizes</dt><dd className="font-semibold text-stone-800" data-testid="ig-sizes">{facts.sizes.length ? facts.sizes.join(', ') : 'None listed'}</dd></div>
                <div className="rounded-lg bg-stone-50 p-2"><dt className="text-stone-500">Photos</dt><dd className="font-semibold text-stone-800">{facts.images.length}</dd></div>
                <div className="rounded-lg bg-stone-50 p-2"><dt className="text-stone-500">Shipping</dt><dd className="font-semibold text-stone-800">{[facts.shipping.air && 'Air', facts.shipping.sea && 'Sea'].filter(Boolean).join(' / ') || 'Not set'}</dd></div>
              </dl>
              {alreadyPublished && (
                <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-800" data-testid="ig-already-published">
                  Already published on {fmtDate(alreadyPublished.published_at)}.{' '}
                  {alreadyPublished.permalink && <a href={alreadyPublished.permalink} target="_blank" rel="noreferrer" className="font-semibold underline">View post</a>}
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <h3 className="mb-2 text-sm font-bold text-stone-900">Product photos</h3>
              {facts.images.length === 0 && <p className="text-xs text-stone-500">This product has no photos. The first slide will show the Dainty Import logo instead.</p>}
              <p className="mb-2 text-[11px] text-stone-500">Tap a photo to use it on the first slide. Tick up to 4 for the photo slide.</p>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {facts.images.map((url, i) => {
                  const isMain = settings.mainImage === url;
                  const inGrid = settings.photoImages.includes(url);
                  return (
                    <div key={url} className={`relative overflow-hidden rounded-lg border-2 ${isMain ? 'border-[#fa9d26]' : 'border-stone-200'}`}>
                      <button type="button" onClick={() => updateSettings({ mainImage: url })} className="block aspect-square w-full bg-stone-50" aria-label={`Use photo ${i + 1} as main photo`}>
                        <img {...shopThumbProps(url)} alt="" loading="lazy" className="h-full w-full object-contain" />
                      </button>
                      {isMain && <span className="absolute left-1 top-1 rounded bg-[#fa9d26] px-1 text-[9px] font-bold text-white">MAIN</span>}
                      <label className="absolute bottom-1 right-1 flex items-center rounded bg-white/90 p-0.5">
                        <input
                          type="checkbox"
                          checked={inGrid}
                          aria-label={`Show photo ${i + 1} on photo slide`}
                          onChange={(e) => {
                            const next = e.target.checked ? [...settings.photoImages, url].slice(-4) : settings.photoImages.filter((u) => u !== url);
                            updateSettings({ photoImages: next });
                          }}
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
              {facts.colors.length > 0 && (
                <label className="mt-3 flex items-center gap-2 text-xs text-stone-700">
                  <input type="checkbox" checked={settings.useColorImages} onChange={(e) => updateSettings({ useColorImages: e.target.checked })} />
                  Show each colour with its matching product photo (the same photo the shop shows for that colour)
                </label>
              )}
              {facts.colors.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {facts.colors.map((c) => {
                    const sw = swatchFor(c.name);
                    return (
                      <span key={c.name} className="inline-flex items-center gap-1 rounded-full border border-stone-200 px-2 py-0.5 text-[11px] text-stone-700">
                        {sw && <span className="h-3 w-3 rounded-full border border-stone-300" style={{ background: sw }} />}{c.name}
                      </span>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <h3 className="mb-1 text-sm font-bold text-stone-900">Slides</h3>
              <p className="mb-3 text-[11px] text-stone-500">Only slides with real product information are offered. Remove any you don&apos;t need.</p>
              <ul className="space-y-2">
                {possibleKeys.map((k) => {
                  const included = !settings.removed.includes(k);
                  const idx = slideKeys.indexOf(k);
                  return (
                    <li key={k} className={`rounded-xl border p-3 ${included ? 'border-stone-200' : 'border-dashed border-stone-200 bg-stone-50 opacity-70'}`} data-testid={`ig-slide-row-${k}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button type="button" disabled={!included} onClick={() => setCurrent(idx)} className="text-left text-sm font-semibold text-stone-900">
                          {included ? `${idx + 1}. ` : ''}{SLIDE_LABELS[k]}
                        </button>
                        <div className="flex gap-1.5">
                          {included && (
                            <button type="button" onClick={() => regenerateSlide(k)} className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-600" title="Redraw this slide">
                              <RefreshCw className="h-3 w-3" /> Regenerate
                            </button>
                          )}
                          {k !== 'intro' && (
                            <button
                              type="button"
                              onClick={() => updateSettings({ removed: included ? [...settings.removed, k] : settings.removed.filter((x) => x !== k) })}
                              className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${included ? 'border border-stone-200 text-stone-600 hover:text-red-600' : 'bg-stone-900 text-white'}`}
                            >
                              {included ? 'Remove' : 'Add back'}
                            </button>
                          )}
                        </div>
                      </div>
                      {included && (
                        <div className="mt-2 space-y-2">
                          {k === 'intro' && (
                            <>
                              <TextField label="Product name on slide" value={settings.texts.introTitle ?? facts.name} edited={settings.texts.introTitle !== undefined} onChange={(v) => updateText('introTitle', v)} onReset={() => resetText('introTitle')} />
                              <TextField label="Small line under the name" value={settings.texts.introTagline ?? (facts.categoryName || '')} edited={settings.texts.introTagline !== undefined} onChange={(v) => updateText('introTagline', v)} onReset={() => resetText('introTagline')} />
                            </>
                          )}
                          {k === 'photos' && <TextField label="Heading" value={settings.texts.photosTitle ?? 'A closer look'} edited={settings.texts.photosTitle !== undefined} onChange={(v) => updateText('photosTitle', v)} onReset={() => resetText('photosTitle')} />}
                          {k === 'colors' && <TextField label="Heading" value={settings.texts.colorsTitle ?? 'Available colours'} edited={settings.texts.colorsTitle !== undefined} onChange={(v) => updateText('colorsTitle', v)} onReset={() => resetText('colorsTitle')} />}
                          {k === 'specs' && <TextField label="Heading" value={settings.texts.specsTitle ?? 'Sizes & specifications'} edited={settings.texts.specsTitle !== undefined} onChange={(v) => updateText('specsTitle', v)} onReset={() => resetText('specsTitle')} />}
                          {k === 'description' && (
                            <>
                              <TextField label="Heading" value={settings.texts.descriptionTitle ?? 'About this product'} edited={settings.texts.descriptionTitle !== undefined} onChange={(v) => updateText('descriptionTitle', v)} onReset={() => resetText('descriptionTitle')} />
                              <TextField multiline label="Description (shortened for the slide if needed)" value={settings.texts.descriptionBody ?? facts.description} edited={settings.texts.descriptionBody !== undefined} onChange={(v) => updateText('descriptionBody', v)} onReset={() => resetText('descriptionBody')} />
                            </>
                          )}
                          {k === 'order' && <TextField label="Heading" value={settings.texts.orderTitle ?? 'How to order'} edited={settings.texts.orderTitle !== undefined} onChange={(v) => updateText('orderTitle', v)} onReset={() => resetText('orderTitle')} />}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          {/* Right: preview, caption, publish */}
          <div className="space-y-5 lg:sticky lg:top-20 lg:self-start">
            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" data-testid="ig-preview">
              <div className="mb-2 flex items-center justify-between text-xs text-stone-500">
                <span className="font-semibold text-stone-900">Preview</span>
                <span>{rendering ? <><Loader2 className="inline h-3 w-3 animate-spin" /> Drawing…</> : `Slide ${Math.min(current + 1, rendered.length)} of ${rendered.length} · 1080 × 1350`}</span>
              </div>
              <div className="relative overflow-hidden rounded-xl border border-stone-200 bg-stone-50" style={{ aspectRatio: '4 / 5' }}>
                {rendered[current] ? (
                  <img src={rendered[current].preview} alt={SLIDE_LABELS[rendered[current].key]} className="h-full w-full object-contain" data-testid="ig-preview-image" data-slide={rendered[current].key} />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-stone-400"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating slides…</div>
                )}
                {rendered.length > 1 && (
                  <>
                    <button type="button" onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow disabled:opacity-30" aria-label="Previous slide"><ChevronLeft className="h-5 w-5" /></button>
                    <button type="button" onClick={() => setCurrent((c) => Math.min(rendered.length - 1, c + 1))} disabled={current >= rendered.length - 1} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow disabled:opacity-30" aria-label="Next slide"><ChevronRight className="h-5 w-5" /></button>
                  </>
                )}
              </div>
              <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                {rendered.map((r, i) => (
                  <button key={r.key} type="button" onClick={() => setCurrent(i)} className={`w-12 shrink-0 overflow-hidden rounded-md border-2 ${i === current ? 'border-[#fa9d26]' : 'border-transparent'}`} aria-label={`Show slide ${i + 1}`}>
                    <img src={r.preview} alt="" className="aspect-[4/5] w-full object-cover" />
                  </button>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-bold text-stone-900">Caption</h3>
                <button type="button" onClick={() => { setCaption(buildCaption(facts, settings)); setCaptionEdited(false); }} className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#c46f00]">
                  <RefreshCw className="h-3 w-3" /> {captionEdited ? 'Rewrite from product' : 'Refresh'}
                </button>
              </div>
              <textarea
                value={caption}
                onChange={(e) => { setCaption(e.target.value); setCaptionEdited(true); }}
                rows={12}
                className="w-full rounded-xl border border-stone-200 p-3 text-sm leading-relaxed outline-none focus:border-[#fa9d26]"
                data-testid="ig-caption"
              />
              <p className={`mt-1 text-right text-[11px] ${caption.length > CAPTION_MAX || hashtagCount > 30 ? 'font-bold text-red-600' : 'text-stone-500'}`}>
                {caption.length.toLocaleString()} / {CAPTION_MAX.toLocaleString()} characters · {hashtagCount} / 30 hashtags
              </p>
            </section>

            <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              {publishedResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" data-testid="ig-published">
                  <CheckCircle2 className="mr-1 inline h-4 w-4" /> Published successfully.{' '}
                  {publishedResult.permalink && <a href={publishedResult.permalink} target="_blank" rel="noreferrer" className="font-semibold underline">View on Instagram</a>}
                </div>
              )}
              <button type="button" onClick={saveCarousel} disabled={saving || rendering || publishing} className="flex w-full items-center justify-center gap-2 rounded-xl border border-stone-300 px-4 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-60" data-testid="ig-save">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {isSaved ? 'Saved · update caption' : 'Save carousel'}
              </button>
              {isSaved && <p className="text-center text-[11px] text-emerald-700"><CheckCircle2 className="mr-0.5 inline h-3 w-3" /> Slides saved and ready to reuse</p>}
              <button
                type="button"
                onClick={() => { setPublishError(null); setDuplicateOf(null); setConfirmRepublish(false); setConfirmOpen(true); }}
                disabled={!connected || rendering || rendered.length === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#fa9d26] px-4 py-3 text-sm font-bold text-white hover:bg-[#e68a15] disabled:cursor-not-allowed disabled:opacity-50"
                data-testid="ig-review-publish"
              >
                <Send className="h-4 w-4" /> Review &amp; publish to Instagram
              </button>
              {!connected && <p className="text-center text-[11px] text-stone-500">Connect Instagram above to publish.</p>}
            </section>
          </div>
        </div>
      )}

      {/* Final confirmation */}
      {confirmOpen && facts && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" data-testid="ig-confirm">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-stone-900">Publish to @{status?.connection?.username}?</h3>
              <button type="button" onClick={() => !publishing && setConfirmOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>
            <div className="mb-3 flex gap-1.5 overflow-x-auto">
              {rendered.map((r) => <img key={r.key} src={r.preview} alt="" className="w-20 shrink-0 rounded-md border border-stone-200" />)}
            </div>
            <p className="mb-1 text-xs text-stone-500">{rendered.length} {rendered.length === 1 ? 'image post' : 'slide carousel'} · {facts.name}</p>
            <p className="mb-3 max-h-32 overflow-y-auto whitespace-pre-line rounded-lg bg-stone-50 p-2 text-xs text-stone-700">{caption}</p>
            {publishError && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700" data-testid="ig-publish-error">
                <AlertCircle className="mr-1 inline h-3 w-3" /> {publishError}
              </div>
            )}
            {duplicateOf && (
              <label className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">
                <input type="checkbox" checked={confirmRepublish} onChange={(e) => setConfirmRepublish(e.target.checked)} className="mt-0.5" data-testid="ig-confirm-republish" />
                <span>I know this product is already on Instagram{duplicateOf.permalink ? <> (<a href={duplicateOf.permalink} target="_blank" rel="noreferrer" className="underline">view post</a>)</> : null}. Publish it again.</span>
              </label>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmOpen(false)} disabled={publishing} className="flex-1 rounded-xl border border-stone-200 px-4 py-2.5 text-sm font-semibold text-stone-700">Cancel</button>
              <button type="button" onClick={publish} disabled={publishing || (!!duplicateOf && !confirmRepublish)} className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-[#fa9d26] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" data-testid="ig-publish-now">
                {publishing ? <><Loader2 className="h-4 w-4 animate-spin" /> Publishing… <Clock className="h-3 w-3" /></> : <><Send className="h-4 w-4" /> {publishError && !duplicateOf ? 'Retry publishing' : 'Publish now'}</>}
              </button>
            </div>
            <p className="mt-2 text-center text-[11px] text-stone-500">Only shows success once Instagram confirms the post is live.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function TextField({ label, value, edited, onChange, onReset, multiline }: { label: string; value: string; edited: boolean; onChange: (v: string) => void; onReset: () => void; multiline?: boolean }) {
  return (
    <label className="block text-[11px] text-stone-500">
      <span className="flex items-center justify-between">
        {label}
        {edited && <button type="button" onClick={onReset} className="font-semibold text-[#c46f00]">Use product data</button>}
      </span>
      {multiline ? (
        <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={5} className="mt-1 w-full rounded-lg border border-stone-200 p-2 text-sm text-stone-900 outline-none focus:border-[#fa9d26]" />
      ) : (
        <input value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm text-stone-900 outline-none focus:border-[#fa9d26]" />
      )}
    </label>
  );
}
