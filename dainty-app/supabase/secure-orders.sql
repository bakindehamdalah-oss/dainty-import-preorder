-- =====================================================================
-- Dainty Import: lock down customer orders
-- Run once in Supabase > SQL Editor > New query > Run.
-- Safe to run again. Does not delete any orders or products.
-- =====================================================================

-- 1. Who counts as Dainty staff (anyone who can sign in to the dashboard today)
create table if not exists public.dainty_admins (
  email text primary key
);
alter table public.dainty_admins enable row level security;
revoke all on public.dainty_admins from anon, authenticated;

insert into public.dainty_admins (email) values
  ('daintyimport@gmail.com'),
  ('bakindehamdalah@gmail.com')
on conflict (email) do nothing;
delete from public.dainty_admins where email in ('daintimport@gmail.com', 'dantyimport@gmail.com');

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

-- 2. Only signed-in Dainty staff can read or change the orders table directly
alter table public.preorders enable row level security;

do $$
declare r record;
begin
  for r in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'preorders'
  loop
    execute format('drop policy %I on public.preorders', r.policyname);
  end loop;
end $$;

create policy "Dainty staff manage orders"
  on public.preorders for all to authenticated
  using (public.is_dainty_admin())
  with check (public.is_dainty_admin());

revoke all on public.preorders from anon;
grant select, insert, update, delete on public.preorders to authenticated;

-- 2b. Saved customers list: Dainty staff only
do $$
declare r record;
begin
  if to_regclass('public.customers') is not null then
    execute 'alter table public.customers enable row level security';
    for r in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'customers'
    loop
      execute format('drop policy %I on public.customers', r.policyname);
    end loop;
    execute 'create policy "Dainty staff manage customers" on public.customers for all to authenticated using (public.is_dainty_admin()) with check (public.is_dainty_admin())';
    execute 'revoke all on public.customers from anon';
    execute 'grant select, insert, update, delete on public.customers to authenticated';
  end if;
end $$;

-- 3. Customer functions: each one only touches the order it is asked about

-- View one order by its order number (tracking + order page)
create or replace function public.get_preorder(p_id text)
returns setof public.preorders
language sql stable security definer
set search_path = public
as $$
  select * from public.preorders
  where upper(id) = upper(trim(leading '#' from trim(p_id)))
  limit 1;
$$;

-- View several orders saved on the customer's phone (My Account)
create or replace function public.get_preorders(p_ids text[])
returns setof public.preorders
language sql stable security definer
set search_path = public
as $$
  select * from public.preorders
  where upper(id) = any (select upper(x) from unnest(p_ids[1:100]) as x)
  order by created_at desc;
$$;

-- Find orders by exact order number or full WhatsApp number (My Account lookup)
create or replace function public.find_preorders(p_query text)
returns setof public.preorders
language plpgsql stable security definer
set search_path = public
as $$
declare
  q text := trim(leading '#' from trim(coalesce(p_query, '')));
  digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
begin
  if q = '' then return; end if;
  return query
    select * from public.preorders p
    where upper(p.id) = upper(q)
       or (length(digits) >= 10
           and right(regexp_replace(coalesce(p.customer_phone, ''), '[^0-9]', '', 'g'), 10) = right(digits, 10))
    order by p.created_at desc
    limit 50;
end;
$$;

-- Create or update an unpaid order at checkout
create or replace function public.save_preorder(p_order jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  r public.preorders;
  existing public.preorders;
  new_status text;
  notes text;
  receipt text;
  batch text;
begin
  r := jsonb_populate_record(null::public.preorders, p_order);

  if r.id is null or r.id !~ '^ORD-[A-Za-z0-9]{3,16}$' then
    raise exception 'Invalid order number';
  end if;
  if jsonb_typeof(p_order -> 'items') <> 'array' or jsonb_array_length(p_order -> 'items') > 300 then
    raise exception 'Invalid order items';
  end if;
  if length(coalesce(r.customer_name, '')) > 150
     or length(coalesce(r.customer_phone, '')) > 40
     or length(coalesce(r.customer_address, '')) > 400
     or length(coalesce(r.admin_notes, '')) > 4000 then
    raise exception 'Order details are too long';
  end if;

  -- Customers can only set these statuses
  new_status := coalesce(nullif(r.status, ''), 'unpaid');
  if new_status not in ('unpaid', 'pending', 'awaiting_confirmation') then
    new_status := 'unpaid';
  end if;

  receipt := substring(coalesce(r.admin_notes, '') from '<!--dainty_receipt:.*?-->');
  batch := substring(coalesce(r.admin_notes, '') from '<!--dainty_batch:.*?-->');

  select * into existing from public.preorders where id = r.id;

  if existing.id is null then
    insert into public.preorders (
      id, items, total_pieces, total_amount, mode, shipping_method,
      est_shipping_fee, shipping_timeline, status, admin_notes,
      customer_name, customer_phone, customer_address, created_at
    ) values (
      r.id, r.items, r.total_pieces, r.total_amount, r.mode, r.shipping_method,
      r.est_shipping_fee, r.shipping_timeline, new_status,
      nullif(concat_ws(E'\n', batch, receipt), ''),
      r.customer_name, r.customer_phone, r.customer_address, now()
    );
    return;
  end if;

  if coalesce(existing.status, 'unpaid') not in ('unpaid', 'pending', 'awaiting_confirmation') then
    raise exception 'This order has been confirmed and can only be changed by Dainty';
  end if;

  if existing.status = 'awaiting_confirmation' then
    new_status := 'awaiting_confirmation';
  end if;

  notes := coalesce(existing.admin_notes, '');
  if receipt is not null then
    notes := trim(regexp_replace(notes, '<!--dainty_receipt:.*?-->', '', 'g')) || E'\n' || receipt;
  end if;
  if batch is not null and position('<!--dainty_batch:' in notes) = 0 then
    notes := notes || E'\n' || batch;
  end if;

  update public.preorders set
    items = r.items,
    total_pieces = r.total_pieces,
    total_amount = r.total_amount,
    mode = r.mode,
    shipping_method = r.shipping_method,
    est_shipping_fee = r.est_shipping_fee,
    shipping_timeline = r.shipping_timeline,
    status = new_status,
    admin_notes = nullif(trim(notes), ''),
    customer_name = coalesce(r.customer_name, existing.customer_name),
    customer_phone = coalesce(r.customer_phone, existing.customer_phone),
    customer_address = coalesce(r.customer_address, existing.customer_address)
  where id = r.id;
end;
$$;

-- Customer taps "I've made payment" (optionally with a receipt)
create or replace function public.submit_preorder_payment(
  p_id text, p_name text default null, p_phone text default null,
  p_address text default null, p_receipt_url text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  existing public.preorders;
  notes text;
begin
  select * into existing from public.preorders where upper(id) = upper(trim(p_id));
  if existing.id is null then raise exception 'Order not found'; end if;
  if coalesce(existing.status, 'unpaid') not in ('unpaid', 'pending', 'awaiting_confirmation') then
    return; -- already confirmed by Dainty, nothing to change
  end if;
  if length(coalesce(p_name, '')) > 150 or length(coalesce(p_phone, '')) > 40
     or length(coalesce(p_address, '')) > 400 or length(coalesce(p_receipt_url, '')) > 3000000 then
    raise exception 'Details are too long';
  end if;

  notes := coalesce(existing.admin_notes, '');
  if p_receipt_url is not null and p_receipt_url <> '' then
    notes := trim(regexp_replace(notes, '<!--dainty_receipt:.*?-->', '', 'g'))
             || E'\n<!--dainty_receipt:' || p_receipt_url || '-->';
  end if;

  update public.preorders set
    status = 'awaiting_confirmation',
    customer_name = coalesce(nullif(p_name, ''), customer_name),
    customer_phone = coalesce(nullif(p_phone, ''), customer_phone),
    customer_address = coalesce(nullif(p_address, ''), customer_address),
    admin_notes = nullif(trim(notes), '')
  where id = existing.id;
end;
$$;

-- Customer updates their name / phone / location before payment
create or replace function public.update_preorder_customer(
  p_id text, p_name text default null, p_phone text default null, p_address text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if length(coalesce(p_name, '')) > 150 or length(coalesce(p_phone, '')) > 40
     or length(coalesce(p_address, '')) > 400 then
    raise exception 'Details are too long';
  end if;
  update public.preorders set
    customer_name = coalesce(nullif(p_name, ''), customer_name),
    customer_phone = coalesce(nullif(p_phone, ''), customer_phone),
    customer_address = coalesce(nullif(p_address, ''), customer_address)
  where upper(id) = upper(trim(p_id))
    and coalesce(status, 'unpaid') in ('unpaid', 'pending', 'awaiting_confirmation');
end;
$$;

-- 4. Let the website call these functions (and nothing else on orders)
revoke all on function public.get_preorder(text) from public;
revoke all on function public.get_preorders(text[]) from public;
revoke all on function public.find_preorders(text) from public;
revoke all on function public.save_preorder(jsonb) from public;
revoke all on function public.submit_preorder_payment(text, text, text, text, text) from public;
revoke all on function public.update_preorder_customer(text, text, text, text) from public;
revoke all on function public.is_dainty_admin() from public;

grant execute on function public.get_preorder(text) to anon, authenticated;
grant execute on function public.get_preorders(text[]) to anon, authenticated;
grant execute on function public.find_preorders(text) to anon, authenticated;
grant execute on function public.save_preorder(jsonb) to anon, authenticated;
grant execute on function public.submit_preorder_payment(text, text, text, text, text) to anon, authenticated;
grant execute on function public.update_preorder_customer(text, text, text, text) to anon, authenticated;
grant execute on function public.is_dainty_admin() to authenticated;

notify pgrst, 'reload schema';

-- Check: this should list your dashboard email
select email as dainty_staff from public.dainty_admins;
