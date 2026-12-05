import { createClient } from '@supabase/supabase-js';
import { isAllowedAdminEmail } from '../../../../lib/adminAllowlist';

// Confirms a signed-in account may open the staff dashboard.
// It must be on the Supabase dainty_admins list AND (when set) the server-only ADMIN_EMAILS list.
export async function POST(request: Request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!token) return Response.json({ allowed: false, error: 'Please sign in again.' }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return Response.json({ allowed: false, error: 'Supabase is not configured on the server.' }, { status: 500 });

  const db = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: userData, error: userErr } = await db.auth.getUser(token);
  const email = userData?.user?.email;
  if (userErr || !email) return Response.json({ allowed: false, error: 'Your session has expired. Please sign in again.' }, { status: 401 });

  const { data: isStaff, error: staffErr } = await db.rpc('is_dainty_admin');
  if (staffErr) return Response.json({ allowed: false, error: 'Could not confirm staff access right now.' }, { status: 500 });

  if (isStaff !== true || !isAllowedAdminEmail(email)) {
    return Response.json({ allowed: false }, { status: 403 });
  }
  return Response.json({ allowed: true });
}
