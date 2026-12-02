-- =====================================================================
-- Dainty Import: customer wishlist
-- Run once in Supabase > SQL Editor > New query > Run. Safe to run again.
-- Adds 4 new tables + functions. Does NOT touch products, orders or customers.
--
-- How access works:
--   Each phone/browser gets a long random secret that never leaves it.
--   Only a hash of that secret is stored here. Every wishlist action must
--   present the secret, so nobody can open a wishlist by knowing a phone
--   number. Moving a wishlist to another device uses a one-time link that
--   expires after 30 minutes and only the customer's own device can create.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.wishlist_customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wishlist_customers_phone_idx on public.wishlist_customers (phone);

create table if not exists public.wishlist_devices (
  token_hash text primary key,
  customer_id uuid not null references public.wishlist_customers(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists wishlist_devices_customer_idx on public.wishlist_devices (customer_id);

create table if not exists public.wishlist_items (
  customer_id uuid not null references public.wishlist_customers(id) on delete cascade,
  product_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (customer_id, product_id)
);

create table if not exists public.wishlist_link_codes (
  code_hash text primary key,
  customer_id uuid not null references public.wishlist_customers(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Lock the tables: no direct access from the website at all, only through the functions below
alter table public.wishlist_customers enable row level security;
alter table public.wishlist_devices enable row level security;
alter table public.wishlist_items enable row level security;
alter table public.wishlist_link_codes enable row level security;
revoke all on public.wishlist_customers, public.wishlist_devices, public.wishlist_items, public.wishlist_link_codes from anon, authenticated;

-- ---------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------
create or replace function public.wl_hash(p_secret text)
returns text language sql immutable
set search_path = public, extensions
as $$ select encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') $$;

create or replace function public.wl_customer_for(p_token text)
returns uuid language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then
    return null;
  end if;
  update public.wishlist_devices set last_seen_at = now()
    where token_hash = public.wl_hash(p_token)
    returning customer_id into v_id;
  return v_id;
end; $$;

create or replace function public.wl_normalize_phone(p_phone text)
returns text language plpgsql immutable
as $$
declare d text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if d like '2340%' then d := '234' || substr(d, 5); end if;
  if length(d) = 11 and left(d, 1) = '0' then d := '234' || substr(d, 2); end if;
  if length(d) = 10 and left(d, 1) in ('7','8','9') then d := '234' || d; end if;
  if d ~ '^234[789][01][0-9]{8}$' then return d; end if;
  return null;
end; $$;

-- ---------------------------------------------------------------------
-- Customer functions (called from the website)
-- ---------------------------------------------------------------------

-- Save name/phone/email and link this device. Updates details if the device is already linked.
create or replace function public.wishlist_register(p_token text, p_name text, p_phone text, p_email text default null)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := public.wl_normalize_phone(p_phone);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then
    raise exception 'invalid_token';
  end if;
  if length(v_name) < 2 or length(v_name) > 80 then
    raise exception 'invalid_name';
  end if;
  if v_phone is null then
    raise exception 'invalid_phone';
  end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid_email';
  end if;

  v_id := public.wl_customer_for(p_token);
  if v_id is null then
    insert into public.wishlist_customers (full_name, phone, email)
      values (v_name, v_phone, v_email) returning id into v_id;
    insert into public.wishlist_devices (token_hash, customer_id)
      values (public.wl_hash(p_token), v_id);
  else
    update public.wishlist_customers
      set full_name = v_name, phone = v_phone, email = v_email, updated_at = now()
      where id = v_id;
  end if;

  return json_build_object('name', v_name);
end; $$;

-- The device's own wishlist (null if this device isn't linked)
create or replace function public.wishlist_me(p_token text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid; v_out json;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return null; end if;
  select json_build_object(
    'name', c.full_name,
    'phone_hint', '••••' || right(c.phone, 4),
    'items', coalesce((
      select json_agg(json_build_object('product_id', i.product_id, 'created_at', i.created_at) order by i.created_at desc)
      from public.wishlist_items i where i.customer_id = c.id
    ), '[]'::json)
  ) into v_out
  from public.wishlist_customers c where c.id = v_id;
  return v_out;
end; $$;

-- Add (p_saved = true) or remove (false) a product. Duplicates are impossible.
create or replace function public.wishlist_set(p_token text, p_product_id uuid, p_saved boolean)
returns boolean language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then raise exception 'not_linked'; end if;
  if p_saved then
    if not exists (select 1 from public.products where id = p_product_id) then
      raise exception 'unknown_product';
    end if;
    if (select count(*) from public.wishlist_items where customer_id = v_id) >= 500 then
      raise exception 'wishlist_full';
    end if;
    insert into public.wishlist_items (customer_id, product_id)
      values (v_id, p_product_id) on conflict do nothing;
  else
    delete from public.wishlist_items where customer_id = v_id and product_id = p_product_id;
  end if;
  return p_saved;
end; $$;

-- One-time link (30 minutes) to open this wishlist on another device
create or replace function public.wishlist_create_link(p_token text)
returns text language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid; v_code text;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then raise exception 'not_linked'; end if;
  delete from public.wishlist_link_codes where expires_at < now() - interval '1 day';
  v_code := encode(extensions.gen_random_bytes(18), 'hex');
  insert into public.wishlist_link_codes (code_hash, customer_id, expires_at)
    values (public.wl_hash(v_code), v_id, now() + interval '30 minutes');
  return v_code;
end; $$;

-- Use a link on a new device. Anything already saved on the new device is merged in, never lost.
create or replace function public.wishlist_redeem_link(p_token text, p_code text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare v_target uuid; v_old uuid; v_hash text := public.wl_hash(p_token);
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then
    raise exception 'invalid_token';
  end if;
  update public.wishlist_link_codes set used_at = now()
    where code_hash = public.wl_hash(p_code) and used_at is null and expires_at > now()
    returning customer_id into v_target;
  if v_target is null then raise exception 'link_expired'; end if;

  select customer_id into v_old from public.wishlist_devices where token_hash = v_hash;
  if v_old is not null and v_old <> v_target then
    insert into public.wishlist_items (customer_id, product_id, created_at)
      select v_target, product_id, created_at from public.wishlist_items where customer_id = v_old
      on conflict do nothing;
    update public.wishlist_devices set customer_id = v_target, last_seen_at = now() where token_hash = v_hash;
    -- If no other device still uses the old wishlist, its items now live in the merged one
    if not exists (select 1 from public.wishlist_devices where customer_id = v_old) then
      delete from public.wishlist_items where customer_id = v_old;
      delete from public.wishlist_customers where id = v_old;
    end if;
  elsif v_old is null then
    insert into public.wishlist_devices (token_hash, customer_id) values (v_hash, v_target);
  end if;

  return public.wishlist_me(p_token);
end; $$;

-- Unlink this device (sign out). The wishlist itself stays saved.
create or replace function public.wishlist_forget_device(p_token text)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
begin
  delete from public.wishlist_devices where token_hash = public.wl_hash(p_token);
end; $$;

-- ---------------------------------------------------------------------
-- Dainty staff only
-- ---------------------------------------------------------------------
create or replace function public.wishlist_admin_overview()
returns json language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_dainty_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select json_agg(row_to_json(x) order by x.last_added desc nulls last)
    from (
      select c.id, c.full_name, c.phone, c.email, c.created_at,
        count(i.product_id) as item_count,
        max(i.created_at) as last_added,
        coalesce(json_agg(json_build_object(
          'product_id', i.product_id,
          'title', coalesce(p.name, p.title, 'Product no longer available'),
          'created_at', i.created_at
        ) order by i.created_at desc) filter (where i.product_id is not null), '[]'::json) as items
      from public.wishlist_customers c
      left join public.wishlist_items i on i.customer_id = c.id
      left join public.products p on p.id = i.product_id
      group by c.id
    ) x
  ), '[]'::json);
end; $$;

-- Permissions
revoke all on function public.wl_customer_for(text) from public, anon, authenticated;
revoke all on function public.wishlist_register(text, text, text, text) from public;
revoke all on function public.wishlist_me(text) from public;
revoke all on function public.wishlist_set(text, uuid, boolean) from public;
revoke all on function public.wishlist_create_link(text) from public;
revoke all on function public.wishlist_redeem_link(text, text) from public;
revoke all on function public.wishlist_forget_device(text) from public;
revoke all on function public.wishlist_admin_overview() from public;
grant execute on function public.wishlist_register(text, text, text, text) to anon, authenticated;
grant execute on function public.wishlist_me(text) to anon, authenticated;
grant execute on function public.wishlist_set(text, uuid, boolean) to anon, authenticated;
grant execute on function public.wishlist_create_link(text) to anon, authenticated;
grant execute on function public.wishlist_redeem_link(text, text) to anon, authenticated;
grant execute on function public.wishlist_forget_device(text) to anon, authenticated;
grant execute on function public.wishlist_admin_overview() to authenticated;
