// Meta sends the admin back here after they approve access.
// The code is handed to the dashboard, which finishes the connection with
// the signed-in staff session (see /api/instagram/finish).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const target = new URL('/admin', url.origin);
  target.searchParams.set('tab', 'social');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error_description') || url.searchParams.get('error_reason') || url.searchParams.get('error');
  if (code) target.searchParams.set('ig_code', code.replace(/#_$/, ''));
  if (state) target.searchParams.set('ig_state', state);
  if (error && !code) target.searchParams.set('ig_error', error.slice(0, 300));
  return new Response(null, { status: 302, headers: { Location: target.toString(), 'Cache-Control': 'no-store' } });
}
