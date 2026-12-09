import {
  encryptToken, exchangeCode, fetchGrantedPermissions, fetchProfile, getConfig, HttpError, IG_SCOPES, jsonError,
  listSharedAccounts, loadConnection, requireStaff, verifyState,
} from '../../../../lib/instagram/server';

// Completes "Connect Instagram" (Unified Login): swaps the one-time code for a token,
// finds the Instagram professional account that was shared, and stores the token encrypted.
export async function POST(request: Request) {
  try {
    const { db, email } = await requireStaff(request);
    const cfg = getConfig(request);
    const body = (await request.json().catch(() => ({}))) as { code?: string; state?: string };
    if (!body.code || !body.state) throw new HttpError(400, 'Missing Instagram sign-in code.');
    verifyState(body.state, email, cfg.appSecret);

    const { token, expiresAt } = await exchangeCode(cfg, body.code);

    const granted = await fetchGrantedPermissions(token);
    if (granted.length) {
      const missing = IG_SCOPES.filter((s) => !granted.includes(s));
      if (missing.length) throw new HttpError(403, `Instagram did not grant: ${missing.join(', ')}. Check the login configuration in your Meta app, then reconnect and allow all requested permissions.`);
    }

    const accounts = await listSharedAccounts(token);
    if (accounts.length === 0) {
      throw new HttpError(400, 'No Instagram account was shared. Make sure the Instagram account is a Business or Creator account added to your Meta business portfolio, then connect again and select it.');
    }
    let chosen = accounts[0];
    if (accounts.length > 1) {
      const existing = await loadConnection(db).catch(() => null);
      const match = existing ? accounts.find((a) => a.id === existing.ig_user_id) : undefined;
      if (!match) {
        throw new HttpError(400, `More than one Instagram account was shared (${accounts.map((a) => `@${a.username || a.id}`).join(', ')}). Connect again and select only the Dainty Import account.`);
      }
      chosen = match;
    }

    let profile: { id: string; username?: string; profile_picture_url?: string } = { id: chosen.id, username: chosen.username };
    try {
      profile = await fetchProfile(chosen.id, token);
    } catch {
      // Keep the basic details from the account list.
    }

    const now = new Date().toISOString();
    const { error } = await db.from('instagram_connection').upsert({
      id: 1,
      ig_user_id: chosen.id,
      username: profile.username || chosen.username || null,
      account_type: 'BUSINESS',
      profile_picture_url: profile.profile_picture_url || null,
      token_ciphertext: encryptToken(token),
      token_expires_at: expiresAt,
      token_refreshed_at: now,
      connected_by: email,
      connected_at: now,
      updated_at: now,
    });
    if (error) throw new HttpError(500, `Connected to Instagram but could not save the connection: ${error.message}`);
    return Response.json({ ok: true, username: profile.username || chosen.username, accountType: 'BUSINESS' });
  } catch (err) {
    return jsonError(err);
  }
}
