import { HttpError, jsonError, requireStaff } from '../../../../lib/instagram/server';

// Removes the stored Instagram login. Publishing history is kept.
export async function POST(request: Request) {
  try {
    const { db } = await requireStaff(request);
    const { error } = await db.from('instagram_connection').delete().eq('id', 1);
    if (error) throw new HttpError(500, `Could not disconnect: ${error.message}`);
    return Response.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
