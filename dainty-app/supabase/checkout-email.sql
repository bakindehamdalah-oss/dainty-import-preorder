-- =====================================================================
-- Dainty Import: save the customer's email with every order
-- Run once in Supabase > SQL Editor > New query > Run.
-- Safe to run again. Does not delete or change any existing orders,
-- products, prices or customers.
--
-- What it does
--   1. Keeps the email entered at checkout with each order, in its own
--      staff-only table (order tracking pages never show it).
--   2. My Account: a customer signed in with that email sees every order
--      placed with it, on any device.
--   3. Remembers the checkout name, phone and location on the customer's
--      email account, so checkout fills them in on any device.
-- =====================================================================

-- 1. Email for each order (staff can read it; customers can't list it)
create table if not exists public.preorder_emails (
  order_id   text primary key,
  email      text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists preorder_emails_email_idx on public.preorder_emails (email);
alter table public.preorder_emails enable row level security;
revoke all on public.preorder_emails from public, anon, authenticated;
drop policy if exists "Dainty staff read order emails" on public.preorder_emails;
create policy "Dainty staff read order emails"
  on public.preorder_emails for select to authenticated
  using (public.is_dainty_admin());
grant select on public.preorder_emails to authenticated;

-- Phone typed at checkout, kept on the email account (separate from the
-- verified phone, so phone verification works exactly as before)
alter table public.wishlist_customers add column if not exists checkout_phone text;

-- 2. Checkout saves the email for its order
create or replace function public.set_preorder_email(p_id text, p_email text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_oid text := upper(trim(leading '#' from btrim(coalesce(p_id, ''))));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_order public.preorders;
begin
  if v_oid = '' or length(v_oid) > 40 then raise exception 'invalid_order'; end if;
  if length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email';
  end if;
  select * into v_order from public.preorders where upper(id) = v_oid limit 1;
  if v_order.id is null then raise exception 'order_not_found'; end if;
  -- Only while the customer is still checking out / paying
  if coalesce(v_order.status, 'unpaid') not in ('unpaid', 'pending', 'awaiting_confirmation') then return; end if;
  -- An order's email can't be changed later on
  if v_order.created_at < now() - interval '2 days'
     and exists (select 1 from public.preorder_emails where order_id = v_oid) then
    return;
  end if;
  insert into public.preorder_emails (order_id, email) values (v_oid, v_email)
    on conflict (order_id) do update set email = excluded.email, updated_at = now();
end; $$;

-- 3. My Account orders: account orders, confirmed-phone orders (as before),
--    plus every order placed with the email the customer signed in with
create or replace function public.account_orders(p_token text)
returns setof public.preorders
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid; v_phone text; v_email text;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return; end if;
  select phone into v_phone from public.wishlist_customers where id = v_id and phone_verified_at is not null;
  -- The email proven at sign-in (not the editable profile email)
  select lower(u.email) into v_email
    from public.wishlist_customers c join auth.users u on u.id = c.auth_user_id
    where c.id = v_id and u.email_confirmed_at is not null;
  return query
    select * from public.preorders p
    where upper(p.id) in (select l.order_id from public.account_order_links l where l.customer_id = v_id)
       or (v_phone is not null
           and right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(v_phone, 10))
       or (v_email is not null
           and upper(p.id) in (select e.order_id from public.preorder_emails e where e.email = v_email))
    order by p.created_at desc
    limit 100;
end; $$;

-- 4. Checkout details stored on the signed-in email account
create or replace function public.account_checkout_details(p_token text)
returns json
language plpgsql security definer
set search_path = public, extensions
as $$
declare v_id uuid; v_out json;
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return null; end if;
  select json_build_object(
    'name', c.full_name,
    'phone', coalesce(nullif(c.checkout_phone, ''), c.phone),
    'location', c.location,
    'email', lower(u.email)
  ) into v_out
  from public.wishlist_customers c join auth.users u on u.id = c.auth_user_id
  where c.id = v_id and u.email_confirmed_at is not null;
  return v_out;
end; $$;

create or replace function public.account_save_checkout_details(p_token text, p_name text, p_phone text, p_location text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_loc text := btrim(coalesce(p_location, ''));
begin
  v_id := public.wl_customer_for(p_token);
  if v_id is null then return; end if;
  if length(v_name) > 80 or length(v_phone) > 40 or length(v_loc) > 120 then raise exception 'too_long'; end if;
  update public.wishlist_customers set
    full_name = case when length(v_name) >= 2 then v_name else full_name end,
    checkout_phone = coalesce(nullif(v_phone, ''), checkout_phone),
    location = coalesce(nullif(v_loc, ''), location),
    updated_at = now()
  where id = v_id and auth_user_id is not null;
end; $$;

revoke all on function public.set_preorder_email(text, text) from public;
revoke all on function public.account_orders(text) from public;
revoke all on function public.account_checkout_details(text) from public;
revoke all on function public.account_save_checkout_details(text, text, text, text) from public;
grant execute on function public.set_preorder_email(text, text) to anon, authenticated;
grant execute on function public.account_orders(text) to anon, authenticated;
grant execute on function public.account_checkout_details(text) to anon, authenticated;
grant execute on function public.account_save_checkout_details(text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
