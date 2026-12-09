-- =====================================================================
-- Dainty Import: Instagram "link in bio" shop page (/shop)
-- Run once in Supabase > SQL Editor > New query > Run, AFTER instagram.sql.
-- Safe to run again. Adds one read-only function. It does not change
-- products, orders, customers, payments, shipping, wishlists or the
-- Instagram tables themselves.
--
-- Visitors can see ONLY posts that are already public on Instagram
-- (status = 'published'): the product, the first slide image and the
-- Instagram link. Drafts, failed posts, captions, staff emails, account
-- IDs and tokens are never returned.
-- =====================================================================

create or replace function public.instagram_shop_feed(max_posts integer default 60)
returns table (
  post_id uuid,
  product_id text,
  product_name text,
  image_url text,
  permalink text,
  published_at timestamptz
)
language sql stable security definer
set search_path = public
as $$
  select
    p.id,
    p.product_id,
    p.product_name,
    coalesce(nullif(p.slides -> 0 ->> 'url', ''), p.product_image),
    p.permalink,
    p.published_at
  from public.instagram_posts p
  where p.status = 'published'
  order by p.published_at desc nulls last, p.created_at desc
  limit least(greatest(coalesce(max_posts, 60), 1), 120);
$$;

revoke all on function public.instagram_shop_feed(integer) from public;
grant execute on function public.instagram_shop_feed(integer) to anon, authenticated;

select 'Instagram shop page ready' as result;
