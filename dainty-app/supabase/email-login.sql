-- =====================================================================
-- Dainty Import: email code / Google sign-in for My Account
-- Run once in Supabase > SQL Editor > New query > Run,
-- AFTER wishlist.sql and account.sql. Safe to run again.
--
-- What this does:
--   * Lets a customer sign in to My Account with a one-time code sent to
--     their email (Supabase Auth), on any device.
--   * The first time, a customer who has ordered before links their past
--     orders once with their phone number + one of their order numbers.
--     After that, their email sign-in brings back orders and wishlist.
--   * Once an account uses email sign-in, phone + order number can no
--     longer open it on another device; only the email code can.
--   * Orders placed while signed in are saved to the customer's account,
--     and orders placed on the same device in the 7 days before signing in
--     are added the first time they sign in. They come back on every device.
--   It does NOT change, move or delete any order, status, product or
--   payment, and it does not change how staff sign in.
-- =====================================================================

-- Email-only customers don't have to give a phone number
alter table public.wishlist_customers alter column phone drop not null;
alter table public.wishlist_customers add column if not exists auth_user_id uuid;
alter table public.wishlist_customers add column if not exists email_verified_at timestamptz;
create unique index if not exists wishlist_customers_auth_user_idx
  on public.wishlist_customers (auth_user_id) where auth_user_id is not null;

-- Orders saved to a customer's account (one account per order)
create table if not exists public.account_order_links (
  order_id text primary key,
  customer_id uuid not null references public.wishlist_customers(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists account_order_links_customer_idx on public.account_order_links (customer_id);
alter table public.account_order_links enable row level security;
revoke all on public.account_order_links from public, anon, authenticated;

-- The device's own profile + wishlist (null if this device isn't linked)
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
    'phone_hint', case when c.phone is null then null else '••••' || right(c.phone, 4) end,
    'phone_masked', case when c.phone is null then null else public.wl_mask_phone(c.phone) end,
    'location', c.location,
    'email', c.email,
    'verified', c.phone_verified_at is not null,
    'email_verified', c.auth_user_id is not null,
    'items', coalesce((
      select json_agg(json_build_object('product_id', i.product_id, 'created_at', i.created_at) order by i.created_at desc)
      from public.wishlist_items i where i.customer_id = c.id
    ), '[]'::json)
  ) into v_out
  from public.wishlist_customers c where c.id = v_id;
  return v_out;
end; $$;

-- Internal: fold one profile into another (wishlist items, devices, phone check)
create or replace function public.wl_merge_customer(p_from uuid, p_into uuid)
returns void language plpgsql security definer
set search_path = public, extensions
as $$
begin
  if p_from is null or p_into is null or p_from = p_into then return; end if;
  insert into public.wishlist_items (customer_id, product_id, created_at)
    select p_into, product_id, created_at from public.wishlist_items where customer_id = p_from
    on conflict do nothing;
  update public.wishlist_customers t set
      phone = case when t.phone_verified_at is null and f.phone_verified_at is not null then f.phone
                   else coalesce(t.phone, f.phone) end,
      phone_verified_at = coalesce(t.phone_verified_at, f.phone_verified_at),
      full_name = case when btrim(coalesce(t.full_name, '')) = '' then f.full_name else t.full_name end,
      location = coalesce(t.location, f.location),
      updated_at = now()
    from public.wishlist_customers f
    where t.id = p_into and f.id = p_from;
  update public.wishlist_devices set customer_id = p_into where customer_id = p_from;
  update public.account_order_links set customer_id = p_into where customer_id = p_from;
  delete from public.wishlist_customers where id = p_from;
end; $$;

-- Called right after the customer enters a correct email code.
-- Links this device to the customer's email account (creating it the first time).
create or replace function public.account_email_link(p_token text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_hash text;
  v_target uuid;
  v_target_phone text;
  v_target_pv boolean;
  v_old uuid;
  v_old_auth uuid;
  v_old_phone text;
  v_old_pv boolean;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then raise exception 'invalid_token'; end if;
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select lower(u.email) into v_email from auth.users u
    where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'email_not_confirmed'; end if;
  v_hash := public.wl_hash(p_token);

  select id, phone, phone_verified_at is not null into v_target, v_target_phone, v_target_pv
    from public.wishlist_customers where auth_user_id = v_uid;

  select d.customer_id, c.auth_user_id, c.phone, c.phone_verified_at is not null
    into v_old, v_old_auth, v_old_phone, v_old_pv
    from public.wishlist_devices d join public.wishlist_customers c on c.id = d.customer_id
    where d.token_hash = v_hash;

  if v_target is null then
    if v_old is not null and v_old_auth is null then
      -- First email sign-in on this device: this device's profile becomes the email account
      update public.wishlist_customers
        set auth_user_id = v_uid, email = v_email, email_verified_at = now(), updated_at = now()
        where id = v_old;
      v_target := v_old;
    else
      insert into public.wishlist_customers (full_name, phone, email, auth_user_id, email_verified_at)
        values ('', null, v_email, v_uid, now())
        returning id into v_target;
    end if;
  else
    update public.wishlist_customers
      set email = v_email, email_verified_at = coalesce(email_verified_at, now()), updated_at = now()
      where id = v_target;
    -- Bring along what this device saved before signing in (never another email account,
    -- and never a profile verified with a different phone number)
    if v_old is not null and v_old <> v_target and v_old_auth is null
       and not (v_old_pv and v_target_pv and v_old_phone is distinct from v_target_phone) then
      perform public.wl_merge_customer(v_old, v_target);
    end if;
  end if;

  insert into public.wishlist_devices (token_hash, customer_id) values (v_hash, v_target)
    on conflict (token_hash) do update set customer_id = excluded.customer_id, last_seen_at = now();

  return public.wishlist_me(p_token);
end; $$;

-- Prove a phone number with one of its order numbers.
-- Signed-in email accounts: adds the verified phone to the account (one time).
-- Devices without email sign-in: works as before, except accounts that use
-- email sign-in can't be opened this way.
create or replace function public.account_verify_order(p_token text, p_phone text, p_order_id text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_phone text := public.wl_normalize_phone(p_phone);
  v_hash text := public.wl_hash(p_token);
  v_order public.preorders%rowtype;
  v_target uuid;
  v_target_auth uuid;
  v_old uuid;
  v_old_verified boolean;
  v_old_auth uuid;
  v_old_phone text;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then raise exception 'invalid_token'; end if;
  if v_phone is null then raise exception 'invalid_phone'; end if;

  -- Slow down guessing: 5 failed tries per phone and 10 per device each hour
  if (select count(*) from public.account_verify_attempts
        where phone = v_phone and not success and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.account_verify_attempts
        where token_hash = v_hash and not success and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_attempts';
  end if;

  select * into v_order from public.preorders p
    where upper(p.id) = upper(trim(leading '#' from trim(coalesce(p_order_id, ''))))
      and right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(v_phone, 10)
    limit 1;

  if v_order.id is null then
    insert into public.account_verify_attempts (phone, token_hash, success) values (v_phone, v_hash, false);
    return json_build_object('error', 'no_match');
  end if;
  insert into public.account_verify_attempts (phone, token_hash, success) values (v_phone, v_hash, true);
  delete from public.account_verify_attempts where created_at < now() - interval '2 days';

  select id, auth_user_id into v_target, v_target_auth from public.wishlist_customers
    where phone = v_phone and phone_verified_at is not null
    order by phone_verified_at limit 1;

  select d.customer_id, c.phone_verified_at is not null, c.auth_user_id, c.phone
    into v_old, v_old_verified, v_old_auth, v_old_phone
    from public.wishlist_devices d join public.wishlist_customers c on c.id = d.customer_id
    where d.token_hash = v_hash;

  -- ---- This device is signed in with email ----
  if v_old_auth is not null then
    if v_old_verified and v_old_phone is distinct from v_phone then
      return json_build_object('error', 'other_phone');
    end if;
    if v_target is not null and v_target <> v_old then
      if v_target_auth is not null then
        return json_build_object('error', 'phone_in_use');
      end if;
      perform public.wl_merge_customer(v_target, v_old);
    end if;
    update public.wishlist_customers
      set phone = v_phone,
          phone_verified_at = coalesce(phone_verified_at, now()),
          full_name = case when btrim(coalesce(full_name, '')) = ''
                           then coalesce(nullif(btrim(coalesce(v_order.customer_name, '')), ''), full_name) else full_name end,
          location = coalesce(location, nullif(btrim(coalesce(v_order.customer_address, '')), '')),
          updated_at = now()
      where id = v_old;
    return public.wishlist_me(p_token);
  end if;

  -- ---- No email sign-in on this device ----
  if v_target_auth is not null then
    return json_build_object('error', 'use_email');
  end if;

  if v_target is null then
    if v_old is not null and not v_old_verified then
      update public.wishlist_customers
        set phone = v_phone, phone_verified_at = now(), updated_at = now(),
            location = coalesce(location, nullif(btrim(coalesce(v_order.customer_address, '')), ''))
        where id = v_old;
      v_target := v_old;
    else
      insert into public.wishlist_customers (full_name, phone, location, phone_verified_at)
        values (coalesce(nullif(btrim(coalesce(v_order.customer_name, '')), ''), 'Customer'),
                v_phone, nullif(btrim(coalesce(v_order.customer_address, '')), ''), now())
        returning id into v_target;
    end if;
  end if;

  if v_old is null then
    insert into public.wishlist_devices (token_hash, customer_id) values (v_hash, v_target);
  elsif v_old <> v_target then
    if not v_old_verified then
      insert into public.wishlist_items (customer_id, product_id, created_at)
        select v_target, product_id, created_at from public.wishlist_items where customer_id = v_old
        on conflict do nothing;
    end if;
    update public.wishlist_devices set customer_id = v_target, last_seen_at = now() where token_hash = v_hash;
    if not v_old_verified and not exists (select 1 from public.wishlist_devices where customer_id = v_old) then
      delete from public.wishlist_items where customer_id = v_old;
      delete from public.wishlist_customers where id = v_old;
    end if;
  end if;

  return public.wishlist_me(p_token);
end; $$;

-- Update name, location and email (a sign-in email can't be changed here)
create or replace function public.account_update_profile(p_token text, p_name text, p_location text, p_email text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_loc text := nullif(btrim(coalesce(p_location, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then raise exception 'not_linked'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'invalid_name'; end if;
  if v_loc is not null and length(v_loc) > 120 then raise exception 'invalid_location'; end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid_email';
  end if;
  update public.wishlist_customers
    set full_name = v_name, location = v_loc,
        email = case when auth_user_id is not null then email else v_email end,
        updated_at = now()
    where id = v_id;
  return public.wishlist_me(p_token);
end; $$;

-- Wishlist sign-up from the heart button: a verified phone or sign-in email can't be changed this way
create or replace function public.wishlist_register(p_token text, p_name text, p_phone text, p_email text default null)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_verified boolean;
  v_cur_phone text;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := public.wl_normalize_phone(p_phone);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then raise exception 'invalid_token'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'invalid_name'; end if;
  if v_phone is null then raise exception 'invalid_phone'; end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid_email';
  end if;

  v_id := public.wl_customer_for(p_token);
  if v_id is null then
    insert into public.wishlist_customers (full_name, phone, email)
      values (v_name, v_phone, v_email) returning id into v_id;
    insert into public.wishlist_devices (token_hash, customer_id) values (public.wl_hash(p_token), v_id);
  else
    select phone_verified_at is not null, phone into v_verified, v_cur_phone
      from public.wishlist_customers where id = v_id;
    if v_verified and v_cur_phone <> v_phone then raise exception 'phone_locked'; end if;
    update public.wishlist_customers
      set full_name = v_name, phone = v_phone,
          email = case when auth_user_id is not null then email else coalesce(v_email, email) end,
          updated_at = now()
      where id = v_id;
  end if;
  return json_build_object('name', v_name);
end; $$;

-- Staff wishlist view also shows whether the customer signs in with email
create or replace function public.wishlist_admin_overview()
returns json language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_dainty_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select json_agg(row_to_json(x) order by x.last_added desc nulls last)
    from (
      select c.id, c.full_name, c.phone, c.email, c.location,
        c.phone_verified_at is not null as verified,
        c.auth_user_id is not null as email_verified,
        c.created_at,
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

-- Save orders placed on this device to the customer's account.
-- Each order must match the phone number used for it, be at most 7 days old
-- and not already belong to another account.
create or replace function public.account_claim_orders(p_token text, p_orders jsonb)
returns integer language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_hash text;
  v_entry jsonb;
  v_oid text;
  v_phone text;
  v_owner uuid;
  v_found text;
  v_count integer := 0;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 128 then raise exception 'invalid_token'; end if;
  if p_orders is null or jsonb_typeof(p_orders) <> 'array' or jsonb_array_length(p_orders) > 50 then
    raise exception 'invalid_orders';
  end if;
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return 0; end if;
  v_hash := public.wl_hash(p_token);

  for v_entry in select value from jsonb_array_elements(p_orders) loop
    if (select count(*) from public.account_verify_attempts
          where token_hash = v_hash and not success and created_at > now() - interval '1 hour') >= 10 then
      exit;
    end if;
    v_oid := upper(trim(leading '#' from btrim(coalesce(v_entry ->> 'id', ''))));
    v_phone := public.wl_normalize_phone(v_entry ->> 'phone');
    if v_oid = '' or length(v_oid) > 40 or v_phone is null then continue; end if;

    v_owner := null;
    select customer_id into v_owner from public.account_order_links where order_id = v_oid;
    if v_owner = v_id then v_count := v_count + 1; continue; end if;
    if v_owner is not null then continue; end if;

    v_found := null;
    select p.id into v_found from public.preorders p
      where upper(p.id) = v_oid
        and right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(v_phone, 10)
        and p.created_at > now() - interval '7 days'
      limit 1;
    if v_found is null then
      insert into public.account_verify_attempts (phone, token_hash, success) values (v_phone, v_hash, false);
      continue;
    end if;
    insert into public.account_order_links (order_id, customer_id) values (upper(v_found), v_id)
      on conflict (order_id) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;

-- Orders on the customer's account, plus orders for their confirmed phone number
create or replace function public.account_orders(p_token text)
returns setof public.preorders
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid; v_phone text;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return; end if;
  select phone into v_phone from public.wishlist_customers where id = v_id and phone_verified_at is not null;
  return query
    select * from public.preorders p
    where upper(p.id) in (select l.order_id from public.account_order_links l where l.customer_id = v_id)
       or (v_phone is not null
           and right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(v_phone, 10))
    order by p.created_at desc
    limit 100;
end; $$;

revoke all on function public.account_claim_orders(text, jsonb) from public;
revoke all on function public.account_orders(text) from public;
grant execute on function public.account_claim_orders(text, jsonb) to anon, authenticated;
grant execute on function public.account_orders(text) to anon, authenticated;

revoke all on function public.wl_merge_customer(uuid, uuid) from public, anon, authenticated;
revoke all on function public.account_email_link(text) from public, anon;
revoke all on function public.account_verify_order(text, text, text) from public;
revoke all on function public.account_update_profile(text, text, text, text) from public;
revoke all on function public.wishlist_register(text, text, text, text) from public;
grant execute on function public.account_email_link(text) to authenticated;
grant execute on function public.account_verify_order(text, text, text) to anon, authenticated;
grant execute on function public.account_update_profile(text, text, text, text) to anon, authenticated;
grant execute on function public.wishlist_register(text, text, text, text) to anon, authenticated;
grant execute on function public.wishlist_me(text) to anon, authenticated;
grant execute on function public.wishlist_admin_overview() to authenticated;

notify pgrst, 'reload schema';
