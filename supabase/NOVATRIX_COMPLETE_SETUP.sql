-- NOVATRIX DIGITAL — ONE-TIME COMPLETE SUPABASE SETUP
-- Paste this entire file into Supabase SQL Editor and run once.
-- Includes orders, secure customer/admin access, status tracking, notifications,
-- refund-policy acceptance and 3-month free-hosting renewal calculations.

-- ===== BEGIN supabase/migrations/20261225_order_tracking.sql =====
-- NOVATRIX DIGITAL customer order tracking. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;
create table if not exists public.orders (
 id uuid primary key default gen_random_uuid(),
 order_number text not null unique default ('NOVA-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
 user_id uuid not null references auth.users(id) on delete cascade,
 customer_name text not null, customer_email text not null, phone text not null,
 items text not null, project_notes text default '',
 total_kes numeric(12,2) not null check(total_kes>=0),
 currency text not null default 'KES', hosting_plan text default '',
 status text not null default 'payment_pending' check(status in ('payment_pending','paid','in_progress','waiting_for_customer','completed','cancelled')),
 payment_reference text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.orders enable row level security;
drop policy if exists "Customers create own orders" on public.orders;
create policy "Customers create own orders" on public.orders for insert to authenticated with check(auth.uid()=user_id);
drop policy if exists "Customers read own orders" on public.orders;
create policy "Customers read own orders" on public.orders for select to authenticated using(auth.uid()=user_id);
create index if not exists orders_user_created_idx on public.orders(user_id,created_at desc);

-- Admin access is granted only by setting app_metadata.role = 'admin'
-- through a trusted server/admin process, never from the browser.
drop policy if exists "Admins can view all orders" on public.orders;
create policy "Admins can view all orders" on public.orders
for select to authenticated
using ((auth.jwt()->'app_metadata'->>'role') = 'admin');
drop policy if exists "Admins can update order status" on public.orders;
create policy "Admins can update order status" on public.orders
for update to authenticated
using ((auth.jwt()->'app_metadata'->>'role') = 'admin')
with check ((auth.jwt()->'app_metadata'->>'role') = 'admin');

-- ===== END supabase/migrations/20261225_order_tracking.sql =====
-- ===== BEGIN supabase/migrations/20261225_complete_order_workflow.sql =====
-- NOVATRIX DIGITAL: complete order status history, customer notifications and admin RLS.
-- Safe to run after the public.orders table has been created.

create extension if not exists pgcrypto;

alter table public.orders
  add column if not exists country text,
  add column if not exists phone text,
  add column if not exists project_notes text default '',
  add column if not exists refund_policy_accepted boolean not null default false,
  add column if not exists refund_policy_accepted_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists hosting_launch_date date,
  add column if not exists hosting_free_until date,
  add column if not exists hosting_renewal_due_at date,
  add column if not exists hosting_billing_period text;

-- Replace the earlier limited status constraint with the complete workflow.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in (
    'payment_pending',
    'paid',
    'in_progress',
    'quality_check',
    'ready_for_delivery',
    'waiting_for_customer',
    'completed',
    'cancelled'
  ));

-- Admin privileges are based only on trusted app_metadata, never user-editable metadata.
alter table public.orders enable row level security;
drop policy if exists "Admins can view all orders" on public.orders;
create policy "Admins can view all orders" on public.orders
  for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role') = 'admin');
drop policy if exists "Admins can update order status" on public.orders;
create policy "Admins can update order status" on public.orders
  for update to authenticated
  using ((auth.jwt()->'app_metadata'->>'role') = 'admin')
  with check ((auth.jwt()->'app_metadata'->>'role') = 'admin');

create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null,
  note text not null default '',
  changed_at timestamptz not null default now()
);
alter table public.order_status_history enable row level security;

drop policy if exists "Customers read own order history" on public.order_status_history;
create policy "Customers read own order history" on public.order_status_history
  for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = order_id and o.user_id = auth.uid()
  ));

drop policy if exists "Admins read all order history" on public.order_status_history;
create policy "Admins read all order history" on public.order_status_history
  for select to authenticated
  using ((auth.jwt()->'app_metadata'->>'role') = 'admin');

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null default '',
  type text not null default 'general',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.notifications enable row level security;
drop policy if exists "Customers read own notifications" on public.notifications;
create policy "Customers read own notifications" on public.notifications
  for select to authenticated using (auth.uid() = user_id);

create or replace function public.novatrix_order_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_note text;
  notification_title text;
begin
  if tg_op = 'INSERT' then
    event_note := 'Order submitted. Payment is pending verification.';
    notification_title := 'Order received';
  elsif new.status is distinct from old.status then
    event_note := 'Order status changed to ' || replace(new.status, '_', ' ') || '.';
    notification_title := 'Order update: ' || replace(new.status, '_', ' ');
  else
    return new;
  end if;

  insert into public.order_status_history(order_id, status, note)
  values (new.id, new.status, event_note);

  insert into public.notifications(user_id, title, body, type, link)
  values (
    new.user_id,
    notification_title,
    'Order ' || new.order_number || ': ' || event_note,
    'order',
    '#account'
  );

  return new;
end;
$$;

drop trigger if exists novatrix_order_insert_event on public.orders;
create trigger novatrix_order_insert_event
  after insert on public.orders
  for each row execute function public.novatrix_order_workflow_event();

drop trigger if exists novatrix_order_status_event on public.orders;
create trigger novatrix_order_status_event
  after update of status on public.orders
  for each row
  when (old.status is distinct from new.status)
  execute function public.novatrix_order_workflow_event();

create or replace function public.novatrix_touch_order_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists novatrix_touch_order_updated_at on public.orders;
create trigger novatrix_touch_order_updated_at
  before update on public.orders
  for each row execute function public.novatrix_touch_order_updated_at();

-- Add notifications to Realtime only if the publication exists and the table is not already included.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- Secure RPC used by the customer notification bell to mark only their own notice as read.
create or replace function public.mark_notification_read(notification_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = notification_id
    and user_id = auth.uid();
end;
$$;

revoke all on function public.mark_notification_read(uuid) from public;
grant execute on function public.mark_notification_read(uuid) to authenticated;

create index if not exists order_status_history_order_idx
  on public.order_status_history(order_id, changed_at);
create index if not exists notifications_user_created_idx
  on public.notifications(user_id, created_at desc);

-- ===== END supabase/migrations/20261225_complete_order_workflow.sql =====
-- ===== BEGIN supabase/migrations/20261225_hosting_renewal_automation.sql =====
-- NOVATRIX DIGITAL hosting renewal automation.
-- Run after 20261225_order_tracking.sql and 20261225_complete_order_workflow.sql.
begin;
alter table public.orders
  add column if not exists hosting_renewal_amount_kes numeric(12,2),
  add column if not exists hosting_renewal_period text not null default 'monthly',
  add column if not exists hosting_renewal_status text not null default 'free';
alter table public.orders drop constraint if exists orders_hosting_renewal_period_check;
alter table public.orders add constraint orders_hosting_renewal_period_check check (hosting_renewal_period in ('monthly','yearly'));
alter table public.orders drop constraint if exists orders_hosting_renewal_status_check;
alter table public.orders add constraint orders_hosting_renewal_status_check check (hosting_renewal_status in ('free','renewal_due','renewed','cancelled'));
create or replace function public.novatrix_set_hosting_renewal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  plan_text text := coalesce(new.hosting_plan, '');
  monthly_amount numeric(12,2);
  period_text text;
  due_date date;
begin
  if new.hosting_launch_date is null or plan_text = '' or plan_text = 'Not selected' then
    new.hosting_free_until := null;
    new.hosting_renewal_due_at := null;
    new.hosting_renewal_amount_kes := null;
    new.hosting_renewal_status := 'free';
    return new;
  end if;
  if plan_text ilike '%advanced%' then monthly_amount := 2500;
  elsif plan_text ilike '%pro%' then monthly_amount := 1200;
  elsif plan_text ilike '%business%' then monthly_amount := 600;
  else monthly_amount := 300;
  end if;
  period_text := case
    when plan_text ilike '%yearly%' or plan_text ilike '%per year%' or plan_text ilike '%/year%' then 'yearly'
    else coalesce(new.hosting_renewal_period, 'monthly')
  end;
  due_date := (new.hosting_launch_date + interval '3 months')::date;
  new.hosting_free_until := due_date - 1;
  new.hosting_renewal_due_at := due_date;
  new.hosting_renewal_period := period_text;
  new.hosting_renewal_amount_kes := case when period_text = 'yearly'
    then case monthly_amount when 300 then 3000 when 600 then 6000 when 1200 then 12000 else 25000 end
    else monthly_amount end;
  if current_date >= due_date and new.hosting_renewal_status <> 'renewed' then
    new.hosting_renewal_status := 'renewal_due';
  elsif new.hosting_renewal_status not in ('renewed','cancelled') then
    new.hosting_renewal_status := 'free';
  end if;
  return new;
end;
$$;
drop trigger if exists novatrix_set_hosting_renewal on public.orders;
create trigger novatrix_set_hosting_renewal
before insert or update of hosting_plan, hosting_launch_date, hosting_renewal_period
on public.orders for each row execute function public.novatrix_set_hosting_renewal();
create or replace function public.novatrix_refresh_hosting_renewal_status()
returns integer language plpgsql security definer set search_path = '' as $$
declare changed_count integer;
begin
  update public.orders
  set hosting_renewal_status = 'renewal_due', updated_at = now()
  where hosting_renewal_due_at is not null
    and hosting_renewal_due_at <= current_date
    and hosting_renewal_status = 'free';
  get diagnostics changed_count = row_count;
  return changed_count;
end;
$$;
revoke all on function public.novatrix_refresh_hosting_renewal_status() from public, anon, authenticated;
grant execute on function public.novatrix_refresh_hosting_renewal_status() to service_role;
create index if not exists orders_hosting_renewal_due_idx
  on public.orders(hosting_renewal_due_at) where hosting_renewal_status = 'free';
commit;
-- Optional daily schedule after enabling pg_cron in Supabase:
-- select cron.schedule('novatrix-hosting-renewal-refresh','5 0 * * *',
--   $$select public.novatrix_refresh_hosting_renewal_status();$$);
-- Invoice delivery needs an email/SMS provider. No automatic deduction is enabled.

-- ===== END supabase/migrations/20261225_hosting_renewal_automation.sql =====