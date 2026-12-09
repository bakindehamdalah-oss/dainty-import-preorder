// Server-only helpers for the Instagram Publishing Centre.
// Runs inside Next.js route handlers on Vercel. Nothing here is sent to the browser.
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { isAllowedAdminEmail } from '../adminAllowlist';

// Instagram API with Unified Login (Facebook Login for Business + a login configuration).
// Meta no longer offers "Instagram login" for newly created apps.
export const IG_SCOPES = ['instagram_basic', 'instagram_content_publish'];

// Meta hosts. The override variables exist only so the flow can be tested
// against a local stand-in; leave them unset in production.
const GRAPH_VERSION = process.env.INSTAGRAM_GRAPH_VERSION || 'v26.0';
const GRAPH_HOST = process.env.INSTAGRAM_GRAPH_HOST_OVERRIDE || 'https://graph.facebook.com';
const AUTH_HOST = process.env.INSTAGRAM_AUTH_HOST_OVERRIDE || 'https://www.facebook.com';

export type IgConfig = {
  appId: string;
  appSecret: string;
  configId: string;
  redirectUri: string;
};

export type ConfigStatus = {
  configured: boolean;
  missing: string[];
  redirectUri: string;
};

function siteOrigin(request: Request): string {
  const configured = process.env.INSTAGRAM_REDIRECT_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL;
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, '');
  return new URL(request.url).origin;
}

export function getConfigStatus(request: Request): ConfigStatus {
  const missing: string[] = [];
  if (!process.env.INSTAGRAM_APP_ID) missing.push('INSTAGRAM_APP_ID');
  if (!process.env.INSTAGRAM_APP_SECRET) missing.push('INSTAGRAM_APP_SECRET');
  if (!process.env.INSTAGRAM_CONFIG_ID) missing.push('INSTAGRAM_CONFIG_ID');
  return {
    configured: missing.length === 0,
    missing,
    redirectUri: `${siteOrigin(request)}/api/instagram/callback`,
  };
}

export function getConfig(request: Request): IgConfig {
  const status = getConfigStatus(request);
  if (!status.configured) {
    throw new HttpError(503, `Instagram is not set up yet. Missing on Vercel: ${status.missing.join(', ')}.`);
  }
  return {
    appId: process.env.INSTAGRAM_APP_ID as string,
    appSecret: process.env.INSTAGRAM_APP_SECRET as string,
    configId: process.env.INSTAGRAM_CONFIG_ID as string,
    redirectUri: status.redirectUri,
  };
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function jsonError(err: unknown) {
  if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  return Response.json({ error: message }, { status: 500 });
}

// ---------- Staff check ----------

export type StaffContext = { db: SupabaseClient; email: string };

/** Confirms the caller is signed in to the dashboard as Dainty staff, and returns a database client acting as them. */
export async function requireStaff(request: Request): Promise<StaffContext> {
  const auth = request.headers.get('authorization') || '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!token) throw new HttpError(401, 'Please sign in to the dashboard again.');

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new HttpError(500, 'Supabase is not configured on the server.');

  const db = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userErr } = await db.auth.getUser(token);
  if (userErr || !userData?.user?.email) throw new HttpError(401, 'Your dashboard session has expired. Please sign in again.');

  const { data: isAdmin, error: adminErr } = await db.rpc('is_dainty_admin');
  if (adminErr) {
    throw new HttpError(500, `Could not confirm staff access (${adminErr.message}). Run supabase/instagram.sql in Supabase first.`);
  }
  if (isAdmin !== true || !isAllowedAdminEmail(userData.user.email)) throw new HttpError(403, 'Only Dainty staff can use Instagram publishing.');
  return { db, email: userData.user.email };
}

// ---------- Token encryption ----------

function tokenKey(): Buffer {
  const secret = process.env.INSTAGRAM_TOKEN_ENCRYPTION_KEY || process.env.INSTAGRAM_APP_SECRET || '';
  if (!secret) throw new HttpError(503, 'INSTAGRAM_APP_SECRET is missing on Vercel.');
  return createHash('sha256').update(`dainty-instagram-token:${secret}`).digest();
}

export function encryptToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const enc = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptToken(payload: string): string {
  const [v, ivB, tagB, encB] = payload.split('.');
  if (v !== 'v1' || !ivB || !tagB || !encB) throw new HttpError(500, 'Stored Instagram token is unreadable. Please reconnect Instagram.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(ivB, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encB, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new HttpError(401, 'The saved Instagram login can no longer be read (the app secret may have changed). Please reconnect Instagram.');
  }
}

// ---------- OAuth state (signed, short-lived, tied to the staff member) ----------

export function signState(email: string, appSecret: string): string {
  const body = Buffer.from(JSON.stringify({ e: email.toLowerCase(), t: Date.now(), n: randomBytes(8).toString('hex') })).toString('base64url');
  const sig = createHmac('sha256', appSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyState(state: string, email: string, appSecret: string) {
  const [body, sig] = (state || '').split('.');
  if (!body || !sig) throw new HttpError(400, 'Instagram sign-in link is invalid. Please try connecting again.');
  const expected = createHmac('sha256', appSecret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(400, 'Instagram sign-in link could not be verified. Please try connecting again.');
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { e: string; t: number };
  if (data.e !== email.toLowerCase()) throw new HttpError(403, 'This Instagram sign-in was started by a different staff account.');
  if (Date.now() - data.t > 15 * 60 * 1000) throw new HttpError(400, 'The Instagram sign-in took too long. Please try connecting again.');
}

export function buildAuthorizeUrl(cfg: IgConfig, state: string): string {
  // Unified Login: the login configuration (config_id) decides the permissions and assets requested.
  const u = new URL(`${AUTH_HOST}/${GRAPH_VERSION}/dialog/oauth`);
  u.searchParams.set('client_id', cfg.appId);
  u.searchParams.set('config_id', cfg.configId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('override_default_response_type', 'true');
  u.searchParams.set('prompt', 'login');
  u.searchParams.set('state', state);
  return u.toString();
}

// ---------- Meta API calls ----------

type MetaErrorBody = { error?: { message?: string; type?: string; code?: number; error_subcode?: number; error_user_msg?: string; error_user_title?: string } ; error_message?: string; error_type?: string };

export class MetaError extends Error {
  code?: number;
  subcode?: number;
  httpStatus: number;
  constructor(message: string, httpStatus: number, code?: number, subcode?: number) {
    super(message);
    this.httpStatus = httpStatus;
    this.code = code;
    this.subcode = subcode;
  }
}

async function readMeta<T>(res: Response, step: string): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok || (body && typeof body === 'object' && 'error' in (body as object) && (body as MetaErrorBody).error)) {
    const b = (body || {}) as MetaErrorBody;
    const e = b.error;
    const parts = [e?.error_user_title, e?.error_user_msg, e?.message, b.error_message].filter(Boolean);
    const detail = parts.length ? parts.join(' — ') : text.slice(0, 300) || `HTTP ${res.status}`;
    const codeText = e?.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : '';
    throw new MetaError(`Instagram ${step} failed: ${detail}${codeText}`, res.status, e?.code, e?.error_subcode);
  }
  return body as T;
}

export async function exchangeCode(cfg: IgConfig, code: string) {
  const u = new URL(`${GRAPH_HOST}/${GRAPH_VERSION}/oauth/access_token`);
  u.searchParams.set('client_id', cfg.appId);
  u.searchParams.set('client_secret', cfg.appSecret);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('code', code.replace(/#_=?_?$/, ''));
  const res = await fetch(u, { cache: 'no-store' });
  const body = await readMeta<{ access_token?: string; expires_in?: number }>(res, 'sign-in');
  if (!body?.access_token) throw new MetaError('Instagram sign-in failed: no access token was returned.', 502);
  const expiresIn = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0 ? body.expires_in : null;
  return { token: body.access_token, expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null };
}

/** Permissions the person actually granted. Empty when Meta does not report them. */
export async function fetchGrantedPermissions(token: string): Promise<string[]> {
  try {
    const r = await graphGet<{ data?: { permission: string; status?: string }[] }>('me/permissions', token, {}, 'permission check');
    return (r.data || []).filter((p) => p.status === 'granted').map((p) => p.permission);
  } catch {
    return [];
  }
}

type IgAccount = { id: string; username?: string };

/** Instagram professional accounts shared during sign-in. */
export async function listSharedAccounts(token: string): Promise<IgAccount[]> {
  const found = new Map<string, IgAccount>();
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const params: Record<string, string> = { fields: 'id,username' };
    if (after) params.after = after;
    let r: { data?: { id: string | number; username?: string }[]; paging?: { cursors?: { after?: string } } };
    try {
      r = await graphGet('me/assigned_instagram_accounts', token, params, 'account lookup');
    } catch {
      break;
    }
    const data = Array.isArray(r.data) ? r.data : [];
    for (const a of data) if (a?.id != null) found.set(String(a.id), { id: String(a.id), username: a.username });
    const next = r.paging?.cursors?.after;
    if (!data.length || !next || next === after) break;
    after = next;
  }
  if (found.size === 0) {
    // Fallback for accounts linked through a Facebook Page.
    try {
      const r = await graphGet<{ data?: { instagram_business_account?: { id: string; username?: string } }[] }>(
        'me/accounts', token, { fields: 'instagram_business_account{id,username}' }, 'account lookup',
      );
      for (const p of r.data || []) {
        const a = p.instagram_business_account;
        if (a?.id) found.set(String(a.id), { id: String(a.id), username: a.username });
      }
    } catch {
      // No Page-linked accounts.
    }
  }
  return [...found.values()];
}

export async function fetchProfile(igUserId: string, token: string) {
  return graphGet<{ id: string; username?: string; name?: string; profile_picture_url?: string }>(
    igUserId, token, { fields: 'id,username,name,profile_picture_url' }, 'profile lookup',
  );
}

async function graphPost<T>(path: string, token: string, params: Record<string, string>, step: string): Promise<T> {
  const form = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(`${GRAPH_HOST}/${GRAPH_VERSION}/${path}`, { method: 'POST', body: form, cache: 'no-store' });
  return readMeta<T>(res, step);
}

async function graphGet<T>(path: string, token: string, params: Record<string, string>, step: string): Promise<T> {
  const u = new URL(`${GRAPH_HOST}/${GRAPH_VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', token);
  const res = await fetch(u, { cache: 'no-store' });
  return readMeta<T>(res, step);
}

export const ig = {
  createImageContainer: (igUserId: string, token: string, imageUrl: string, asCarouselItem: boolean, caption?: string) =>
    graphPost<{ id: string }>(`${igUserId}/media`, token, {
      image_url: imageUrl,
      ...(asCarouselItem ? { is_carousel_item: 'true' } : {}),
      ...(caption !== undefined ? { caption } : {}),
    }, 'image upload'),
  createCarouselContainer: (igUserId: string, token: string, children: string[], caption: string) =>
    graphPost<{ id: string }>(`${igUserId}/media`, token, { media_type: 'CAROUSEL', children: children.join(','), caption }, 'carousel creation'),
  containerStatus: (containerId: string, token: string) =>
    graphGet<{ id: string; status_code?: string; status?: string }>(containerId, token, { fields: 'status_code,status' }, 'processing check'),
  publish: (igUserId: string, token: string, creationId: string) =>
    graphPost<{ id: string }>(`${igUserId}/media_publish`, token, { creation_id: creationId }, 'publish'),
  media: (mediaId: string, token: string) =>
    graphGet<{ id: string; permalink?: string; timestamp?: string }>(mediaId, token, { fields: 'id,permalink,timestamp' }, 'post lookup'),
  publishingLimit: (igUserId: string, token: string) =>
    graphGet<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>(`${igUserId}/content_publishing_limit`, token, { fields: 'quota_usage,config' }, 'publishing limit check'),
};

// ---------- Connection storage ----------

export type ConnectionRow = {
  id: number;
  ig_user_id: string;
  username: string | null;
  account_type: string | null;
  profile_picture_url: string | null;
  token_ciphertext: string;
  token_expires_at: string | null;
  token_refreshed_at: string;
  connected_by: string | null;
  connected_at: string;
};

export async function loadConnection(db: SupabaseClient): Promise<ConnectionRow | null> {
  const { data, error } = await db.from('instagram_connection').select('*').eq('id', 1).maybeSingle();
  if (error) {
    if (/relation .* does not exist|could not find the table/i.test(error.message)) {
      throw new HttpError(503, 'Instagram tables are missing. Run supabase/instagram.sql in the Supabase SQL Editor.');
    }
    throw new HttpError(500, `Could not read the Instagram connection: ${error.message}`);
  }
  return (data as ConnectionRow) || null;
}

/** Returns the stored token. Unified Login tokens are not refreshed; reconnect when one expires. */
export async function getUsableToken(db: SupabaseClient, conn: ConnectionRow): Promise<string> {
  void db;
  const token = decryptToken(conn.token_ciphertext);
  const expiresAt = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : null;
  if (expiresAt !== null && expiresAt <= Date.now()) {
    throw new HttpError(401, 'The Instagram login has expired. Please reconnect Instagram.');
  }
  return token;
}

/** Image URLs sent to Meta must be public files in this project's Supabase Storage. */
export function isAllowedSlideUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://invalid.local');
    return u.protocol === base.protocol && u.host === base.host && u.pathname.startsWith('/storage/v1/object/public/');
  } catch {
    return false;
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
