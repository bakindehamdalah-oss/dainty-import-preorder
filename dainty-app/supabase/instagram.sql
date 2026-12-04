-- =====================================================================
-- Dainty Import: Instagram Product Publishing Centre
-- Run once in Supabase > SQL Editor > New query > Run.
-- Safe to run again. Adds two new tables only. It does not change
-- products, orders, customers, payments, shipping or wishlists.
-- =====================================================================

-- Staff check (same definition as secure-orders.sql, repeated so this
-- file also works on its own).
create table if not exists public.dainty_admins (
  email text primary key
);
alter table public.dainty_admins enable row level security;
revoke all on public.dainty_admins from anon, authenticated;
insert into public.dainty_admins (email) values
  ('daintyimport@gmail.com'),
  ('bakindehamdalah@gmail.com')
on conflict (email) do nothing;

create or replace function public.is_dainty_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.dainty_admins
    where lower(trim(email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;
grant execute on function public.is_dainty_admin() to authenticated;

-- 1. The connected Instagram account (one row).
--    The access token is stored ENCRYPTED by the server (AES-256-GCM with a
--    key derived from INSTAGRAM_APP_SECRET, which only exists on Vercel).
--    The browser never receives this column.
create table if not exists public.instagram_connection (
  id smallint primary key default 1 check (id = 1),
  ig_user_id text not null,
  username text,
  account_type text,
  profile_picture_url text,
  token_ciphertext text not null,
  token_expires_at timestamptz,
  token_refreshed_at timestamptz not null default now(),
  connected_by text,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.instagram_connection enable row level security;
revoke all on public.instagram_connection from anon;
grant select, insert, update, delete on public.instagram_connection to authenticated;
drop policy if exists "Dainty staff manage instagram connection" on public.instagram_connection;
create policy "Dainty staff manage instagram connection" on public.instagram_connection
  for all to authenticated
  using (public.is_dainty_admin()) with check (public.is_dainty_admin());

-- 2. Saved carousels and publishing history.
create table if not exists public.instagram_posts (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  product_name text not null,
  product_image text,
  slides jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  caption text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'publishing', 'published', 'failed')),
  ig_user_id text,
  ig_username text,
  ig_container_id text,
  ig_media_id text,
  permalink text,
  error_message text,
  attempts integer not null default 0,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  publishing_started_at timestamptz,
  published_at timestamptz
);
create index if not exists instagram_posts_product_idx on public.instagram_posts (product_id, created_at desc);
create index if not exists instagram_posts_status_idx on public.instagram_posts (status, created_at desc);
alter table public.instagram_posts enable row level security;
revoke all on public.instagram_posts from anon;
grant select, insert, update, delete on public.instagram_posts to authenticated;
-- Published posts are a permanent record: staff can't delete them by accident.
drop policy if exists "Dainty staff manage instagram posts" on public.instagram_posts;
drop policy if exists "Dainty staff read instagram posts" on public.instagram_posts;
create policy "Dainty staff read instagram posts" on public.instagram_posts
  for select to authenticated using (public.is_dainty_admin());
drop policy if exists "Dainty staff add instagram posts" on public.instagram_posts;
create policy "Dainty staff add instagram posts" on public.instagram_posts
  for insert to authenticated with check (public.is_dainty_admin());
drop policy if exists "Dainty staff update instagram posts" on public.instagram_posts;
create policy "Dainty staff update instagram posts" on public.instagram_posts
  for update to authenticated using (public.is_dainty_admin()) with check (public.is_dainty_admin());
drop policy if exists "Dainty staff delete unpublished instagram posts" on public.instagram_posts;
create policy "Dainty staff delete unpublished instagram posts" on public.instagram_posts
  for delete to authenticated using (public.is_dainty_admin() and status in ('draft', 'failed'));

-- 3. Publishing lock: only one carousel per product can be "publishing" at a
--    time, so a double-click can never post twice.
create unique index if not exists instagram_posts_one_publishing_per_product
  on public.instagram_posts (product_id) where status = 'publishing';

select 'Instagram publishing tables ready' as result;
