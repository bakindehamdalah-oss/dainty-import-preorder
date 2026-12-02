'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import { supabase } from '../../lib/supabase';

type Range = '7d' | '30d' | '12m';

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function lagosToday() {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  } catch {
    return ymd(new Date());
  }
}

export default function VisitorsPanel({ range }: { range: Range }) {
  const [rows, setRows] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  // Buckets in Lagos calendar days
  const plan = useMemo(() => {
    const [y, m, d] = lagosToday().split('-').map(Number);
    const buckets: { label: string; from: string; to: string }[] = [];
    if (range === '12m') {
      for (let i = 11; i >= 0; i--) {
        const s = new Date(y, m - 1 - i, 1);
        const e = new Date(y, m - i, 0);
        buckets.push({ label: s.toLocaleDateString('en-GB', { month: 'short' }), from: ymd(s), to: ymd(e) });
      }
    } else {
      const days = range === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const s = new Date(y, m - 1, d - i);
        buckets.push({ label: s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), from: ymd(s), to: ymd(s) });
      }
    }
    const first = new Date(buckets[0].from + 'T00:00:00');
    const last = new Date(buckets[buckets.length - 1].to + 'T00:00:00');
    const spanDays = Math.round((last.getTime() - first.getTime()) / 86400000) + 1;
    const prevFrom = new Date(first.getFullYear(), first.getMonth(), first.getDate() - spanDays);
    const prevTo = new Date(first.getFullYear(), first.getMonth(), first.getDate() - 1);
    return { buckets, from: buckets[0].from, to: buckets[buckets.length - 1].to, prevFrom: ymd(prevFrom), prevTo: ymd(prevTo), today: ymd(new Date(y, m - 1, d)) };
  }, [range]);

  useEffect(() => {
    let active = true;
    supabase.rpc('get_visitor_stats', { p_from: plan.prevFrom, p_to: plan.to }).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        const missing = error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');
        setStatus(missing ? 'missing' : 'error');
        return;
      }
      const map: Record<string, number> = {};
      for (const r of (data as { day: string; visitors: number }[]) || []) map[String(r.day).slice(0, 10)] = Number(r.visitors) || 0;
      setRows(map);
      setStatus('ready');
    });
    return () => {
      active = false;
    };
  }, [plan]);

  const sumBetween = (from: string, to: string) =>
    Object.entries(rows).reduce((s, [k, v]) => (k >= from && k <= to ? s + v : s), 0);

  const values = plan.buckets.map((b) => sumBetween(b.from, b.to));
  const total = values.reduce((a, b) => a + b, 0);
  const prev = sumBetween(plan.prevFrom, plan.prevTo);
  const today = rows[plan.today] || 0;
  const change = prev === 0 ? (total > 0 ? null : 0) : ((total - prev) / prev) * 100;
  const max = Math.max(...values, 1);
  const labelEvery = values.length > 12 ? Math.ceil(values.length / 8) : 1;

  return (
    <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Eye className="h-4 w-4 text-[#e68c1d]" /> Website Visitors
        </h3>
        <span className="rounded-full border border-stone-200 bg-white px-3 py-1 text-[11px] font-semibold text-stone-600">
          {range === '12m' ? 'Monthly' : 'Daily'}
        </span>
      </div>

      {status === 'missing' ? (
        <p className="px-4 py-6 text-center text-xs text-stone-500">
          Visitor counting isn&apos;t switched on yet. Run <span className="font-mono">supabase/visitor-analytics.sql</span> in Supabase to start counting.
        </p>
      ) : status === 'error' ? (
        <p className="px-4 py-6 text-center text-xs text-stone-500">Visitor numbers couldn&apos;t be loaded right now.</p>
      ) : (
        <div className="grid gap-4 p-4 sm:grid-cols-[180px_1fr]">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-1">
            <div>
              <p className="text-xs text-stone-500">Visitors this period</p>
              <p className="text-2xl font-bold text-stone-900">{status === 'loading' ? '…' : total.toLocaleString()}</p>
              {status === 'ready' && (
                <p className="text-[11px]">
                  <span className={change === null || change >= 0 ? 'text-emerald-600' : 'text-red-500'}>
                    {change === null ? 'New' : `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`}
                  </span>
                  <span className="text-stone-400"> from last period</span>
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-stone-500">Visitors today</p>
              <p className="text-2xl font-bold text-stone-900">{status === 'loading' ? '…' : today.toLocaleString()}</p>
              <p className="text-[11px] text-stone-400">Each visitor counted once a day</p>
            </div>
          </div>
          <div className="flex h-40 items-end gap-[3px]">
            {values.map((v, i) => (
              <div key={plan.buckets[i].from} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <div
                  className="w-full rounded-t bg-[#fa9d26]/80"
                  style={{ height: `${Math.max((v / max) * 100, v > 0 ? 4 : 1)}%` }}
                  title={`${plan.buckets[i].label}: ${v} visitor${v === 1 ? '' : 's'}`}
                />
                <span className="h-3 truncate text-[9px] text-stone-400">
                  {i % labelEvery === 0 || i === values.length - 1 ? plan.buckets[i].label : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
