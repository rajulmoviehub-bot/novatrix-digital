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
