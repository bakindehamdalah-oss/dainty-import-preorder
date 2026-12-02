-- =====================================================================
-- Dainty Import: visitor counter for the dashboard
-- Run once in Supabase > SQL Editor > New query > Run.
-- Safe to run again. Adds one small table; touches nothing else.
-- Each visitor is counted once per day (Lagos time).
-- =====================================================================

create table if not exists public.site_visits (
  visitor_id text not null,
  visit_date date not null default ((now() at time zone 'Africa/Lagos')::date),
  first_path text,
  created_at timestamptz not null default now(),
  primary key (visitor_id, visit_date)
);

alter table public.site_visits enable row level security;
revoke all on public.site_visits from anon, authenticated;

-- Website calls this once per visitor per day
create or replace function public.record_visit(p_visitor text, p_path text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if p_visitor is null or length(p_visitor) < 8 or length(p_visitor) > 64 then
    return;
  end if;
  insert into public.site_visits (visitor_id, first_path)
  values (p_visitor, left(coalesce(p_path, '/'), 200))
  on conflict (visitor_id, visit_date) do nothing;
end;
$$;

-- Dashboard reads daily visitor counts (Dainty staff only)
create or replace function public.get_visitor_stats(p_from date, p_to date)
returns table (day date, visitors bigint)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_dainty_admin() then
    raise exception 'Not allowed';
  end if;
  return query
    select v.visit_date, count(*)::bigint
    from public.site_visits v
    where v.visit_date between p_from and p_to
    group by v.visit_date
    order by v.visit_date;
end;
$$;

revoke all on function public.record_visit(text, text) from public;
revoke all on function public.get_visitor_stats(date, date) from public;
grant execute on function public.record_visit(text, text) to anon, authenticated;
grant execute on function public.get_visitor_stats(date, date) to authenticated;
