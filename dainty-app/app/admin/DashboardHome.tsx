'use client';

import { useEffect, useMemo, useState } from 'react';
import VisitorsPanel from './VisitorsPanel';
import { ArrowRight, ChevronDown, CreditCard, Package, ShoppingBag, Users } from 'lucide-react';

type DashOrder = {
  id: string;
  status?: string | null;
  total_amount?: number | null;
  total_pieces?: number | null;
  created_at?: string | null;
  payment_date?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  shipping_method?: string | null;
  items?: { quantity?: number }[] | null;
};

type Range = '7d' | '30d' | '12m';

const PAID_STATUSES = ['paid', 'ordered', 'shipped', 'delayed', 'waiting_for_clearance', 'ready_for_delivery', 'delivered'];

function isPaid(o: DashOrder) {
  const s = String(o.status || '').toLowerCase().trim();
  return PAID_STATUSES.includes(s) || Boolean(o.payment_date);
}

function orderDate(o: DashOrder) {
  const raw = o.payment_date || o.created_at;
  const t = raw ? new Date(raw).getTime() : NaN;
  return isNaN(t) ? null : t;
}

function naira(n: number) {
  return `₦${Math.round(n).toLocaleString()}`;
}

function pctChange(curr: number, prev: number) {
  if (prev === 0) return curr > 0 ? null : 0;
  return ((curr - prev) / prev) * 100;
}

const STATUS_LABEL: Record<string, string> = {
  unpaid: 'Pending payment',
  pending: 'Pending payment',
  awaiting_confirmation: 'Confirm payment',
  paid: 'Paid',
  ordered: 'Ordered (China)',
  shipped: 'In transit',
  delayed: 'Delayed',
  waiting_for_clearance: 'Waiting clearance',
  ready_for_delivery: 'Ready in Nigeria',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export default function DashboardHome({
  orders,
  productCount,
  categoryCount,
  customerCount,
  onOpenOrders,
  onConfirmPayments,
  onAddProduct,
}: {
  orders: DashOrder[];
  productCount: number;
  categoryCount: number;
  customerCount: number;
  onOpenOrders: () => void;
  onConfirmPayments: () => void;
  onAddProduct: () => void;
}) {
  const [range, setRange] = useState<Range>('12m');
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(t);
  }, []);

  const data = useMemo(() => {
    const now = new Date(nowMs ?? 0);
    const buckets: { label: string; start: number; end: number; revenue: number; orders: number }[] = [];
    if (range === '12m') {
      for (let i = 11; i >= 0; i--) {
        const s = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const e = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
        buckets.push({ label: s.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), start: s.getTime(), end: e.getTime(), revenue: 0, orders: 0 });
      }
    } else {
      const days = range === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
        buckets.push({ label: s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), start: s.getTime(), end: e.getTime(), revenue: 0, orders: 0 });
      }
    }
    const periodStart = buckets[0].start;
    const periodEnd = buckets[buckets.length - 1].end;
    const span = periodEnd - periodStart;
    const prevStart = periodStart - span;

    let revenue = 0, prevRevenue = 0, paidCount = 0, prevPaidCount = 0, pieces = 0, prevPieces = 0;
    let allOrders = 0, prevAllOrders = 0;
    for (const o of orders) {
      const status = String(o.status || '').toLowerCase();
      if (status === 'cancelled') continue;
      const t = orderDate(o);
      if (t === null) continue;
      const created = o.created_at ? new Date(o.created_at).getTime() : t;
      if (created >= periodStart && created < periodEnd) allOrders++;
      else if (created >= prevStart && created < periodStart) prevAllOrders++;
      if (!isPaid(o)) continue;
      const amt = Number(o.total_amount) || 0;
      const pcs = Number(o.total_pieces) || (o.items || []).reduce((s, i) => s + (Number(i.quantity) || 1), 0);
      if (t >= periodStart && t < periodEnd) {
        revenue += amt; paidCount++; pieces += pcs;
        const b = buckets.find((x) => t >= x.start && t < x.end);
        if (b) { b.revenue += amt; b.orders++; }
      } else if (t >= prevStart && t < periodStart) {
        prevRevenue += amt; prevPaidCount++; prevPieces += pcs;
      }
    }
    const awaiting = orders.filter((o) => String(o.status || '').toLowerCase() === 'awaiting_confirmation');
    const awaitingAmount = awaiting.reduce((s, o) => s + (Number(o.total_amount) || 0), 0);
    return { buckets, revenue, prevRevenue, paidCount, prevPaidCount, pieces, prevPieces, allOrders, prevAllOrders, awaiting, awaitingAmount };
  }, [orders, range, nowMs]);

  const recent = useMemo(
    () => [...orders].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()).slice(0, 6),
    [orders]
  );

  // Chart geometry
  const W = 720, H = 220, padL = 24, padR = 44, padT = 12, padB = 26;
  const maxVal = Math.max(...data.buckets.map((b) => b.revenue), 1);
  const niceMax = (() => {
    const pow = Math.pow(10, Math.floor(Math.log10(maxVal)));
    return Math.ceil(maxVal / pow) * pow;
  })();
  const xFor = (i: number) => padL + (i * (W - padL - padR)) / Math.max(data.buckets.length - 1, 1);
  const yFor = (v: number) => padT + (1 - v / niceMax) * (H - padT - padB);
  const pts = data.buckets.map((b, i) => [xFor(i), yFor(b.revenue)] as const);
  const linePath = pts.reduce((acc, [x, y], i) => {
    if (i === 0) return `M${x},${y}`;
    const [px, py] = pts[i - 1];
    const cx = (px + x) / 2;
    return `${acc} C${cx},${py} ${cx},${y} ${x},${y}`;
  }, '');
  const areaPath = `${linePath} L${xFor(data.buckets.length - 1)},${H - padB} L${xFor(0)},${H - padB} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => niceMax * f);
  const labelEvery = data.buckets.length > 12 ? Math.ceil(data.buckets.length / 8) : 1;

  const compact = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}K` : `${Math.round(v)}`);

  const stats: { label: string; value: string; change: number | null | undefined; note?: string; highlight?: boolean }[] = [
    { label: 'Total Revenue', value: naira(data.revenue), change: pctChange(data.revenue, data.prevRevenue), highlight: true },
    { label: 'Paid Orders', value: data.paidCount.toLocaleString(), change: pctChange(data.paidCount, data.prevPaidCount) },
    { label: 'Pieces Sold', value: data.pieces.toLocaleString(), change: pctChange(data.pieces, data.prevPieces) },
    { label: 'Orders Placed', value: data.allOrders.toLocaleString(), change: pctChange(data.allOrders, data.prevAllOrders) },
    { label: 'Awaiting Confirmation', value: data.awaiting.length.toLocaleString(), change: undefined, note: naira(data.awaitingAmount) },
    { label: 'Products Live', value: productCount.toLocaleString(), change: undefined, note: `${categoryCount} categories` },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-stone-900">Analytics Dashboard</h2>
          <p className="text-xs text-stone-500">Sales from confirmed payments across your Dainty store.</p>
        </div>
        <div className="relative w-fit">
          <select
            value={range}
            onChange={(e) => setRange(e.target.value as Range)}
            className="appearance-none rounded-full border border-stone-200 bg-white py-2 pl-7 pr-9 text-xs font-semibold text-stone-800 shadow-2xs focus:outline-none"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="12m">Last 12 months</option>
          </select>
          <span className="pointer-events-none absolute left-3 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-emerald-500" />
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
        </div>
      </div>

      {data.awaiting.length > 0 && (
        <button
          type="button"
          onClick={onConfirmPayments}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left transition hover:bg-amber-100"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fa9d26] text-white"><CreditCard className="h-4 w-4" /></span>
            <span>
              <span className="block text-sm font-bold text-stone-900">{data.awaiting.length} payment{data.awaiting.length === 1 ? '' : 's'} waiting for confirmation</span>
              <span className="block text-xs text-stone-600">{naira(data.awaitingAmount)} in transfers to review</span>
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-stone-700" />
        </button>
      )}

      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-[#fdf7ef]">
        <div className="flex items-center justify-between px-4 py-3">
          <h3 className="text-sm font-semibold text-stone-900">Live Sales</h3>
          <span className="rounded-full border border-stone-200 bg-white px-3 py-1 text-[11px] font-semibold text-stone-600">
            {range === '12m' ? 'Monthly' : 'Daily'}
          </span>
        </div>
        <div className="rounded-t-2xl bg-white px-2 pb-2 pt-3 sm:px-4">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full" preserveAspectRatio="none" role="img" aria-label="Revenue chart">
            <defs>
              <linearGradient id="dainty-area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#fa9d26" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#fa9d26" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={yFor(t)} y2={yFor(t)} stroke="#eceae7" strokeWidth="1" />
                <text x={W - padR + 6} y={yFor(t) + 3} fontSize="10" fill="#8a8580">{compact(t)}</text>
              </g>
            ))}
            <path d={areaPath} fill="url(#dainty-area)" />
            <path d={linePath} fill="none" stroke="#e68c1d" strokeWidth="2.25" strokeLinejoin="round" />
            {data.buckets.map((b, i) =>
              i % labelEvery === 0 || i === data.buckets.length - 1 ? (
                <text key={b.label + i} x={xFor(i)} y={H - 8} fontSize="10" fill="#8a8580" textAnchor="middle">{b.label}</text>
              ) : null
            )}
          </svg>
        </div>
      </section>

      <section className="grid grid-cols-2 overflow-hidden rounded-2xl border border-stone-200 bg-white sm:grid-cols-3 xl:grid-cols-6">
        {stats.map((s) => (
          <div
            key={s.label}
            className={`border-b border-r border-stone-100 p-4 ${s.highlight ? 'bg-stone-900 text-white' : ''}`}
          >
            <p className={`text-xs ${s.highlight ? 'text-stone-300' : 'text-stone-500'}`}>{s.label}</p>
            <p className={`mt-1 truncate text-xl font-bold ${s.highlight ? 'text-[#fa9d26]' : 'text-stone-900'}`}>{s.value}</p>
            {s.change !== undefined ? (
              <p className="mt-1 text-[11px]">
                <span className={s.change === null || s.change >= 0 ? (s.highlight ? 'text-emerald-300' : 'text-emerald-600') : 'text-red-500'}>
                  {s.change === null ? 'New' : `${s.change >= 0 ? '+' : ''}${s.change.toFixed(1)}%`}
                </span>
                <span className={s.highlight ? 'text-stone-400' : 'text-stone-400'}> from last period</span>
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-stone-400">{s.note}</p>
            )}
          </div>
        ))}
      </section>

      <VisitorsPanel range={range} />

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-2xl border border-stone-200 bg-white lg:col-span-2">
          <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-stone-900">Recent Orders</h3>
            <button type="button" onClick={onOpenOrders} className="inline-flex items-center gap-1 text-xs font-semibold text-[#e68c1d] hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {recent.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-stone-500">No orders yet. New checkouts show up here.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {recent.map((o) => {
                const s = String(o.status || 'unpaid').toLowerCase();
                return (
                  <li key={o.id}>
                    <button type="button" onClick={onOpenOrders} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-stone-50">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-bold text-stone-700">
                        {(o.customer_name || '?').trim().charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-stone-900">{o.customer_name || 'Customer'} <span className="font-mono font-normal text-stone-400">#{o.id}</span></span>
                        <span className="block truncate text-[11px] text-stone-500">
                          {o.created_at ? new Date(o.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''} · {(o.shipping_method || 'air').toUpperCase()}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block text-xs font-bold text-stone-900">{naira(Number(o.total_amount) || 0)}</span>
                        <span className={`block text-[10px] font-semibold ${s === 'awaiting_confirmation' ? 'text-amber-700' : isPaid(o) ? 'text-emerald-700' : s === 'cancelled' ? 'text-red-600' : 'text-stone-500'}`}>
                          {STATUS_LABEL[s] || s.replaceAll('_', ' ')}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-stone-900">Quick Actions</h3>
          {[
            { label: 'Add Product', icon: ShoppingBag, onClick: onAddProduct },
            { label: 'Manage Orders', icon: Package, onClick: onOpenOrders },
            { label: 'Confirm Payments', icon: CreditCard, onClick: onConfirmPayments },
          ].map((a) => (
            <button key={a.label} type="button" onClick={a.onClick} className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-100">
              <span className="flex items-center gap-2"><a.icon className="h-4 w-4 text-[#e68c1d]" />{a.label}</span>
              <ArrowRight className="h-3.5 w-3.5 text-stone-400" />
            </button>
          ))}
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-stone-200 px-3 py-2.5 text-xs text-stone-600">
            <Users className="h-4 w-4 text-stone-400" /> {customerCount} saved customer{customerCount === 1 ? '' : 's'}
          </div>
        </section>
      </div>
    </div>
  );
}
