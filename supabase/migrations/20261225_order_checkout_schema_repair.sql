-- NOVATRIX DIGITAL: repair columns required by secure order creation.
-- Run this migration in the production Supabase SQL Editor.
begin;

alter table public.orders
  add column if not exists hosting_free_months integer not null default 0,
  add column if not exists hosting_renewal_period text not null default 'monthly',
  add column if not exists requires_manual_quote boolean not null default false,
  add column if not exists refund_policy_accepted boolean not null default false,
  add column if not exists refund_policy_accepted_at timestamptz;

alter table public.orders
  drop constraint if exists orders_hosting_free_months_check;
alter table public.orders
  add constraint orders_hosting_free_months_check
  check (hosting_free_months >= 0);

alter table public.orders
  drop constraint if exists orders_hosting_renewal_period_check;
alter table public.orders
  add constraint orders_hosting_renewal_period_check
  check (hosting_renewal_period in ('monthly', 'yearly'));

notify pgrst, 'reload schema';

commit;
