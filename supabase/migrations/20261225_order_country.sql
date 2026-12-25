-- Store the country selected by the customer at order time.
alter table public.orders add column if not exists country text;
