-- =====================================================================
-- Dainty Import: My Account (phone + order number verification)
-- Run once in Supabase > SQL Editor > New query > Run, AFTER wishlist.sql.
-- Safe to run again.
--
-- What this does:
--   * Adds "location" and "phone verified" to the wishlist customer profile.
--   * Lets a customer prove a phone number is theirs by entering it together
--     with an order number placed with that phone (no SMS needed). Only then
--     can that device see every order placed with that phone.
--   * Stops the My Account search from returning orders for a phone number
--     alone (order-number search keeps working exactly as before).
--   It does NOT change, move or delete any order, status or product.
-- =====================================================================

alter table public.wishlist_customers add column if not exists location text;
alter table public.wishlist_customers add column if not exists phone_verified_at timestamptz;
create index if not exists wishlist_customers_verified_phone_idx
  on public.wishlist_customers (phone) where phone_verified_at is not null;

create table if not exists public.account_verify_attempts (
  id bigserial primary key,
  phone text not null,
  token_hash text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists account_verify_attempts_phone_idx on public.account_verify_attempts (phone, created_at);
create index if not exists account_verify_attempts_token_idx on public.account_verify_attempts (token_hash, created_at);
alter table public.account_verify_attempts enable row level security;
revoke all on public.account_verify_attempts from anon, authenticated;

create or replace function public.wl_mask_phone(p_phone text)
returns text language sql immutable
as $$
  select case when p_phone ~ '^234[0-9]{10}$'
    then '+234 ' || substr(p_phone, 4, 2) || '****' || right(p_phone, 4)
    else '••••' || right(coalesce(p_phone, ''), 4) end
$$;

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
    'phone_hint', '••••' || right(c.phone, 4),
    'phone_masked', public.wl_mask_phone(c.phone),
    'location', c.location,
    'email', c.email,
    'verified', c.phone_verified_at is not null,
    'items', coalesce((
      select json_agg(json_build_object('product_id', i.product_id, 'created_at', i.created_at) order by i.created_at desc)
      from public.wishlist_items i where i.customer_id = c.id
    ), '[]'::json)
  ) into v_out
  from public.wishlist_customers c where c.id = v_id;
  return v_out;
end; $$;

-- Prove a phone number with one of its order numbers, then link this device to that verified customer
create or replace function public.account_verify_order(p_token text, p_phone text, p_order_id text)
returns json language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_phone text := public.wl_normalize_phone(p_phone);
  v_hash text := public.wl_hash(p_token);
  v_order public.preorders%rowtype;
  v_target uuid;
  v_old uuid;
  v_old_verified boolean;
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
    -- Returned (not raised) so the failed try is still counted
    insert into public.account_verify_attempts (phone, token_hash, success) values (v_phone, v_hash, false);
    return json_build_object('error', 'no_match');
  end if;
  insert into public.account_verify_attempts (phone, token_hash, success) values (v_phone, v_hash, true);
  delete from public.account_verify_attempts where created_at < now() - interval '2 days';

  -- One verified identity per phone number
  select id into v_target from public.wishlist_customers
    where phone = v_phone and phone_verified_at is not null
    order by phone_verified_at limit 1;

  select d.customer_id, c.phone_verified_at is not null
    into v_old, v_old_verified
    from public.wishlist_devices d join public.wishlist_customers c on c.id = d.customer_id
    where d.token_hash = v_hash;

  if v_target is null then
    if v_old is not null and not v_old_verified then
      -- Upgrade this device's own (unverified) profile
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
      -- Bring along anything saved on this device before verifying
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

-- All orders for this device's verified phone number (empty if not verified)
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
  if v_phone is null then return; end if;
  return query
    select * from public.preorders p
    where right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(v_phone, 10)
    order by p.created_at desc
    limit 100;
end; $$;

-- Update name, location and email (phone can't be changed here)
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
    set full_name = v_name, location = v_loc, email = v_email, updated_at = now()
    where id = v_id;
  return public.wishlist_me(p_token);
end; $$;

-- A verified phone can't be changed by re-registering without verification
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
      set full_name = v_name, phone = v_phone, email = coalesce(v_email, email), updated_at = now()
      where id = v_id;
  end if;
  return json_build_object('name', v_name);
end; $$;

-- My Account search: order number only. A phone number alone no longer returns orders.
create or replace function public.find_preorders(p_query text)
returns setof public.preorders
language plpgsql stable security definer
set search_path = public
as $$
declare q text := trim(leading '#' from trim(coalesce(p_query, '')));
begin
  if q = '' then return; end if;
  return query select * from public.preorders p where upper(p.id) = upper(q) limit 1;
end; $$;

-- Staff view now also shows location and verification
create or replace function public.wishlist_admin_overview()
returns json language plpgsql stable security definer
set search_path = public, extensions
as $$
begin
  if not public.is_dainty_admin() then raise exception 'Not allowed'; end if;
  return coalesce((
    select json_agg(row_to_json(x) order by x.last_added desc nulls last)
    from (
      select c.id, c.full_name, c.phone, c.email, c.location, c.phone_verified_at is not null as verified, c.created_at,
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

revoke all on function public.account_verify_order(text, text, text) from public;
revoke all on function public.account_orders(text) from public;
revoke all on function public.account_update_profile(text, text, text, text) from public;
revoke all on function public.wishlist_register(text, text, text, text) from public;
grant execute on function public.account_verify_order(text, text, text) to anon, authenticated;
grant execute on function public.account_orders(text) to anon, authenticated;
grant execute on function public.account_update_profile(text, text, text, text) to anon, authenticated;
grant execute on function public.wishlist_register(text, text, text, text) to anon, authenticated;
grant execute on function public.wishlist_me(text) to anon, authenticated;
