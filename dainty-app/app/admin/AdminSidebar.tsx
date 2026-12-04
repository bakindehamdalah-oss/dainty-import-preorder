'use client';

import { useState } from 'react';
import { ChevronDown, ExternalLink, Heart, Home, LogOut, PieChart, Share2, ShoppingBag, User, X } from 'lucide-react';

export type AdminNavTarget =
  | 'home'
  | 'orders'
  | 'confirm-payments'
  | 'products'
  | 'add-product'
  | 'categories'
  | 'customers'
  | 'wishlists'
  | 'social';

export default function AdminSidebar({
  open,
  onClose,
  active,
  onNavigate,
  onSignOut,
  userEmail,
  orderCount,
  awaitingCount,
  productCount,
}: {
  open: boolean;
  onClose: () => void;
  active: AdminNavTarget;
  onNavigate: (target: AdminNavTarget) => void;
  onSignOut: () => void;
  userEmail?: string | null;
  orderCount: number;
  awaitingCount: number;
  productCount: number;
}) {
  const salesActive = active === 'orders' || active === 'confirm-payments';
  const productActive = active === 'products' || active === 'add-product' || active === 'categories';
  const [salesOpen, setSalesOpen] = useState(true);
  const [productOpen, setProductOpen] = useState(true);

  const go = (t: AdminNavTarget) => {
    onNavigate(t);
    onClose();
  };

  const topItem = (isActive: boolean) =>
    `flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] transition ${
      isActive ? 'bg-stone-100 font-semibold text-stone-900' : 'text-stone-700 hover:bg-stone-50'
    }`;
  const iconBox = (isActive: boolean) =>
    `flex h-8 w-8 items-center justify-center rounded-lg ${isActive ? 'bg-[#fa9d26] text-white' : 'text-stone-600'}`;
  const subItem = (isActive: boolean) =>
    `relative flex w-full items-center justify-between rounded-lg py-2 pl-5 pr-3 text-left text-sm transition before:absolute before:left-0 before:top-0 before:h-1/2 before:w-3 before:rounded-bl-lg before:border-b before:border-l before:border-stone-200 ${
      isActive ? 'font-semibold text-stone-900' : 'text-stone-500 hover:text-stone-900'
    }`;

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={onClose} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r border-stone-200 bg-white transition-transform duration-300 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Dainty dashboard navigation"
      >
        <div className="flex items-center justify-between px-5 pb-4 pt-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100 text-sm font-bold text-stone-800">D</span>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-stone-900">Dainty Import</p>
              <p className="truncate text-xs text-stone-500">{userEmail || 'Owner'}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 lg:hidden" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mx-5 border-t border-dashed border-stone-200" />

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
          <button type="button" onClick={() => go('home')} className={topItem(active === 'home')}>
            <span className={iconBox(active === 'home')}><Home className="h-5 w-5" /></span>
            Home
          </button>

          <div>
            <button type="button" onClick={() => setSalesOpen((v) => !v)} className={topItem(false)}>
              <span className={iconBox(salesActive)}><PieChart className="h-5 w-5" /></span>
              <span className="flex-1 text-left">Sales</span>
              <ChevronDown className={`h-4 w-4 text-stone-500 transition ${salesOpen ? 'rotate-180' : ''}`} />
            </button>
            {salesOpen && (
              <div className="ml-7 space-y-0.5 border-l border-stone-200 pl-0 pt-1">
                <button type="button" onClick={() => go('orders')} className={subItem(active === 'orders')}>
                  Orders <span className="text-xs text-stone-400">{orderCount}</span>
                </button>
                <button type="button" onClick={() => go('confirm-payments')} className={subItem(active === 'confirm-payments')}>
                  Confirm Payments
                  {awaitingCount > 0 && <span className="rounded-full bg-[#fa9d26] px-2 py-0.5 text-[10px] font-bold text-white">{awaitingCount}</span>}
                </button>
              </div>
            )}
          </div>

          <div>
            <button type="button" onClick={() => setProductOpen((v) => !v)} className={topItem(false)}>
              <span className={iconBox(productActive)}><ShoppingBag className="h-5 w-5" /></span>
              <span className="flex-1 text-left">Product</span>
              <ChevronDown className={`h-4 w-4 text-stone-500 transition ${productOpen ? 'rotate-180' : ''}`} />
            </button>
            {productOpen && (
              <div className="ml-7 space-y-0.5 border-l border-stone-200 pt-1">
                <button type="button" onClick={() => go('products')} className={subItem(active === 'products')}>
                  Products <span className="text-xs text-stone-400">{productCount}</span>
                </button>
                <button type="button" onClick={() => go('add-product')} className={subItem(active === 'add-product')}>
                  Add Product
                </button>
                <button type="button" onClick={() => go('categories')} className={subItem(active === 'categories')}>
                  Product Categories
                </button>
              </div>
            )}
          </div>

          <button type="button" onClick={() => go('customers')} className={topItem(active === 'customers')}>
            <span className={iconBox(active === 'customers')}><User className="h-5 w-5" /></span>
            Customer
          </button>

          <button type="button" onClick={() => go('wishlists')} className={topItem(active === 'wishlists')}>
            <span className={iconBox(active === 'wishlists')}><Heart className="h-5 w-5" /></span>
            Wishlists
          </button>

          <button type="button" onClick={() => go('social')} className={topItem(active === 'social')}>
            <span className={iconBox(active === 'social')}><Share2 className="h-5 w-5" /></span>
            Social Publishing
          </button>
        </nav>

        <div className="space-y-2 border-t border-stone-200 p-4">
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-xl bg-stone-100 px-4 py-3 text-sm font-semibold text-stone-900 hover:bg-stone-200"
          >
            View Storefront
            <ExternalLink className="h-4 w-4 text-stone-500" />
          </a>
          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 px-2 py-1.5 text-sm text-stone-500 hover:text-stone-900"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>
    </>
  );
}
