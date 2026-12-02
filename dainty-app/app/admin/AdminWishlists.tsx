'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Heart, RefreshCw, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';

type WishRow = {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  created_at: string;
  item_count: number;
  last_added: string | null;
  items: { product_id: string; title: string; created_at: string }[];
};

function fmtPhone(p: string) {
  return p.startsWith('234') ? `0${p.slice(3)}` : p;
}

function fmtDate(d: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function AdminWishlists() {
  const [rows, setRows] = useState<WishRow[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  async function load(showLoading = true) {
    if (showLoading) setStatus('loading');
    const { data, error } = await supabase.rpc('wishlist_admin_overview');
    if (error) {
      const missing = error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');
      setStatus(missing ? 'missing' : 'error');
      return;
    }
    setRows((data as WishRow[]) || []);
    setStatus('ready');
  }

  useEffect(() => {
    let active = true;
    supabase.rpc('wishlist_admin_overview').then(({ data, error }) => {
      if (!active) return;
      if (error) {
        const missing = error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');
        setStatus(missing ? 'missing' : 'error');
        return;
      }
      setRows((data as WishRow[]) || []);
      setStatus('ready');
    });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        fmtPhone(r.phone).includes(q.replace(/\s/g, '')) ||
        r.items.some((i) => i.title.toLowerCase().includes(q))
    );
  }, [rows, query]);

  const totalSaved = rows.reduce((s, r) => s + Number(r.item_count || 0), 0);

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <p className="text-xs text-stone-500">Customers with a wishlist</p>
          <p className="text-2xl font-bold text-stone-900">{rows.length}</p>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <p className="text-xs text-stone-500">Products saved</p>
          <p className="text-2xl font-bold text-stone-900">{totalSaved}</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Heart className="h-4 w-4 text-[#fa9d26]" /> Customer Wishlists
          </h3>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-lg border border-stone-200 px-2 py-1.5">
              <Search className="h-3.5 w-3.5 text-stone-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, phone or product"
                className="w-36 text-xs outline-none sm:w-48"
              />
            </label>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
        </div>

        {status === 'missing' ? (
          <p className="px-4 py-8 text-center text-xs text-stone-500">
            Wishlists aren&apos;t switched on yet. Run <span className="font-mono">supabase/wishlist.sql</span> in Supabase.
          </p>
        ) : status === 'error' ? (
          <p className="px-4 py-8 text-center text-xs text-stone-500">Wishlists couldn&apos;t be loaded right now.</p>
        ) : status === 'loading' ? (
          <p className="px-4 py-8 text-center text-xs text-stone-500">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-stone-500">No wishlists yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-stone-50 text-[11px] uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-4 py-2 font-semibold">Customer</th>
                  <th className="px-4 py-2 font-semibold">Phone</th>
                  <th className="px-4 py-2 font-semibold">Saved</th>
                  <th className="hidden px-4 py-2 font-semibold sm:table-cell">Last added</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <Fragment key={r.id}>
                    <tr
                      className="cursor-pointer border-t border-stone-100 hover:bg-stone-50"
                      onClick={() => setOpen(open === r.id ? null : r.id)}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-stone-900">{r.full_name}</div>
                        {r.email && <div className="text-[11px] text-stone-500">{r.email}</div>}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <a href={`https://wa.me/${r.phone}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-stone-700 hover:text-[#b86200]">
                          {fmtPhone(r.phone)}
                        </a>
                      </td>
                      <td className="px-4 py-2.5 font-bold text-stone-900">{r.item_count}</td>
                      <td className="hidden px-4 py-2.5 text-stone-500 sm:table-cell">{fmtDate(r.last_added)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <ChevronDown className={`ml-auto h-4 w-4 text-stone-400 transition ${open === r.id ? 'rotate-180' : ''}`} />
                      </td>
                    </tr>
                    {open === r.id && (
                      <tr className="bg-stone-50/60">
                        <td colSpan={5} className="px-4 pb-3 pt-1">
                          {r.items.length === 0 ? (
                            <p className="text-[11px] text-stone-500">No saved products.</p>
                          ) : (
                            <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
                              {r.items.map((i) => (
                                <li key={i.product_id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                                  <span className="truncate text-stone-800">{i.title}</span>
                                  <span className="shrink-0 text-[11px] text-stone-500">{fmtDate(i.created_at)}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[11px] text-stone-400">Phone numbers are as entered by customers and are not SMS verified.</p>
    </section>
  );
}
