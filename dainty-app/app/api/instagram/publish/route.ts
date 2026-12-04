import {
  getUsableToken, HttpError, ig, isAllowedSlideUrl, jsonError, loadConnection, MetaError, requireStaff, sleep,
} from '../../../../lib/instagram/server';

export const maxDuration = 60;

type Slide = { key: string; url: string; label?: string };
type PostRow = {
  id: string;
  product_id: string;
  product_name: string;
  slides: Slide[];
  caption: string;
  status: 'draft' | 'publishing' | 'published' | 'failed';
  ig_container_id: string | null;
  ig_media_id: string | null;
  attempts: number;
  publishing_started_at: string | null;
  published_at: string | null;
};

const STALE_LOCK_MS = 3 * 60 * 1000;
const POLL_BUDGET_MS = 40 * 1000;

class StillProcessing extends Error {}

async function waitUntilReady(containerId: string, token: string, deadline: number, what: string) {
  let delay = 1500;
  for (;;) {
    const s = await ig.containerStatus(containerId, token);
    const code = (s.status_code || '').toUpperCase();
    if (code === 'FINISHED' || code === 'PUBLISHED') return;
    if (code === 'ERROR' || code === 'EXPIRED') {
      throw new MetaError(`Instagram could not process ${what}: ${s.status || code}`, 422);
    }
    if (Date.now() + delay > deadline) throw new StillProcessing(`Instagram is still processing ${what}.`);
    await sleep(delay);
    delay = Math.min(delay + 1000, 4000);
  }
}

/**
 * Publishes a saved carousel with Meta's official Content Publishing API:
 * one container per slide -> carousel container -> wait for FINISHED -> media_publish.
 * "published" is recorded only after Instagram returns the new media ID.
 */
export async function POST(request: Request) {
  let postId = '';
  let ctx: Awaited<ReturnType<typeof requireStaff>> | null = null;
  let locked = false;
  let mediaPublished = false;
  try {
    ctx = await requireStaff(request);
    const { db, email } = ctx;
    const body = (await request.json().catch(() => ({}))) as { postId?: string; confirmRepublish?: boolean };
    postId = String(body.postId || '');
    if (!postId) throw new HttpError(400, 'Choose a saved carousel to publish.');

    const { data: post, error: postErr } = await db.from('instagram_posts').select('*').eq('id', postId).maybeSingle();
    if (postErr) throw new HttpError(500, `Could not load the carousel: ${postErr.message}`);
    if (!post) throw new HttpError(404, 'This carousel no longer exists.');
    const row = post as PostRow;

    if (row.status === 'published') throw new HttpError(409, 'This carousel is already published on Instagram.');
    const lockAge = row.publishing_started_at ? Date.now() - new Date(row.publishing_started_at).getTime() : Infinity;
    if (row.status === 'publishing' && lockAge < STALE_LOCK_MS) {
      throw new HttpError(409, 'This carousel is already being published. Please wait a moment and refresh.');
    }

    // Duplicate protection: the same product already on Instagram needs an explicit confirmation.
    const { data: already } = await db
      .from('instagram_posts')
      .select('id, published_at, permalink')
      .eq('product_id', row.product_id)
      .eq('status', 'published')
      .order('published_at', { ascending: false })
      .limit(1);
    if (already && already.length && !body.confirmRepublish) {
      return Response.json({
        error: `${row.product_name} was already published to Instagram on ${new Date(already[0].published_at).toLocaleString('en-NG')}. Confirm to publish it again.`,
        code: 'already_published',
        previous: already[0],
      }, { status: 409 });
    }

    const slides = Array.isArray(row.slides) ? row.slides : [];
    if (slides.length < 1) throw new HttpError(400, 'Save at least one slide before publishing.');
    if (slides.length > 10) throw new HttpError(400, 'Instagram carousels can have at most 10 slides.');
    for (const s of slides) {
      if (!s?.url || !isAllowedSlideUrl(s.url)) throw new HttpError(400, 'One of the slides is not a saved public image. Save the carousel again.');
    }
    const caption = String(row.caption || '');
    if (caption.length > 2200) throw new HttpError(400, `The caption is ${caption.length} characters. Instagram allows 2,200.`);
    if ((caption.match(/(^|\s)#[^\s#]+/g) || []).length > 30) throw new HttpError(400, 'Instagram allows at most 30 hashtags.');

    const conn = await loadConnection(db);
    if (!conn) throw new HttpError(400, 'Connect the Dainty Import Instagram account first.');
    const token = await getUsableToken(db, conn);

    // Take the publishing lock (also blocked by a unique index per product).
    const now = new Date().toISOString();
    const lockQuery = db
      .from('instagram_posts')
      .update({ status: 'publishing', publishing_started_at: now, error_message: null, attempts: (row.attempts || 0) + 1, updated_at: now, ig_user_id: conn.ig_user_id, ig_username: conn.username })
      .eq('id', postId)
      .select('id');
    const { data: lockRows, error: lockErr } = row.status === 'publishing'
      ? await lockQuery.eq('status', 'publishing').eq('publishing_started_at', row.publishing_started_at as string)
      : await lockQuery.in('status', ['draft', 'failed']);
    if (lockErr) {
      if (lockErr.code === '23505') throw new HttpError(409, 'Another carousel for this product is being published right now.');
      throw new HttpError(500, `Could not start publishing: ${lockErr.message}`);
    }
    if (!lockRows || lockRows.length === 0) throw new HttpError(409, 'This carousel is already being published. Please refresh.');
    locked = true;

    // Respect Instagram's 24-hour publishing limit when Meta reports it.
    try {
      const lim = await ig.publishingLimit(conn.ig_user_id, token);
      const d = lim.data?.[0];
      if (d && d.config?.quota_total && (d.quota_usage || 0) >= d.config.quota_total) {
        throw new HttpError(429, `Instagram's limit of ${d.config.quota_total} posts in 24 hours has been reached. Try again later.`);
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }

    const deadline = Date.now() + POLL_BUDGET_MS;
    let creationId: string | null = null;

    // Resume a carousel container from an earlier attempt if Meta finished processing it.
    if (row.ig_container_id) {
      try {
        const s = await ig.containerStatus(row.ig_container_id, token);
        if ((s.status_code || '').toUpperCase() === 'FINISHED') creationId = row.ig_container_id;
      } catch {
        creationId = null;
      }
    }

    if (!creationId) {
      if (slides.length === 1) {
        const c = await ig.createImageContainer(conn.ig_user_id, token, slides[0].url, false, caption);
        creationId = c.id;
      } else {
        const children: string[] = [];
        for (let i = 0; i < slides.length; i++) {
          const c = await ig.createImageContainer(conn.ig_user_id, token, slides[i].url, true);
          children.push(c.id);
        }
        for (let i = 0; i < children.length; i++) {
          await waitUntilReady(children[i], token, deadline, `slide ${i + 1}`);
        }
        const carousel = await ig.createCarouselContainer(conn.ig_user_id, token, children, caption);
        creationId = carousel.id;
      }
      await db.from('instagram_posts').update({ ig_container_id: creationId, updated_at: new Date().toISOString() }).eq('id', postId);
      await waitUntilReady(creationId, token, deadline, slides.length === 1 ? 'the image' : 'the carousel');
    }

    const published = await ig.publish(conn.ig_user_id, token, creationId);
    mediaPublished = true;
    const publishedAt = new Date().toISOString();
    const record = { status: 'published', ig_media_id: published.id, published_at: publishedAt, error_message: null, updated_at: publishedAt };
    let { error: recordErr } = await db.from('instagram_posts').update(record).eq('id', postId);
    if (recordErr) ({ error: recordErr } = await db.from('instagram_posts').update(record).eq('id', postId));

    let permalink: string | null = null;
    try {
      const m = await ig.media(published.id, token);
      permalink = m.permalink || null;
      if (permalink) await db.from('instagram_posts').update({ permalink }).eq('id', postId);
    } catch {
      // The post is live; the link can be looked up later.
    }

    return Response.json({
      ok: true, mediaId: published.id, permalink, publishedAt, publishedBy: email,
      ...(recordErr ? { warning: `Published on Instagram (media ${published.id}), but the history record could not be saved: ${recordErr.message}` } : {}),
    });
  } catch (err) {
    if (ctx && postId && locked && !mediaPublished) {
      const message = err instanceof StillProcessing
        ? `${err.message} Press Retry in a minute to finish publishing.`
        : err instanceof Error ? err.message : 'Publishing failed.';
      await ctx.db.from('instagram_posts').update({ status: 'failed', error_message: message, updated_at: new Date().toISOString() }).eq('id', postId);
      return Response.json({ error: message }, { status: err instanceof MetaError ? 502 : err instanceof StillProcessing ? 504 : err instanceof HttpError ? err.status : 500 });
    }
    if (mediaPublished) {
      return Response.json({ ok: true, warning: 'Published on Instagram, but the history record could not be fully updated.' });
    }
    return jsonError(err);
  }
}
