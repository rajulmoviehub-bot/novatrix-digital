-- NOVATRIX DIGITAL: add structured cart items to orders.
-- The checkout API stores the validated cart in this JSONB column.
begin;

alter table public.orders
  add column if not exists order_items jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';

commit;
