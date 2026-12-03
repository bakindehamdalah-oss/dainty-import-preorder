'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Heart, X } from 'lucide-react';
import { closeWishlistSignup, initWishlist, registerWishlist, useWishlist } from '../../lib/wishlist';

/** Global wishlist pieces: first-time details form + small confirmation toast. */
export default function WishlistLayer() {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith('/admin');
  const { signupOpen, toast, pendingProductId } = useWishlist();

  useEffect(() => {
    if (!isAdmin) void initWishlist();
  }, [isAdmin]);

  if (isAdmin) return null;

  return (
    <>
      {signupOpen && <SignupForm pendingProductId={pendingProductId} />}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className="fixed left-1/2 top-4 z-[80] flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-stone-700 bg-stone-900 px-4 py-2.5 text-xs font-bold text-white shadow-xl"
        >
          <Heart
            className={`h-4 w-4 ${
              toast.tone === 'added' ? 'fill-[#fa9d26] text-[#fa9d26]' : toast.tone === 'error' ? 'text-red-400' : 'text-stone-300'
            }`}
          />
          <span>{toast.message}</span>
        </div>
      )}
    </>
  );
}


function SignupForm({ pendingProductId }: { pendingProductId: string | null }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) return setError('Please enter your full name.');
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) return setError('Please enter a valid phone number.');
    setBusy(true);
    try {
      await registerWishlist({ name: name.trim(), phone: phone.trim(), email: email.trim(), location: location.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={closeWishlistSignup}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="wishlist-signup-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#fa9d26]/10">
                  <Heart className="h-5 w-5 fill-[#fa9d26] text-[#fa9d26]" />
                </span>
                <div>
                  <h2 id="wishlist-signup-title" className="text-base font-extrabold text-stone-900">
                    {pendingProductId ? 'Save to your wishlist' : 'Create your wishlist'}
                  </h2>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#fa9d26]">Dainty Import</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeWishlistSignup}
                className="rounded-full p-1.5 text-stone-500 hover:bg-stone-100"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-stone-600">
              Save your favourite products and come back to them whenever you&apos;re ready to order. Your wishlist will be linked to your phone number.
            </p>

            <form onSubmit={submit} className="mt-4 space-y-3">
              <label className="block">
                <span className="text-xs font-bold text-stone-800">Full name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={80}
                  required
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-[#fa9d26] focus:outline-none"
                  placeholder="e.g. Amaka Johnson"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-stone-800">Phone number</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                  inputMode="tel"
                  maxLength={20}
                  required
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-[#fa9d26] focus:outline-none"
                  placeholder="e.g. 0803 123 4567"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-stone-800">
                  Location <span className="font-medium text-stone-400">(optional)</span>
                </span>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  autoComplete="address-level2"
                  maxLength={120}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-[#fa9d26] focus:outline-none"
                  placeholder="e.g. Lugbe, Abuja"
                />
              </label>
              <label className="block">
                <span className="text-xs font-bold text-stone-800">
                  Email address <span className="font-medium text-stone-400">(optional)</span>
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  maxLength={120}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-[#fa9d26] focus:outline-none"
                  placeholder="you@example.com"
                />
              </label>

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#fa9d26] py-3 text-sm font-bold text-white shadow-xs transition hover:bg-[#e68c1d] active:scale-[0.99] disabled:opacity-60"
              >
                {busy ? 'Saving…' : pendingProductId ? 'Save to Wishlist' : 'Create Wishlist'}
              </button>
              <p className="text-center text-[11px] leading-relaxed text-stone-500">
                Already have an account?{' '}
                <a href="/me" onClick={closeWishlistSignup} className="font-semibold text-[#b86200] hover:underline">
                  Sign in with your email
                </a>{' '}
                in My Account to bring back your orders and wishlist.
              </p>
            </form>
          </div>
        </div>
  );
}
