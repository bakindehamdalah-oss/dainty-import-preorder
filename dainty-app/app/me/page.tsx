'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import { fetchOrdersByIds, findOrders } from '../../lib/orderApi';
import { WhatsAppIcon } from '../components/WhatsAppIcon';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Grid,
  Heart,
  Home,
  LayoutDashboard,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  MessageCircle,
  Package,
  PackagePlus,
  Pencil,
  Phone,
  Plane,
  RefreshCw,
  Search,
  ShieldCheck,
  Ship,
  ShoppingBag,
  Star,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import ReviewModal from '../components/ReviewModal';
import {
  addPastItemToCart,
  getAllSavedReviews,
  getReviewKey,
  ProductReview,
} from '../../lib/reviews';
import { shopThumbProps } from '../../lib/shopImage';
import {
  fetchAccountOrders,
  openWishlistSignup,
  sendEmailLoginCode,
  updateAccountProfile,
  verifyEmailLoginCode,
  useWishlist,
  verifyWithOrder,
} from '../../lib/wishlist';
import MyWishlist from './MyWishlist';

type OrderItem = {
  productId: string;
  title: string;
  price: number;
  quantity: number;
  selectedSize?: string | null;
  selectedColor?: string | null;
  selectedImage?: string | null;
  estShippingAir?: number | null;
  estShippingSea?: number | null;
};

type Preorder = {
  id: string;
  items: OrderItem[];
  total_pieces: number;
  total_amount: number;
  mode?: 'retail' | 'wholesale';
  shipping_method?: 'air' | 'sea';
  est_shipping_fee?: number;
  final_shipping_fee?: number;
  shipping_timeline?: string;
  shipping_batch?: string;
  status?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_address?: string;
  customer_city?: string;
  created_at?: string;
  payment_date?: string;
  china_ordered_at?: string;
  shipped_at?: string;
  ready_at?: string;
  delivered_at?: string;
  cancelled_at?: string;
  is_delayed?: boolean;
  delay_reason?: string;
  revised_arrival_date?: string;
};

type Section = 'overview' | 'orders' | 'wishlist' | 'profile' | 'support';

/** +234 80****3779 — never show a full phone number on the dashboard */
function maskPhone(raw?: string | null): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('2340')) d = '234' + d.slice(4);
  if (d.length === 11 && d.startsWith('0')) d = '234' + d.slice(1);
  if (d.length === 10) d = '234' + d;
  if (/^234\d{10}$/.test(d)) return `+234 ${d.slice(3, 5)}****${d.slice(-4)}`;
  return d.length >= 4 ? `••••${d.slice(-4)}` : null;
}

function mergeOrders(current: Preorder[], incoming: Preorder[]) {
  const map = new Map<string, Preorder>();
  current.forEach((o) => map.set(o.id, o));
  incoming.forEach((o) => map.set(o.id, o));
  return Array.from(map.values()).sort((a, b) => {
    const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return timeB - timeA;
  });
}

function rememberOrdersOnDevice(all: Preorder[], added: Preorder[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('dainty_customer_order_ids', JSON.stringify(all.map((o) => o.id)));
    added.forEach((m) => localStorage.setItem(`dainty_order_${m.id}`, JSON.stringify(m)));
  } catch {}
}

const inputCls =
  'w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#fa9d26] focus:outline-none focus:ring-2 focus:ring-[#fa9d26]/20';
const cardCls = 'rounded-2xl border border-stone-200/80 bg-white';

export default function MePage() {
  const router = useRouter();
  const wl = useWishlist();
  const [orders, setOrders] = useState<Preorder[]>([]);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<Section>('overview');
  const [activeTab, setActiveTab] = useState<'all' | 'transit' | 'delivered' | 'unpaid'>('all');
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  // Order number lookup (order number only)
  const [orderLookup, setOrderLookup] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);

  // Review Modal State
  const [activeReviewItem, setActiveReviewItem] = useState<{
    orderId: string;
    item: OrderItem;
  } | null>(null);
  const [savedReviews, setSavedReviews] = useState<Record<string, ProductReview>>({});

  // WhatsApp and store settings
  const [whatsappNumber, setWhatsappNumber] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('Valued Shopper');

  // Reorder toast message
  const [reorderNotice, setReorderNotice] = useState<string | null>(null);

  // 1. Initial Load of Saved Orders and Reviews
  useEffect(() => {
    async function initMePage() {
      setLoading(true);

      // Load settings
      try {
        const { data: sData } = await supabase
          .from('store_settings')
          .select('whatsapp_number')
          .eq('id', 1)
          .maybeSingle();
        if (sData?.whatsapp_number) {
          setWhatsappNumber(sData.whatsapp_number);
        }
      } catch (e) {
        console.warn('Could not fetch store settings:', e);
      }

      // Load saved reviews
      setSavedReviews(getAllSavedReviews());

      // Read device orders from localStorage
      const localOrdersMap = new Map<string, Preorder>();
      const trackedIds = new Set<string>();

      // Nov 27, 2026 cutoff: practice orders placed before today are cleared
      const CUTOFF_TIMESTAMP = new Date('2026-11-27T00:00:00Z').getTime();

      if (typeof window !== 'undefined') {
        const cachedName = localStorage.getItem('dainty_customer_name');
        if (cachedName) setCustomerName(cachedName);

        // Purge any local orders placed before today (Nov 27, 2026)
        try {
          const removedOrderIds = new Set<string>();
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith('dainty_order_')) {
              const raw = localStorage.getItem(key);
              if (raw) {
                const parsed = JSON.parse(raw);
                const orderTime = parsed.created_at ? new Date(parsed.created_at).getTime() : 0;
                if (orderTime > 0 && orderTime < CUTOFF_TIMESTAMP) {
                  removedOrderIds.add(parsed.id || key.replace('dainty_order_', ''));
                  localStorage.removeItem(key);
                }
              }
            }
          }
          const idsRaw = localStorage.getItem('dainty_customer_order_ids');
          if (idsRaw) {
            const arr = JSON.parse(idsRaw);
            if (Array.isArray(arr)) {
              const cleanIds = arr.filter((id) => !removedOrderIds.has(String(id)));
              localStorage.setItem('dainty_customer_order_ids', JSON.stringify(cleanIds));
            }
          }
        } catch (e) {
          console.warn('Error clearing practice orders before today:', e);
        }

        // A. From saved order IDs array
        try {
          const idsRaw = localStorage.getItem('dainty_customer_order_ids');
          if (idsRaw) {
            const arr = JSON.parse(idsRaw);
            if (Array.isArray(arr)) {
              arr.forEach((id) => trackedIds.add(String(id).trim()));
            }
          }
        } catch (e) {
          console.warn('Error reading order IDs array:', e);
        }

        // B. From all dainty_order_ keys
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith('dainty_order_')) {
              const raw = localStorage.getItem(key);
              if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.id) {
                  localOrdersMap.set(parsed.id, parsed);
                  trackedIds.add(parsed.id);
                }
              }
            }
          }
        } catch (e) {
          console.warn('Error reading individual order keys:', e);
        }
      }

      const allIds = Array.from(trackedIds);

      // Fetch live updates from Supabase
      if (allIds.length > 0) {
        try {
          const dbOrders = await fetchOrdersByIds(allIds);

          if (dbOrders && dbOrders.length > 0) {
            dbOrders.forEach((o) => {
              localOrdersMap.set(o.id, o as Preorder);
            });
          }
        } catch (err) {
          console.warn('Could not query live preorders from Supabase:', err);
        }
      }

      const sorted = Array.from(localOrdersMap.values()).sort((a, b) => {
        const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return timeB - timeA;
      });

      setOrders(sorted);
      setLoading(false);
    }

    void initMePage();
  }, []);

  // 2. Verified customers: bring in every order placed with their verified number
  useEffect(() => {
    if (!wl.verified) return;
    let active = true;
    fetchAccountOrders<Preorder>().then((found) => {
      if (!active || found.length === 0) return;
      setOrders((current) => {
        const merged = mergeOrders(current, found);
        rememberOrdersOnDevice(merged, found);
        return merged;
      });
    });
    return () => {
      active = false;
    };
  }, [wl.verified]);

  // 3. Add an order to this device by its order number
  async function handleFindOrder(e: React.FormEvent) {
    e.preventDefault();
    const query = orderLookup.trim();
    if (!query) return;
    if (!/[a-z]/i.test(query)) {
      setLookupNotice('Please enter an order number, e.g. ORD-7K3QX. To see all your orders, confirm your phone number above.');
      return;
    }
    setLookupLoading(true);
    setLookupNotice(null);
    try {
      const matches = (await findOrders(query)) as Preorder[];
      if (matches.length > 0) {
        const updated = mergeOrders(orders, matches);
        setOrders(updated);
        rememberOrdersOnDevice(updated, matches);
        setLookupNotice(`Order ${matches[0].id} added to this device.`);
        setOrderLookup('');
      } else {
        setLookupNotice('No order found with that number. Please check and try again.');
      }
    } catch (err) {
      console.warn('Error during order lookup:', err);
      setLookupNotice('Could not reach the store. Please try again or chat with us on WhatsApp.');
    } finally {
      setLookupLoading(false);
    }
  }

  // 4. Order Again Action
  function handleOrderAgain(item: OrderItem) {
    const success = addPastItemToCart({
      productId: item.productId,
      title: item.title,
      price: item.price,
      quantity: 1,
      selectedSize: item.selectedSize,
      selectedColor: item.selectedColor,
      selectedImage: item.selectedImage,
    });

    if (success) {
      setReorderNotice(`Added "${item.title}" to your cart!`);
      setTimeout(() => {
        router.push('/?openCart=1');
      }, 700);
    }
  }

  // 5. Callback when a review is saved
  function handleReviewSaved(review: ProductReview) {
    void review;
    setSavedReviews(getAllSavedReviews());
  }

  // 6. Filtered Orders based on Tab (unchanged rules)
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const s = String(o.status || 'unpaid').toLowerCase().trim();
      const isDelivered = s === 'delivered' || !!o.delivered_at;
      const isCancelled = s === 'cancelled' || !!o.cancelled_at;
      const isUnpaid = s === 'unpaid' || s === 'pending';
      const isTransit = !isDelivered && !isCancelled && !isUnpaid;

      if (activeTab === 'delivered') return isDelivered;
      if (activeTab === 'transit') return isTransit;
      if (activeTab === 'unpaid') return isUnpaid;
      return true; // 'all'
    });
  }, [orders, activeTab]);

  // Counts for tabs
  const tabCounts = useMemo(() => {
    let transit = 0;
    let delivered = 0;
    let unpaid = 0;

    orders.forEach((o) => {
      const s = String(o.status || 'unpaid').toLowerCase().trim();
      if (s === 'delivered' || o.delivered_at) delivered++;
      else if (s === 'unpaid' || s === 'pending') unpaid++;
      else if (s !== 'cancelled' && !o.cancelled_at) transit++;
    });

    return { all: orders.length, transit, delivered, unpaid };
  }, [orders]);

  // Total items purchased
  const totalPurchasedItems = useMemo(() => {
    return orders.reduce((sum, o) => sum + (o.total_pieces || (o.items ? o.items.length : 0)), 0);
  }, [orders]);

  // Profile details: saved profile first, then the customer's latest order
  const latestOrder = orders[0];
  const displayName =
    wl.name || latestOrder?.customer_name || (customerName !== 'Valued Shopper' ? customerName : null);
  const firstName = displayName ? displayName.trim().split(/\s+/)[0] : null;
  const displayLocation = wl.location || latestOrder?.customer_address?.trim() || null;
  const displayPhone = wl.phoneMasked || maskPhone(latestOrder?.customer_phone);
  const wishlistCount = wl.linked ? wl.items.length : 0;

  const whatsappHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber.replace(/[^0-9]/g, '')}?text=Hello%20Dainty%20Import`
    : 'https://wa.me/?text=Hello%20Dainty%20Import';

  // Show the sign-in screen to new visitors, and ask new email accounts for their name once
  const needsProfile = wl.ready && wl.linked && wl.emailVerified && !wl.name;
  const showWelcome = (!loading && wl.ready && !wl.linked && orders.length === 0) || needsProfile;

  function go(next: Section) {
    setSection(next);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const navItems: { id: Section; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'orders', label: 'My Orders', icon: <Package className="h-4 w-4" />, count: orders.length },
    { id: 'wishlist', label: 'My Wishlist', icon: <Heart className="h-4 w-4" />, count: wishlistCount },
    { id: 'profile', label: 'Personal Information', icon: <User className="h-4 w-4" /> },
    { id: 'support', label: 'Contact Support', icon: <MessageCircle className="h-4 w-4" /> },
  ];

  function renderOrderCard(order: Preorder) {
    const orderDate = order.created_at
      ? new Date(order.created_at).toLocaleDateString('en-NG', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : 'Recently';
    const isDelivered = !!order.delivered_at || String(order.status || '').toLowerCase().trim() === 'delivered';

    return (
      <article key={order.id} className={`${cardCls} overflow-hidden transition hover:border-[#fa9d26]/40`}>
        {/* Order Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono text-sm font-bold text-stone-900">#{order.id}</span>
              <span className="text-xs text-stone-500">{orderDate}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
              <span>{order.total_pieces || (order.items ? order.items.length : 0)} items</span>
              <span className="font-bold text-stone-900">₦{Number(order.total_amount || 0).toLocaleString()}</span>
              <span className="inline-flex items-center gap-1 font-semibold uppercase text-stone-700">
                {order.shipping_method === 'sea' ? (
                  <Ship className="h-3.5 w-3.5 text-[#fa9d26]" />
                ) : (
                  <Plane className="h-3.5 w-3.5 text-[#fa9d26]" />
                )}
                {order.shipping_method || 'Air'}
              </span>
            </div>
          </div>
          <div className="shrink-0">{getStatusBadge(order)}</div>
        </div>

        {/* Items in this Order */}
        <div className="divide-y divide-stone-100 px-4 sm:px-5">
          {(order.items || []).map((item, idx) => {
            const reviewKey = getReviewKey(item.productId, order.id, item.selectedColor, item.selectedSize);
            const savedReview = savedReviews[reviewKey];

            return (
              <div
                key={`${item.productId}-${idx}`}
                className="flex flex-col justify-between gap-2.5 py-3 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-stone-200 bg-white">
                    {item.selectedImage ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          {...shopThumbProps(item.selectedImage)}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full cursor-zoom-in object-cover"
                          onClick={() => setZoomedImage(item.selectedImage || null)}
                        />
                        <button
                          type="button"
                          onClick={() => setZoomedImage(item.selectedImage || null)}
                          className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-sm bg-black/60 text-white"
                          title="Zoom"
                        >
                          <Maximize2 className="h-2.5 w-2.5" />
                        </button>
                      </>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#fa9d26]/60">
                        <Package className="h-6 w-6" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h4 className="line-clamp-1 text-sm font-semibold text-stone-900">{item.title}</h4>
                    <div className="mt-0.5 flex flex-wrap gap-1 text-xs text-stone-500">
                      {item.selectedColor && <span>Color: {item.selectedColor}</span>}
                      {item.selectedColor && item.selectedSize && <span>•</span>}
                      {item.selectedSize && <span>Size: {item.selectedSize}</span>}
                      <span>• Qty: {item.quantity}</span>
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-stone-900">
                      ₦{(Number(item.price) * Number(item.quantity)).toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Order Again & Review (only for delivered orders) */}
                {isDelivered && (
                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => handleOrderAgain(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-800 transition hover:border-[#fa9d26] active:scale-95"
                      title="Add this item to cart again"
                    >
                      <ShoppingBag className="h-3.5 w-3.5 text-[#fa9d26]" />
                      <span>Order Again</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveReviewItem({ orderId: order.id, item })}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 ${
                        savedReview
                          ? 'border border-amber-200 bg-amber-50 text-amber-900'
                          : 'bg-[#fa9d26] text-white hover:bg-[#e68c1d]'
                      }`}
                      title="Review this individual item"
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${savedReview ? 'fill-amber-400 text-amber-500' : 'fill-white text-white'}`}
                      />
                      <span>{savedReview ? `${savedReview.rating}★ Reviewed` : 'Review Item'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {String(order.status || '').toLowerCase().trim() === 'waiting_for_clearance' && (
          <div className="mx-4 mb-3 flex flex-col justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 sm:mx-5 sm:flex-row sm:items-center">
            <div>
              <p className="flex items-center gap-1.5 font-bold">
                <span className="inline-block h-2 w-2 rounded-full bg-amber-500"></span>
                <span>Arrived in Nigeria · Waiting for Clearance</span>
              </p>
              <p className="mt-0.5 text-[11px] text-amber-900/80">
                Shipping fee has to be paid for us to be able to clear it from our shipping company.
              </p>
            </div>
            <Link
              href={`/track?id=${order.id}`}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-[#fa9d26] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#e08819] active:scale-95"
            >
              <span>Pay Shipping Fee</span>
            </Link>
          </div>
        )}

        {/* Order Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-stone-100 px-4 py-3 text-xs sm:px-5">
          <Link
            href={`/order?id=${order.id}`}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-2 font-semibold text-stone-800 transition hover:border-stone-300"
          >
            <span>View Order Details</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href={`/track?id=${order.id}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#fa9d26] px-3 py-2 font-bold text-white transition hover:bg-[#e68c1d]"
          >
            <Truck className="h-3.5 w-3.5" />
            <span>Track Shipment</span>
          </Link>
        </div>
      </article>
    );
  }

  const header = (
    <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" aria-label="Dainty Import home" className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Dainty Import" className="h-7 w-auto object-contain sm:h-8" />
          </Link>
          <span className="hidden h-6 w-px bg-stone-200 sm:block" />
          <h1 className="truncate text-base font-bold tracking-tight text-stone-900 sm:text-lg">My Account</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-800 transition hover:border-[#fa9d26] hover:text-[#b86200]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Back to Store</span>
            <span className="sm:hidden">Store</span>
          </Link>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#1ebe5a]"
            title="Chat on WhatsApp"
          >
            <WhatsAppIcon className="h-3.5 w-3.5 fill-current" />
            <span className="hidden sm:inline">WhatsApp</span>
          </a>
        </div>
      </div>
    </header>
  );

  const bottomNav = (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-stone-200 bg-white/95 px-4 py-2 shadow-lg backdrop-blur-md">
      <div className="mx-auto flex max-w-lg items-center justify-around">
        <Link href="/me" className="flex flex-col items-center gap-0.5 font-bold text-[#fa9d26] transition active:scale-95">
          <User className="h-4 w-4" />
          <span className="text-[10px] font-bold">My Account</span>
        </Link>
        <Link href="/?categories=1" className="flex flex-col items-center gap-0.5 text-stone-600 transition hover:text-[#fa9d26] active:scale-95">
          <Grid className="h-4 w-4" />
          <span className="text-[10px] font-bold">Categories</span>
        </Link>
        <Link href="/" className="flex flex-col items-center gap-0.5 text-stone-600 transition hover:text-[#fa9d26] active:scale-95">
          <Home className="h-4 w-4" />
          <span className="text-[10px] font-bold">Shop</span>
        </Link>
        <Link href="/?request=1" className="flex flex-col items-center gap-0.5 text-stone-600 transition hover:text-[#fa9d26] active:scale-95">
          <PackagePlus className="h-4 w-4 text-[#fa9d26]" />
          <span className="text-[10px] font-bold">Request</span>
        </Link>
        <Link href="/?openCart=1" className="relative flex flex-col items-center gap-0.5 text-stone-900 transition hover:text-[#fa9d26] active:scale-95">
          <ShoppingBag className="h-4 w-4 text-[#fa9d26]" />
          <span className="text-[10px] font-bold">Cart</span>
        </Link>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-white pb-28 font-sans text-stone-900">
      {/* Lightbox / Zoom Modal */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs transition"
          onClick={() => setZoomedImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-2xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={zoomedImage} alt="Zoomed product" className="max-h-[85vh] max-w-[85vw] rounded-xl object-contain" />
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white transition hover:bg-black"
              aria-label="Close image"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {activeReviewItem && (
        <ReviewModal
          isOpen={!!activeReviewItem}
          onClose={() => setActiveReviewItem(null)}
          orderId={activeReviewItem.orderId}
          productId={activeReviewItem.item.productId}
          productTitle={activeReviewItem.item.title}
          selectedColor={activeReviewItem.item.selectedColor}
          selectedSize={activeReviewItem.item.selectedSize}
          selectedImage={activeReviewItem.item.selectedImage}
          whatsappNumber={whatsappNumber}
          initialReview={
            savedReviews[
              getReviewKey(
                activeReviewItem.item.productId,
                activeReviewItem.orderId,
                activeReviewItem.item.selectedColor,
                activeReviewItem.item.selectedSize
              )
            ] || null
          }
          onReviewSaved={handleReviewSaved}
        />
      )}

      {reorderNotice && (
        <div className="fixed left-1/2 top-4 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl bg-stone-900 px-4 py-2.5 text-xs font-bold text-white shadow-xl">
          <ShoppingBag className="h-4 w-4 text-[#fa9d26]" />
          <span>{reorderNotice}</span>
        </div>
      )}

      {header}

      {loading || !wl.ready ? (
        <div className="py-24 text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-orange-100 border-t-[#fa9d26]" />
          <p className="mt-3 text-xs font-medium text-stone-500">Loading your account...</p>
        </div>
      ) : showWelcome ? (
        <WelcomeGate whatsappHref={whatsappHref} />
      ) : (
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-8 lg:grid lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-8">
          {/* Account navigation: sidebar on desktop, scrollable tabs on mobile */}
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <div className="-mx-4 mb-5 overflow-x-auto px-4 lg:mx-0 lg:mb-0 lg:overflow-visible lg:px-0">
              <nav className="flex gap-2 lg:flex-col lg:gap-1" aria-label="Account sections">
                {navItems.map((n) => {
                  const active = section === n.id;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => go(n.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 py-2 text-xs font-semibold transition lg:w-full lg:rounded-xl lg:border-transparent lg:px-3 lg:py-2.5 lg:text-sm ${
                        active
                          ? 'border-[#fa9d26] bg-[#fa9d26] text-white lg:bg-orange-50 lg:text-[#b86200]'
                          : 'border-stone-200 bg-white text-stone-700 hover:border-[#fa9d26]/50 hover:text-stone-900'
                      }`}
                    >
                      <span className={active ? '' : 'text-[#fa9d26]'}>{n.icon}</span>
                      <span>{n.label}</span>
                      {typeof n.count === 'number' && n.count > 0 && (
                        <span
                          className={`ml-auto rounded-full px-1.5 text-[10px] font-bold ${
                            active ? 'bg-white/25 lg:bg-[#fa9d26] lg:text-white' : 'bg-orange-50 text-[#b86200]'
                          }`}
                        >
                          {n.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          <main className="min-w-0 space-y-5">
            {section === 'overview' && (
              <>
                {/* Profile card */}
                <section className={`${cardCls} p-5 sm:p-6`}>
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-4">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#fa9d26] text-xl font-bold text-white">
                        {firstName ? firstName.charAt(0).toUpperCase() : <User className="h-7 w-7" />}
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-xl font-bold tracking-tight text-stone-900 sm:text-2xl">
                          Hello{firstName ? `, ${firstName}` : ''}
                        </h2>
                        <div className="mt-1.5 space-y-1 text-sm text-stone-600">
                          <p className="flex items-center gap-1.5">
                            <MapPin className="h-4 w-4 shrink-0 text-[#fa9d26]" />
                            {displayLocation ? (
                              <span className="truncate">Location: {displayLocation}</span>
                            ) : (
                              <span>
                                Location not provided ·{' '}
                                <button type="button" onClick={() => go('profile')} className="font-semibold text-[#b86200] hover:underline">
                                  Add location
                                </button>
                              </span>
                            )}
                          </p>
                          {displayPhone && (
                            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                              <Phone className="h-4 w-4 shrink-0 text-[#fa9d26]" />
                              <span className="whitespace-nowrap">Phone: {displayPhone}</span>
                              {wl.verified && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                  <ShieldCheck className="h-3 w-3" /> Verified
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-orange-100 px-4 py-2.5 sm:block sm:py-3 sm:text-right">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Items ordered</div>
                      <div className="text-xl font-bold text-[#fa9d26] sm:text-2xl">{totalPurchasedItems}</div>
                    </div>
                  </div>
                </section>

                {/* Summary cards */}
                <div className="grid grid-cols-2 gap-3 sm:gap-4">
                  <button
                    type="button"
                    onClick={() => go('orders')}
                    className={`${cardCls} group p-4 text-left transition hover:border-[#fa9d26]/50 sm:p-5`}
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
                      <Package className="h-5 w-5" />
                    </span>
                    <div className="mt-3 text-sm font-semibold text-stone-600">My Orders</div>
                    <div className="text-2xl font-bold text-stone-900">{orders.length}</div>
                    <div className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-[#b86200]">
                      View orders <ChevronRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => go('wishlist')}
                    className={`${cardCls} group p-4 text-left transition hover:border-[#fa9d26]/50 sm:p-5`}
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
                      <Heart className="h-5 w-5" />
                    </span>
                    <div className="mt-3 text-sm font-semibold text-stone-600">My Wishlist</div>
                    <div className="text-2xl font-bold text-stone-900">{wishlistCount}</div>
                    <div className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-[#b86200]">
                      View wishlist <ChevronRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                    </div>
                  </button>
                </div>

                {!wl.emailVerified && <EmailSignInCard />}
                {!wl.verified && <VerifyCard compact />}

                {/* Recent orders */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-stone-900">Recent orders</h3>
                    {orders.length > 2 && (
                      <button type="button" onClick={() => go('orders')} className="text-xs font-semibold text-[#b86200] hover:underline">
                        View all
                      </button>
                    )}
                  </div>
                  {orders.length === 0 ? (
                    <EmptyOrders />
                  ) : (
                    <div className="space-y-4">{orders.slice(0, 2).map((o) => renderOrderCard(o))}</div>
                  )}
                </section>
              </>
            )}

            {section === 'orders' && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-stone-900">My Orders</h2>
                    <p className="text-sm text-stone-500">{orders.length} {orders.length === 1 ? 'order' : 'orders'}</p>
                  </div>
                </div>

                {/* Tabs: All Orders, In Transit, Delivered, Unpaid */}
                <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                  <div className="flex gap-2">
                    {(
                      [
                        ['all', `All (${tabCounts.all})`],
                        ['transit', `In Transit (${tabCounts.transit})`],
                        ['delivered', `Delivered (${tabCounts.delivered})`],
                        ['unpaid', `Unpaid (${tabCounts.unpaid})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveTab(id)}
                        className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                          activeTab === id
                            ? 'border-stone-900 bg-stone-900 text-white'
                            : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  activeTab === 'all' ? (
                    <EmptyOrders />
                  ) : (
                    <div className={`${cardCls} border-dashed p-8 text-center`}>
                      <h3 className="text-sm font-bold text-stone-900">
                        {activeTab === 'delivered'
                          ? 'No delivered orders yet'
                          : activeTab === 'transit'
                          ? 'No orders currently in transit'
                          : 'No unpaid orders'}
                      </h3>
                      <p className="mx-auto mt-1 max-w-sm text-xs text-stone-500">
                        When an order status updates, it will automatically appear here.
                      </p>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">{filteredOrders.map((o) => renderOrderCard(o))}</div>
                )}

                {!wl.verified && <VerifyCard compact />}

                <form onSubmit={handleFindOrder} className={`${cardCls} p-4`}>
                  <label className="text-sm font-semibold text-stone-900" htmlFor="order-lookup">
                    Have an order number?
                  </label>
                  <p className="text-xs text-stone-500">Add a single order to this device with its order number.</p>
                  <div className="mt-2.5 flex gap-2">
                    <input
                      id="order-lookup"
                      value={orderLookup}
                      onChange={(e) => setOrderLookup(e.target.value)}
                      placeholder="e.g. ORD-7K3QX"
                      className={inputCls}
                    />
                    <button
                      type="submit"
                      disabled={lookupLoading || !orderLookup.trim()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white transition hover:bg-black disabled:opacity-40"
                    >
                      {lookupLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                      Find
                    </button>
                  </div>
                  {lookupNotice && <p className="mt-2 text-xs font-medium text-stone-700">{lookupNotice}</p>}
                </form>
              </section>
            )}

            {section === 'wishlist' && <MyWishlist />}

            {section === 'profile' && (
              <PersonalInfo
                fallbackName={displayName}
                fallbackLocation={displayLocation}
                displayPhone={displayPhone}
                latestOrder={latestOrder}
                whatsappHref={whatsappHref}
              />
            )}

            {section === 'support' && (
              <section className="space-y-4">
                <h2 className="text-xl font-bold tracking-tight text-stone-900">Contact Support</h2>
                <div className={`${cardCls} p-5 sm:p-6`}>
                  <div className="flex items-start gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#25D366]/10 text-[#25D366]">
                      <WhatsAppIcon className="h-5 w-5 fill-current" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-stone-900">Chat with us on WhatsApp</h3>
                      <p className="mt-1 text-sm text-stone-600">
                        Questions about an order, payment or shipping? Send us a message and include your order number.
                      </p>
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#1ebe5a]"
                      >
                        <WhatsAppIcon className="h-4 w-4 fill-current" /> Start WhatsApp Chat
                      </a>
                    </div>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Link href="/?request=1" className={`${cardCls} flex items-center gap-3 p-4 transition hover:border-[#fa9d26]/50`}>
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
                      <PackagePlus className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-stone-900">Request an item</div>
                      <div className="text-xs text-stone-500">Tell us what you want us to source</div>
                    </div>
                    <ChevronRight className="ml-auto h-4 w-4 text-stone-400" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => go('orders')}
                    className={`${cardCls} flex items-center gap-3 p-4 text-left transition hover:border-[#fa9d26]/50`}
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
                      <Truck className="h-5 w-5" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-stone-900">Track an order</div>
                      <div className="text-xs text-stone-500">See where your shipment is</div>
                    </div>
                    <ChevronRight className="ml-auto h-4 w-4 text-stone-400" />
                  </button>
                </div>
              </section>
            )}
          </main>
        </div>
      )}

      {bottomNav}
    </div>
  );
}

function getStatusBadge(order: Preorder) {
  const base = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold';
  const s = String(order.status || 'unpaid').toLowerCase().trim();
  if (order.cancelled_at || s === 'cancelled') {
    return (
      <span className={`${base} border-red-200 bg-red-50 text-red-700`}>
        <XCircle className="h-3.5 w-3.5" />
        Cancelled
      </span>
    );
  }
  if (order.delivered_at || s === 'delivered') {
    return (
      <span className={`${base} border-emerald-200 bg-emerald-50 text-emerald-700`}>
        <CheckCircle2 className="h-3.5 w-3.5" />
        Delivered
      </span>
    );
  }
  if (s === 'waiting_for_clearance') {
    return (
      <span className={`${base} border-amber-300 bg-amber-50 text-amber-800`}>
        <Clock className="h-3.5 w-3.5" />
        Waiting for Clearance
      </span>
    );
  }
  if (order.ready_at || s === 'ready_for_delivery') {
    return (
      <span className={`${base} border-emerald-200 bg-emerald-50 text-emerald-700`}>
        <Truck className="h-3.5 w-3.5" />
        Ready in Nigeria
      </span>
    );
  }
  if (order.shipped_at || s === 'shipped') {
    return (
      <span className={`${base} border-orange-200 bg-orange-50 text-orange-800`}>
        {order.shipping_method === 'sea' ? <Ship className="h-3.5 w-3.5" /> : <Plane className="h-3.5 w-3.5" />}
        In Transit
      </span>
    );
  }
  if (order.china_ordered_at || s === 'ordered') {
    return (
      <span className={`${base} border-orange-200 bg-orange-50 text-orange-800`}>
        <Package className="h-3.5 w-3.5" />
        Ordered from China
      </span>
    );
  }
  if (order.payment_date || s === 'paid') {
    return (
      <span className={`${base} border-emerald-200 bg-emerald-50 text-emerald-700`}>
        <CheckCircle2 className="h-3.5 w-3.5" />
        Payment Confirmed
      </span>
    );
  }
  return (
    <span className={`${base} border-amber-200 bg-amber-50 text-amber-800`}>
      <Clock className="h-3.5 w-3.5" />
      Pending Payment
    </span>
  );
}

function EmptyOrders() {
  return (
    <div className={`${cardCls} border-dashed p-8 text-center`}>
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#fa9d26]">
        <Package className="h-6 w-6" />
      </div>
      <h3 className="mt-3 text-sm font-bold text-stone-900">No orders yet</h3>
      <p className="mx-auto mt-1 max-w-sm text-xs text-stone-500">Browse different items available on preorder.</p>
      <Link
        href="/"
        className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#fa9d26] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#e68c1d] active:scale-95"
      >
        <ShoppingBag className="h-3.5 w-3.5" />
        Explore Products
      </Link>
    </div>
  );
}

function PhoneInput({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  return (
    <div className="flex overflow-hidden rounded-xl border border-stone-200 bg-white focus-within:border-[#fa9d26] focus-within:ring-2 focus-within:ring-[#fa9d26]/20">
      <span className="flex items-center gap-1.5 border-r border-stone-200 px-3 text-sm font-semibold text-stone-800">
        <span aria-hidden>🇳🇬</span> +234
      </span>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="tel"
        autoComplete="tel-national"
        maxLength={16}
        placeholder="803 123 4567"
        className="min-w-0 flex-1 bg-white px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none"
      />
    </div>
  );
}

function toFullPhone(local: string) {
  const d = local.replace(/\D/g, '');
  if (d.startsWith('234')) return d;
  if (d.startsWith('0')) return '234' + d.slice(1);
  return '234' + d;
}

/** Phone + order number check for customers who have ordered before */
function VerifyCard({ compact = false, initialPhone = '' }: { compact?: boolean; initialPhone?: string }) {
  const wl = useWishlist();
  const [open, setOpen] = useState(!compact);
  const [phone, setPhone] = useState(initialPhone);
  const [orderId, setOrderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (phone.replace(/\D/g, '').length < 10) return setError('Please enter your phone number.');
    if (!orderId.trim()) return setError('Please enter one of your order numbers.');
    setBusy(true);
    try {
      await verifyWithOrder(toFullPhone(phone), orderId.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className={`${cardCls} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between`}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <div className="text-sm font-semibold text-stone-900">
              {wl.emailVerified ? 'Ordered from us before?' : 'Missing orders or using a new phone?'}
            </div>
            <div className="text-xs text-stone-500">
              {wl.emailVerified
                ? 'Link your past orders once with your phone number and an order number. They will show here every time you sign in.'
                : 'Confirm your number with an order number to see all your orders here.'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="shrink-0 rounded-xl border border-[#fa9d26] px-4 py-2 text-xs font-bold text-[#b86200] transition hover:bg-orange-50"
        >
          {wl.emailVerified ? 'Link my orders' : 'Confirm my number'}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={`${cardCls} space-y-3 p-4 sm:p-5`}>
      <div>
        <div className="text-sm font-semibold text-stone-900">Confirm it&apos;s you</div>
        <p className="text-xs text-stone-500">
          Enter your phone number and any order number you received from us (for example ORD-7K3QX).
        </p>
      </div>
      <PhoneInput id="verify-phone" value={phone} onChange={setPhone} />
      <input
        value={orderId}
        onChange={(e) => setOrderId(e.target.value.toUpperCase())}
        placeholder="Order number, e.g. ORD-7K3QX"
        className={inputCls}
        aria-label="Order number"
      />
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-xl bg-[#fa9d26] py-2.5 text-sm font-bold text-white transition hover:bg-[#e68c1d] disabled:opacity-60"
      >
        {busy ? 'Checking…' : 'Confirm'}
      </button>
    </form>
  );
}

/** One-time code sent to the customer's email. Links this device to their account. */
function EmailLogin({ initialEmail = '', onBack }: { initialEmail?: string; onBack?: () => void }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await sendEmailLoginCode(email);
      setStep('code');
      setCode('');
      setCooldown(60);
      setInfo(`We sent a code to ${email.trim().toLowerCase()}. It can take a minute, and check your spam folder too.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await verifyEmailLoginCode(email, code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'email') {
    return (
      <form onSubmit={send} className="space-y-3">
        <label htmlFor="login-email" className="text-sm font-semibold text-stone-900">
          Email address
        </label>
        <input
          id="login-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
          maxLength={120}
          placeholder="you@example.com"
          className={inputCls}
        />
        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={busy || !email.trim()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#fa9d26] py-3 text-sm font-bold text-white transition hover:bg-[#e68c1d] active:scale-[0.99] disabled:opacity-60"
        >
          <Mail className="h-4 w-4" />
          {busy ? 'Sending code…' : 'Email me a sign-in code'}
        </button>
        {onBack && (
          <button type="button" onClick={onBack} className="text-xs font-semibold text-stone-500 hover:text-stone-900">
            ← Back
          </button>
        )}
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-3">
      <label htmlFor="login-code" className="text-sm font-semibold text-stone-900">
        Enter the code from your email
      </label>
      {info && <p className="text-xs text-stone-600">{info}</p>}
      <input
        id="login-code"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="6-digit code"
        className={`${inputCls} text-center text-lg font-bold tracking-[0.4em]`}
        aria-label="Sign-in code"
        autoFocus
      />
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={busy || code.length < 6}
        className="w-full rounded-xl bg-[#fa9d26] py-3 text-sm font-bold text-white transition hover:bg-[#e68c1d] active:scale-[0.99] disabled:opacity-60"
      >
        {busy ? 'Checking…' : 'Sign in'}
      </button>
      <div className="flex items-center justify-between text-xs font-semibold">
        <button
          type="button"
          onClick={() => {
            setStep('email');
            setError(null);
            setInfo(null);
          }}
          className="text-stone-500 hover:text-stone-900"
        >
          ← Use a different email
        </button>
        <button
          type="button"
          onClick={() => void send()}
          disabled={busy || cooldown > 0}
          className="text-[#b86200] hover:underline disabled:text-stone-400 disabled:no-underline"
        >
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </button>
      </div>
    </form>
  );
}

/** Invite to add email sign-in, so the account works on any device */
function EmailSignInCard({ initialEmail = '' }: { initialEmail?: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className={`${cardCls} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between`}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#fa9d26]">
            <Mail className="h-5 w-5" />
          </span>
          <div>
            <div className="text-sm font-semibold text-stone-900">Sign in with your email</div>
            <div className="text-xs text-stone-500">Get a code by email and use your account on any phone or laptop.</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="shrink-0 rounded-xl border border-[#fa9d26] px-4 py-2 text-xs font-bold text-[#b86200] transition hover:bg-orange-50"
        >
          Sign in with email
        </button>
      </div>
    );
  }
  return (
    <div className={`${cardCls} p-4 sm:p-5`}>
      <EmailLogin initialEmail={initialEmail} onBack={() => setOpen(false)} />
    </div>
  );
}

function WelcomeGate({ whatsappHref }: { whatsappHref: string }) {
  const wl = useWishlist();
  const [step, setStep] = useState<'email' | 'existing'>('email');
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const needsProfile = wl.linked && wl.emailVerified && !wl.name;

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Please enter your full name.');
    setBusy(true);
    try {
      await updateAccountProfile({ name: name.trim(), location: location.trim(), email: wl.email || '' });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      setError(m && m !== 'not_linked' ? m : 'Could not save your details. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-10 sm:py-16">
      <div className="text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-[#fa9d26]">
          <User className="h-7 w-7" />
        </span>
        <h2 className="mt-4 text-2xl font-bold tracking-tight text-stone-900">
          {needsProfile ? 'Almost done' : 'Welcome to Dainty Import'}
        </h2>
        <p className="mt-1.5 text-sm text-stone-600">
          {needsProfile
            ? 'Tell us your name so we know who we are shipping to.'
            : 'Sign in with your email to see your orders and saved products on any device.'}
        </p>
      </div>

      <div className={`${cardCls} mt-6 p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] sm:p-6`}>
        {needsProfile ? (
          <form onSubmit={saveProfile} className="space-y-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <ShieldCheck className="h-4 w-4" /> Signed in as {wl.email}
            </p>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="name" maxLength={80} className={inputCls} aria-label="Full name" />
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location (optional), e.g. Lugbe, Abuja" maxLength={120} className={inputCls} aria-label="Location" />
            {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-[#fa9d26] py-3 text-sm font-bold text-white transition hover:bg-[#e68c1d] disabled:opacity-60"
            >
              {busy ? 'Saving…' : 'Continue'}
            </button>
          </form>
        ) : step === 'email' ? (
          <div className="space-y-4">
            <EmailLogin />
            <div className="border-t border-stone-100 pt-3 text-center text-xs text-stone-500">
              Ordered before but can&apos;t use your email?{' '}
              <button type="button" onClick={() => setStep('existing')} className="font-semibold text-[#b86200] hover:underline">
                Use your phone and order number
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <VerifyCard />
            <button type="button" onClick={() => setStep('email')} className="text-xs font-semibold text-stone-500 hover:text-stone-900">
              ← Sign in with email instead
            </button>
          </div>
        )}
      </div>

      <p className="mt-4 flex items-start justify-center gap-1.5 text-center text-xs leading-relaxed text-stone-500">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          We only use your email to sign you in. Your orders are shown only after you confirm one of your order numbers, and your phone number is never shown in full.
        </span>
      </p>
      <div className="mt-6 flex justify-center gap-4 text-xs font-semibold">
        <Link href="/" className="text-[#b86200] hover:underline">
          Explore Products
        </Link>
        <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="text-stone-600 hover:text-stone-900">
          Need help? WhatsApp us
        </a>
      </div>
    </div>
  );
}

function PersonalInfo({
  fallbackName,
  fallbackLocation,
  displayPhone,
  latestOrder,
  whatsappHref,
}: {
  fallbackName: string | null;
  fallbackLocation: string | null;
  displayPhone: string | null;
  latestOrder?: Preorder;
  whatsappHref: string;
}) {
  const wl = useWishlist();
  const [name, setName] = useState(wl.name || fallbackName || '');
  const [location, setLocation] = useState(wl.location || fallbackLocation || '');
  const [email, setEmail] = useState(wl.email || '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      if (!wl.linked) {
        // This device placed an order: confirm with that order before saving details
        if (latestOrder?.customer_phone && latestOrder.id) {
          await verifyWithOrder(latestOrder.customer_phone, latestOrder.id);
        } else {
          openWishlistSignup();
          setBusy(false);
          return;
        }
      }
      await updateAccountProfile({ name: name.trim(), location: location.trim(), email: wl.emailVerified ? wl.email || '' : email.trim() });
      setNotice({ tone: 'ok', text: 'Your details have been saved.' });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      setNotice({ tone: 'error', text: m && m !== 'not_linked' ? m : 'Could not save your details. Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold tracking-tight text-stone-900">Personal Information</h2>
      <form onSubmit={save} className={`${cardCls} space-y-4 p-5 sm:p-6`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs font-semibold text-stone-700">Full name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" className={`${inputCls} mt-1`} />
          </label>
          <div>
            <span className="text-xs font-semibold text-stone-700">Phone number</span>
            <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm text-stone-900">
              <span>{wl.phoneMasked || displayPhone || 'Not provided'}</span>
              {wl.verified ? (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" /> Verified
                </span>
              ) : (
                <Lock className="h-3.5 w-3.5 text-stone-400" />
              )}
            </div>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-stone-700">Location</span>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              maxLength={120}
              placeholder="e.g. Lugbe, Abuja"
              autoComplete="address-level2"
              className={`${inputCls} mt-1`}
            />
          </label>
          {wl.emailVerified ? (
            <div>
              <span className="text-xs font-semibold text-stone-700">Email address</span>
              <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm text-stone-900">
                <span className="truncate">{wl.email}</span>
                <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" /> Sign-in email
                </span>
              </div>
            </div>
          ) : (
            <label className="block">
              <span className="text-xs font-semibold text-stone-700">
                Email address <span className="font-normal text-stone-400">(optional)</span>
              </span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} autoComplete="email" className={`${inputCls} mt-1`} />
            </label>
          )}
        </div>

        {notice && (
          <p
            className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
              notice.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {notice.text}
          </p>
        )}

        <div className="flex flex-col gap-3 border-t border-stone-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-stone-500">
            To change your phone number, please{' '}
            <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#b86200] hover:underline">
              chat with us on WhatsApp
            </a>{' '}
            so we can verify the new number.
          </p>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#fa9d26] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#e68c1d] disabled:opacity-60"
          >
            <Pencil className="h-4 w-4" />
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
        <p className="text-[11px] text-stone-400">
          Updating your details here doesn&apos;t change orders you&apos;ve already placed.
        </p>
      </form>
      {!wl.emailVerified && <EmailSignInCard initialEmail={wl.email || email} />}
    </section>
  );
}
