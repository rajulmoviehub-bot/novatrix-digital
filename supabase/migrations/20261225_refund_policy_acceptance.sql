-- Record customer acknowledgement of the published refund policy.
alter table public.orders
  add column if not exists refund_policy_accepted boolean not null default false,
  add column if not exists refund_policy_accepted_at timestamptz;
