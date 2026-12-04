import {
  encryptToken, exchangeCode, exchangeLongLived, fetchProfile, getConfig, HttpError, IG_SCOPES, jsonError, requireStaff, verifyState,
} from '../../../../lib/instagram/server';

// Completes "Connect Instagram": swaps the one-time code for a 60-day token,
// confirms the account is a professional account, and stores the token encrypted.
export async function POST(request: Request) {
  try {
    const { db, email } = await requireStaff(request);
    const cfg = getConfig(request);
    const body = (await request.json().catch(() => ({}))) as { code?: string; state?: string };
    if (!body.code || !body.state) throw new HttpError(400, 'Missing Instagram sign-in code.');
    verifyState(body.state, email, cfg.appSecret);

    const short = await exchangeCode(cfg, body.code);
    if (short.permissions.length) {
      const missing = IG_SCOPES.filter((s) => !short.permissions.includes(s));
      if (missing.length) throw new HttpError(403, `Instagram did not grant: ${missing.join(', ')}. Please reconnect and allow all requested permissions.`);
    }
    const long = await exchangeLongLived(cfg, short.shortToken);
    const profile = await fetchProfile(long.token);
    const igUserId = String(profile.user_id || profile.id || short.userId);
    const accountType = (profile.account_type || '').toUpperCase();
    if (accountType && !['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(accountType)) {
      throw new HttpError(400, `@${profile.username} is a ${accountType.toLowerCase()} account. Switch it to a Business or Creator account in the Instagram app, then connect again.`);
    }

    const now = new Date().toISOString();
    const { error } = await db.from('instagram_connection').upsert({
      id: 1,
      ig_user_id: igUserId,
      username: profile.username || null,
      account_type: profile.account_type || null,
      profile_picture_url: profile.profile_picture_url || null,
      token_ciphertext: encryptToken(long.token),
      token_expires_at: long.expiresAt,
      token_refreshed_at: now,
      connected_by: email,
      connected_at: now,
      updated_at: now,
    });
    if (error) throw new HttpError(500, `Connected to Instagram but could not save the connection: ${error.message}`);
    return Response.json({ ok: true, username: profile.username, accountType: profile.account_type });
  } catch (err) {
    return jsonError(err);
  }
}
