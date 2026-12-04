import { getConfigStatus, jsonError, loadConnection, requireStaff } from '../../../../lib/instagram/server';

// Connection status for the dashboard. Never returns the access token.
export async function GET(request: Request) {
  try {
    const { db } = await requireStaff(request);
    const config = getConfigStatus(request);
    let connection = null;
    let tablesReady = true;
    try {
      const row = await loadConnection(db);
      if (row) {
        connection = {
          igUserId: row.ig_user_id,
          username: row.username,
          accountType: row.account_type,
          profilePictureUrl: row.profile_picture_url,
          connectedBy: row.connected_by,
          connectedAt: row.connected_at,
          tokenExpiresAt: row.token_expires_at,
          expired: row.token_expires_at ? new Date(row.token_expires_at).getTime() <= Date.now() : false,
        };
      }
    } catch (err) {
      if (err instanceof Error && /tables are missing/i.test(err.message)) tablesReady = false;
      else throw err;
    }
    return Response.json({ config, tablesReady, connection });
  } catch (err) {
    return jsonError(err);
  }
}
