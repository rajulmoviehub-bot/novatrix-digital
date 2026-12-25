-- NOVATRIX DIGITAL: idempotent M-Pesa schema repair.
-- Run in Supabase SQL Editor against the production project before accepting payments.
begin;
alter table public.orders
  add column if not exists payment_reference text,
  add column if not exists mpesa_status text not null default 'not_started',
  add column if not exists mpesa_checkout_request_id text,
  add column if not exists mpesa_merchant_request_id text,
  add column if not exists mpesa_receipt_number text,
  add column if not exists mpesa_result_code text,
  add column if not exists mpesa_result_desc text,
  add column if not exists mpesa_phone text,
  add column if not exists payment_verified_at timestamptz;
alter table public.orders drop constraint if exists orders_mpesa_status_check;
alter table public.orders add constraint orders_mpesa_status_check
  check (mpesa_status in ('not_started','initiated','verification_pending','paid','failed'));
create unique index if not exists orders_mpesa_checkout_request_idx
  on public.orders(mpesa_checkout_request_id)
  where mpesa_checkout_request_id is not null;
create index if not exists orders_mpesa_status_idx
  on public.orders(mpesa_status, created_at desc);
commit;
