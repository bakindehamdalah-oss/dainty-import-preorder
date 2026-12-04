import { buildAuthorizeUrl, getConfig, jsonError, requireStaff, signState } from '../../../../lib/instagram/server';

// Starts "Connect Instagram": returns Meta's official Instagram login URL.
export async function POST(request: Request) {
  try {
    const { email } = await requireStaff(request);
    const cfg = getConfig(request);
    const state = signState(email, cfg.appSecret);
    return Response.json({ url: buildAuthorizeUrl(cfg, state), state });
  } catch (err) {
    return jsonError(err);
  }
}
