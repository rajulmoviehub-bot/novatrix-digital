-- NOVATRIX DIGITAL: admin-recorded hosting renewal payments.
-- Run after 20261225_hosting_renewal_automation.sql.
begin;
alter table public.orders
  add column if not exists hosting_last_payment_reference text,
  add column if not exists hosting_last_paid_at timestamptz,
  add column if not exists hosting_last_paid_amount_kes numeric(12,2);

alter table public.orders drop constraint if exists orders_hosting_renewal_status_check;
alter table public.orders add constraint orders_hosting_renewal_status_check
  check (hosting_renewal_status in ('free','active','renewal_due','renewed','cancelled'));

drop index if exists public.orders_hosting_renewal_due_idx;
create index orders_hosting_renewal_due_idx
  on public.orders(hosting_renewal_due_at)
  where hosting_renewal_status in ('free','active');

create or replace function public.novatrix_refresh_hosting_renewal_status()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  item record;
  changed_count integer := 0;
begin
  for item in
    update public.orders
    set hosting_renewal_status = 'renewal_due', updated_at = now()
    where hosting_renewal_due_at is not null
      and hosting_renewal_due_at <= current_date
      and hosting_renewal_status in ('free','active')
    returning id, user_id, order_number, hosting_renewal_due_at, hosting_renewal_amount_kes, hosting_renewal_period
  loop
    insert into public.notifications(user_id, title, body, type, link)
    values (
      item.user_id, 'Hosting renewal due',
      'Hosting for order ' || item.order_number || ' is due on ' ||
      item.hosting_renewal_due_at::text || '. Amount: KSh ' ||
      coalesce(item.hosting_renewal_amount_kes,0)::text || '/' ||
      coalesce(item.hosting_renewal_period,'monthly') ||
      '. Please contact NOVATRIX to pay manually.',
      'hosting_renewal', '#account'
    );
    changed_count := changed_count + 1;
  end loop;
  return changed_count;
end;
$$;

create or replace function public.novatrix_hosting_renewal_paid_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.hosting_renewal_status = 'active'
     and (old.hosting_renewal_status is distinct from new.hosting_renewal_status
          or old.hosting_last_payment_reference is distinct from new.hosting_last_payment_reference) then
    insert into public.notifications(user_id, title, body, type, link)
    values (
      new.user_id,
      'Hosting renewal recorded',
      'NOVATRIX recorded your hosting renewal for order ' || new.order_number ||
      '. Your next renewal date is ' || coalesce(new.hosting_renewal_due_at::text,'to be confirmed') || '.',
      'hosting_renewal',
      '#account'
    );
  end if;
  return new;
end;
$$;
drop trigger if exists novatrix_hosting_renewal_paid_notice on public.orders;
create trigger novatrix_hosting_renewal_paid_notice
after update of hosting_renewal_status, hosting_last_payment_reference on public.orders
for each row execute function public.novatrix_hosting_renewal_paid_notice();
commit;
