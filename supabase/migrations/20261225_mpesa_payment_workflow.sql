-- NOVATRIX DIGITAL secure checkout and M-Pesa workflow.
-- Run after NOVATRIX_COMPLETE_SETUP.sql.
begin;
alter table public.orders
  add column if not exists order_items jsonb not null default '[]'::jsonb,
  add column if not exists requires_manual_quote boolean not null default false,
  add column if not exists hosting_free_months integer not null default 3,
  add column if not exists mpesa_status text not null default 'not_started',
  add column if not exists mpesa_checkout_request_id text,
  add column if not exists mpesa_merchant_request_id text,
  add column if not exists mpesa_receipt_number text,
  add column if not exists mpesa_result_code text,
  add column if not exists mpesa_result_desc text,
  add column if not exists mpesa_phone text,
  add column if not exists payment_verified_at timestamptz;

alter table public.orders drop constraint if exists orders_hosting_free_months_check;
alter table public.orders add constraint orders_hosting_free_months_check
  check (hosting_free_months between 0 and 3);
alter table public.orders drop constraint if exists orders_mpesa_status_check;
alter table public.orders add constraint orders_mpesa_status_check
  check (mpesa_status in ('not_started','initiated','verification_pending','paid','failed'));

create unique index if not exists orders_mpesa_checkout_request_idx
  on public.orders(mpesa_checkout_request_id)
  where mpesa_checkout_request_id is not null;
create index if not exists orders_mpesa_status_idx
  on public.orders(mpesa_status, created_at desc);

-- New orders must be created by the authenticated server endpoint, which
-- validates every SKU and calculates the price. Remove every INSERT policy so
-- browser clients cannot bypass the trusted server-side price calculation.
do $
declare policy_row record;
begin
  for policy_row in
    select polname from pg_policy
    where polrelid = 'public.orders'::regclass and polcmd in ('a','*')
  loop
    execute format('drop policy %I on public.orders', policy_row.polname);
  end loop;
end
$;
commit;
