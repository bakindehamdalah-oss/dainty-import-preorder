import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { supabase } from './supabase';

/**
 * Client the Dainty dashboard uses for the orders table.
 * Once the secure-orders SQL is installed, signed-in Dainty staff read orders
 * with their own session. Until then, keep the previous behaviour so orders
 * never disappear from the dashboard during the switch-over.
 */
let cached: SupabaseClient | null = null;

export async function ordersClient(): Promise<SupabaseClient> {
  if (cached) return cached;
  const { error } = await supabase.rpc('is_dainty_admin');
  const missing = error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''));
  if (!missing) {
    cached = supabase;
    return cached;
  }
  cached = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-key',
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'dainty-orders-legacy' } }
  );
  return cached;
}
