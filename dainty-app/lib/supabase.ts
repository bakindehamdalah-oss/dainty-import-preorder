import { createClient } from '@supabase/supabase-js';

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_URL.startsWith('http')
    ? process.env.NEXT_PUBLIC_SUPABASE_URL
    : 'https://placeholder.supabase.co';

const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const supabaseConfig = { url: supabaseUrl, anonKey: supabaseAnonKey };

/**
 * Separate client used only for customer sign-in on My Account (email code or Google).
 * It keeps its sign-in under its own storage key just long enough to link the device,
 * then signs out, so it can never affect the staff dashboard login.
 */
export function createCustomerAuthClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'dainty-customer-signin',
    },
  });
}
