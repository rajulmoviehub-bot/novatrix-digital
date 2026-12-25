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
