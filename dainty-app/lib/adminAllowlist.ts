// Server-only second check for the staff dashboard.
// ADMIN_EMAILS is a Vercel environment variable (comma-separated emails). It is read
// only on the server and is never sent to the browser. A dashboard account must be on
// both this list and the dainty_admins table in Supabase.
// If ADMIN_EMAILS is not set, only the Supabase dainty_admins check applies.

export function adminEmailList(): string[] | null {
  const raw = process.env.ADMIN_EMAILS;
  if (!raw || !raw.trim()) return null;
  return raw
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedAdminEmail(email: string | null | undefined): boolean {
  const list = adminEmailList();
  if (!list) return true;
  if (!email) return false;
  return list.includes(email.trim().toLowerCase());
}
