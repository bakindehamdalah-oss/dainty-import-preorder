-- =====================================================================
-- Dainty Import: whole-category MOQ for phone cases
-- Run once in Supabase → SQL Editor. Safe to run again.
-- 1. Adds the "whole category" setting to categories (if missing),
--    so category MOQs are saved and no longer fall back to 10.
-- 2. Sets iPhone Cases to 50 pcs, mixed across the whole category.
-- =====================================================================

alter table public.categories
  add column if not exists moq_scope text;

update public.categories
set wholesale_moq = 50,
    moq_scope = 'category'
where id = 'b068daea-3470-49a9-8e2b-28f03af6a84c';

-- Check: should show 50 and category
select name, wholesale_moq, moq_scope
from public.categories
where id = 'b068daea-3470-49a9-8e2b-28f03af6a84c';
