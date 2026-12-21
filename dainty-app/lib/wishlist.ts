'use client';

import { useSyncExternalStore } from 'react';
import { createCustomerAuthClient, supabase, supabaseConfig } from './supabase';

// Wishlist identity: this browser keeps a long random secret. Only its hash is
// stored in Supabase, and every wishlist call must present it, so a wishlist
// can't be opened by knowing someone's phone number.
const TOKEN_KEY = 'dainty_wishlist_token';
const CACHE_KEY = 'dainty_wishlist_cache_v1';

export type WishlistEntry = { product_id: string; created_at: string };

export type WishlistState = {
  ready: boolean;
  linked: boolean;
  name: string | null;
  phoneHint: string | null;
  phoneMasked: string | null;
  location: string | null;
  email: string | null;
  verified: boolean;
  emailVerified: boolean;
  items: WishlistEntry[];
  ids: Set<string>;
  signupOpen: boolean;
  pendingProductId: string | null;
  toast: { id: number; message: string; tone: 'added' | 'removed' | 'error' } | null;
  setupMissing: boolean;
};

let state: WishlistState = {
  ready: false,
  linked: false,
  name: null,
  phoneHint: null,
  phoneMasked: null,
  location: null,
  email: null,
  verified: false,
  emailVerified: false,
  items: [],
  ids: new Set(),
  signupOpen: false,
  pendingProductId: null,
  toast: null,
  setupMissing: false,
};
const SERVER_STATE = state;
const listeners = new Set<() => void>();
let initStarted = false;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function emit(patch: Partial<WishlistState>) {
  state = { ...state, ...patch };
  if (patch.items) state.ids = new Set(patch.items.map((i) => i.product_id));
  listeners.forEach((l) => l());
  if (patch.items || patch.linked !== undefined || patch.name !== undefined || patch.location !== undefined) saveCache();
}

function saveCache() {
  try {
    if (!state.linked) {
      localStorage.removeItem(CACHE_KEY);
      return;
    }
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        name: state.name,
        phoneHint: state.phoneHint,
        phoneMasked: state.phoneMasked,
        location: state.location,
        verified: state.verified,
        emailVerified: state.emailVerified,
        items: state.items,
      })
    );
  } catch {}
}

function getToken(create: boolean): string | null {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t && create) {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      t = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(TOKEN_KEY, t);
    }
    return t;
  } catch {
    return null;
  }
}

function isMissingSetup(err: { code?: string; message?: string } | null) {
  return !!err && (err.code === 'PGRST202' || /could not find the function/i.test(err.message || ''));
}

export function showWishlistToast(message: string, tone: 'added' | 'removed' | 'error' = 'added') {
  if (toastTimer) clearTimeout(toastTimer);
  emit({ toast: { id: Date.now(), message, tone } });
  toastTimer = setTimeout(() => emit({ toast: null }), 2400);
}

type MeResponse = {
  name: string;
  phone_hint: string;
  phone_masked?: string;
  location?: string | null;
  email?: string | null;
  verified?: boolean;
  email_verified?: boolean;
  items: WishlistEntry[];
} | null;

function applyMe(me: MeResponse) {
  if (!me) {
    emit({ linked: false, name: null, phoneHint: null, phoneMasked: null, location: null, email: null, verified: false, emailVerified: false, items: [], ready: true });
  } else {
    emit({
      linked: true,
      name: me.name,
      phoneHint: me.phone_hint,
      phoneMasked: me.phone_masked || me.phone_hint || null,
      location: me.location ?? null,
      email: me.email ?? null,
      verified: !!me.verified,
      emailVerified: !!me.email_verified,
      items: me.items || [],
      ready: true,
    });
  }
}

export async function initWishlist() {
  if (initStarted || typeof window === 'undefined') return;
  initStarted = true;

  // Show saved hearts instantly from this phone, then confirm with the server
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw && localStorage.getItem(TOKEN_KEY)) {
      const c = JSON.parse(raw);
      emit({
        linked: true,
        name: c.name || null,
        phoneHint: c.phoneHint || null,
        phoneMasked: c.phoneMasked || c.phoneHint || null,
        location: c.location || null,
        verified: !!c.verified,
        emailVerified: !!c.emailVerified,
        items: Array.isArray(c.items) ? c.items : [],
      });
    }
  } catch {}

  const token = getToken(false);
  if (!token) {
    emit({ ready: true });
  } else {
    await refreshWishlist();
  }

  // One-time link from another device (?wl=CODE)
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('wl');
    if (code) {
      url.searchParams.delete('wl');
      window.history.replaceState(null, '', url.toString());
      await redeemWishlistLink(code);
    }
  } catch {}
}

export async function refreshWishlist() {
  const token = getToken(false);
  if (!token) {
    emit({ ready: true, linked: false, items: [] });
    return;
  }
  const { data, error } = await supabase.rpc('wishlist_me', { p_token: token });
  if (error) {
    emit({ ready: true, setupMissing: isMissingSetup(error) });
    return;
  }
  applyMe(data as MeResponse);
}

export async function toggleWishlist(productId: string) {
  if (!state.linked) {
    emit({ signupOpen: true, pendingProductId: productId });
    return;
  }
  const saved = state.ids.has(productId);
  await setSaved(productId, !saved);
}

async function setSaved(productId: string, save: boolean) {
  const token = getToken(false);
  if (!token) {
    emit({ linked: false, signupOpen: true, pendingProductId: productId });
    return;
  }
  const before = state.items;
  const optimistic = save
    ? [{ product_id: productId, created_at: new Date().toISOString() }, ...before.filter((i) => i.product_id !== productId)]
    : before.filter((i) => i.product_id !== productId);
  emit({ items: optimistic });
  showWishlistToast(save ? 'Added to your wishlist' : 'Removed from your wishlist', save ? 'added' : 'removed');

  const { error } = await supabase.rpc('wishlist_set', { p_token: token, p_product_id: productId, p_saved: save });
  if (error) {
    emit({ items: before });
    if (/not_linked/.test(error.message || '')) {
      emit({ linked: false, signupOpen: true, pendingProductId: productId });
      return;
    }
    showWishlistToast(isMissingSetup(error) ? 'Wishlist is not available yet' : 'Could not update your wishlist. Please try again.', 'error');
  }
}

export async function registerWishlist(input: { name: string; phone: string; email?: string; location?: string }) {
  const token = getToken(true);
  if (!token) throw new Error('Your browser is blocking storage, so the wishlist cannot be saved on this device.');
  const { error } = await supabase.rpc('wishlist_register', {
    p_token: token,
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email || null,
  });
  if (error) {
    const m = error.message || '';
    if (/invalid_phone/.test(m)) throw new Error('Please enter a valid Nigerian phone number, e.g. 0803 123 4567.');
    if (/invalid_name/.test(m)) throw new Error('Please enter your full name.');
    if (/invalid_email/.test(m)) throw new Error('That email address doesn\'t look right. You can also leave it empty.');
    if (/phone_locked/.test(m)) throw new Error('This device is already verified with a different number.');
    if (isMissingSetup(error)) throw new Error('Wishlist is not available yet. Please try again later.');
    throw new Error('Something went wrong. Please try again.');
  }
  if (input.location && input.location.trim()) {
    await supabase.rpc('account_update_profile', {
      p_token: token,
      p_name: input.name,
      p_location: input.location.trim(),
      p_email: input.email || null,
    });
  }
  const pending = state.pendingProductId;
  emit({ signupOpen: false, pendingProductId: null });
  await refreshWishlist();
  if (pending) await setSaved(pending, true);
}

export function closeWishlistSignup() {
  emit({ signupOpen: false, pendingProductId: null });
}

export function openWishlistSignup() {
  emit({ signupOpen: true, pendingProductId: null });
}

export async function createWishlistLink(): Promise<string> {
  const token = getToken(false);
  if (!token) throw new Error('not_linked');
  const { data, error } = await supabase.rpc('wishlist_create_link', { p_token: token });
  if (error || !data) throw new Error('Could not create a link. Please try again.');
  return `${window.location.origin}/me?wl=${data}`;
}

export async function redeemWishlistLink(code: string) {
  const token = getToken(true);
  if (!token) return;
  const { data, error } = await supabase.rpc('wishlist_redeem_link', { p_token: token, p_code: code });
  if (error) {
    showWishlistToast(/link_expired/.test(error.message || '') ? 'That wishlist link has expired or was already used.' : 'Could not open that wishlist link.', 'error');
    return;
  }
  applyMe(data as MeResponse);
  showWishlistToast('Your wishlist is now on this device', 'added');
}

export async function forgetWishlistDevice() {
  const token = getToken(false);
  if (token) await supabase.rpc('wishlist_forget_device', { p_token: token });
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CACHE_KEY);
  } catch {}
  emit({ linked: false, name: null, phoneHint: null, phoneMasked: null, location: null, email: null, verified: false, emailVerified: false, items: [] });
}

/** Prove a phone number with one of its order numbers. Links this device to that customer. */
export async function verifyWithOrder(phone: string, orderId: string) {
  const token = getToken(true);
  if (!token) throw new Error('Your browser is blocking storage, so we cannot remember you on this device.');
  const { data, error } = await supabase.rpc('account_verify_order', {
    p_token: token,
    p_phone: phone,
    p_order_id: orderId,
  });
  if (error) {
    const m = error.message || '';
    if (/invalid_phone/.test(m)) throw new Error('Please enter a valid Nigerian phone number, e.g. 0803 123 4567.');
    if (/too_many_attempts/.test(m)) throw new Error('Too many tries. Please wait an hour or chat with us on WhatsApp.');
    if (isMissingSetup(error)) throw new Error('This is not available yet. Please try again later.');
    throw new Error('Something went wrong. Please try again.');
  }
  const res = data as (MeResponse & { error?: string }) | null;
  if (res?.error === 'use_email') {
    throw new Error('This account signs in with email. Please use "Sign in with email" and enter the code we send you.');
  }
  if (res?.error === 'phone_in_use') {
    throw new Error('This phone number is already linked to a different email account. Please chat with us on WhatsApp for help.');
  }
  if (res?.error === 'other_phone') {
    throw new Error('Your account is already linked to a different phone number. Please chat with us on WhatsApp to change it.');
  }
  if (!res || res.error) {
    throw new Error('That order number doesn\'t match this phone number. Check your order confirmation and try again.');
  }
  applyMe(res);
}

// ---------------------------------------------------------------------
// Email code sign-in (Supabase Auth one-time code). The auth session lives
// only in memory for a moment: it proves the email, links this device, then
// is discarded. The device secret stays the customer's identity afterwards.
// ---------------------------------------------------------------------
let customerAuth: ReturnType<typeof createCustomerAuthClient> | null = null;
function getCustomerAuth() {
  if (!customerAuth) customerAuth = createCustomerAuthClient();
  return customerAuth;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Send a one-time sign-in code to this email address. */
export async function sendEmailLoginCode(email: string) {
  const clean = email.trim().toLowerCase();
  if (!EMAIL_RE.test(clean) || clean.length > 120) throw new Error('Please enter a valid email address.');
  const { error } = await getCustomerAuth().auth.signInWithOtp({ email: clean, options: { shouldCreateUser: true } });
  if (error) {
    const m = `${error.message || ''} ${(error as { code?: string }).code || ''}`;
    if (error.status === 429 || /rate limit|too many|security purposes/i.test(m)) {
      throw new Error('Too many codes requested. Please wait a minute and try again.');
    }
    if (/signups? not allowed|otp_disabled|email.*disabled/i.test(m)) {
      throw new Error('Email sign-in isn\'t switched on yet. Please chat with us on WhatsApp for now.');
    }
    throw new Error('We couldn\'t send the code. Please check the email address and try again.');
  }
}

/** Check the code from the email, then link this device to that email account. */
export async function verifyEmailLoginCode(email: string, code: string) {
  const clean = email.trim().toLowerCase();
  const token = code.replace(/\s/g, '');
  if (!/^[0-9]{6,10}$/.test(token)) throw new Error('Please enter the code from the email.');
  if (!getToken(true)) throw new Error('Your browser is blocking storage, so we cannot remember you on this device.');
  const auth = getCustomerAuth();
  const { error: otpError } = await auth.auth.verifyOtp({ email: clean, token, type: 'email' });
  if (otpError) {
    if (otpError.status === 429) throw new Error('Too many tries. Please wait a minute and try again.');
    throw new Error('That code is wrong or has expired. Check the latest email or send a new code.');
  }
  await linkSignedInAccount();
}

/** Links this device to the signed-in account, saves this device's orders to it, then signs the helper out. */
async function linkSignedInAccount() {
  const auth = getCustomerAuth();
  const deviceToken = getToken(true);
  try {
    if (!deviceToken) throw new Error('Your browser is blocking storage, so we cannot remember you on this device.');
    const { data, error } = await auth.rpc('account_email_link', { p_token: deviceToken });
    if (error) {
      if (isMissingSetup(error)) throw new Error('Sign-in isn\'t ready yet. Please try again later.');
      throw new Error('Something went wrong signing you in. Please try again.');
    }
    await claimDeviceOrders();
    applyMe(data as MeResponse);
  } finally {
    await auth.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

/** Orders this device placed (from checkout), with the phone number used for each. */
function deviceOrders(): { id: string; phone: string }[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem('dainty_customer_order_ids') || '[]');
    if (!Array.isArray(ids)) return [];
    const out: { id: string; phone: string }[] = [];
    for (const id of ids.slice(0, 50)) {
      if (typeof id !== 'string') continue;
      try {
        const rec = JSON.parse(localStorage.getItem(`dainty_order_${id}`) || 'null');
        const phone = rec && typeof rec.customer_phone === 'string' ? rec.customer_phone : '';
        if (phone) out.push({ id, phone });
      } catch {
        /* skip unreadable order */
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function claimOrders(orders: { id: string; phone: string }[]) {
  const token = getToken(false);
  if (!token || orders.length === 0) return;
  await supabase.rpc('account_claim_orders', { p_token: token, p_orders: orders }).then(
    () => undefined,
    () => undefined
  );
}

/** Save the orders this device has placed to the signed-in account. */
export async function claimDeviceOrders() {
  await claimOrders(deviceOrders());
}

/** Called after checkout saves an order: adds it to the customer's account when this device is signed in. */
export function claimOrderForAccount(orderId: string, phone?: string | null) {
  if (!orderId || !phone || typeof window === 'undefined') return;
  void claimOrders([{ id: orderId, phone }]);
}

let googleEnabled: Promise<boolean> | null = null;
/** True when Google sign-in is switched on in Supabase. */
export function isGoogleSignInEnabled(): Promise<boolean> {
  if (!googleEnabled) {
    googleEnabled = fetch(`${supabaseConfig.url}/auth/v1/settings`, { headers: { apikey: supabaseConfig.anonKey } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !!j?.external?.google)
      .catch(() => false);
  }
  return googleEnabled;
}

/** Send the customer to Google; they come back to /me to finish signing in. */
export async function signInWithGoogle() {
  if (!getToken(true)) throw new Error('Your browser is blocking storage, so we cannot remember you on this device.');
  const { error } = await getCustomerAuth().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/me` },
  });
  if (error) throw new Error('Google sign-in isn\'t available right now. Please use your email instead.');
}

/** True when the page was opened by Google sign-in coming back. */
export function hasSignInReturn() {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  return q.has('code') || q.has('error_description');
}

/** Finish Google sign-in after the redirect back to /me. */
export async function completeSignInReturn() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const failed = url.searchParams.get('error_description');
  ['code', 'error', 'error_code', 'error_description', 'state'].forEach((k) => url.searchParams.delete(k));
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  if (failed) throw new Error('Google sign-in was cancelled or failed. Please try again.');
  if (!code) return;
  const { error } = await getCustomerAuth().auth.exchangeCodeForSession(code);
  if (error) throw new Error('Google sign-in didn\'t finish. Please try again.');
  await linkSignedInAccount();
}

/** Update name, location and email for this device's customer. */
export async function updateAccountProfile(input: { name: string; location: string; email: string }) {
  const token = getToken(false);
  if (!token) throw new Error('not_linked');
  const { data, error } = await supabase.rpc('account_update_profile', {
    p_token: token,
    p_name: input.name,
    p_location: input.location,
    p_email: input.email,
  });
  if (error) {
    const m = error.message || '';
    if (/invalid_name/.test(m)) throw new Error('Please enter your full name.');
    if (/invalid_email/.test(m)) throw new Error('That email address doesn\'t look right. You can also leave it empty.');
    if (/invalid_location/.test(m)) throw new Error('Please shorten your location.');
    if (/not_linked/.test(m)) throw new Error('not_linked');
    throw new Error('Could not save your details. Please try again.');
  }
  applyMe(data as MeResponse);
}

export type CheckoutDetails = { name: string; phone: string; location: string; email: string };

/** Name, phone, location and email saved on the signed-in email account (null when not signed in). */
export async function fetchCheckoutDetails(): Promise<CheckoutDetails | null> {
  if (typeof window === 'undefined') return null;
  const token = getToken(false);
  if (!token) return null;
  try {
    const { data, error } = await supabase.rpc('account_checkout_details', { p_token: token });
    if (error || !data) return null;
    const d = data as Partial<CheckoutDetails>;
    return { name: d.name || '', phone: d.phone || '', location: d.location || '', email: d.email || '' };
  } catch {
    return null;
  }
}

/** Remember the checkout details on the signed-in email account, for checkout on any device. */
export async function saveCheckoutDetails(input: { name: string; phone: string; location: string }) {
  if (typeof window === 'undefined') return;
  const token = getToken(false);
  if (!token) return;
  try {
    await supabase.rpc('account_save_checkout_details', {
      p_token: token,
      p_name: input.name,
      p_phone: input.phone,
      p_location: input.location,
    });
  } catch {
    /* not signed in or not set up yet: nothing to save */
  }
}

/** Orders saved to this device's account, plus orders for its confirmed phone number. */
export async function fetchAccountOrders<T = Record<string, unknown>>(): Promise<T[]> {
  const token = getToken(false);
  if (!token) return [];
  const { data, error } = await supabase.rpc('account_orders', { p_token: token });
  if (error) return [];
  return (data as T[]) || [];
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useWishlist(): WishlistState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
}
