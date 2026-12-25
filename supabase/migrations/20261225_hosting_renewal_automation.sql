-- NOVATRIX DIGITAL hosting renewal automation.
-- Run after 20261225_complete_order_workflow.sql.
begin;
alter table public.orders
  add column if not exists hosting_renewal_amount_kes numeric(12,2),
  add column if not exists hosting_renewal_period text not null default 'monthly',
  add column if not exists hosting_renewal_status text not null default 'free',
  add column if not exists hosting_free_months integer not null default 3;

alter table public.orders drop constraint if exists orders_hosting_renewal_period_check;
alter table public.orders add constraint orders_hosting_renewal_period_check check (hosting_renewal_period in ('monthly','yearly'));
alter table public.orders drop constraint if exists orders_hosting_renewal_status_check;
alter table public.orders add constraint orders_hosting_renewal_status_check check (hosting_renewal_status in ('free','active','renewal_due','renewed','cancelled'));
alter table public.orders drop constraint if exists orders_hosting_free_months_check;
alter table public.orders add constraint orders_hosting_free_months_check check (hosting_free_months between 0 and 3);

create or replace function public.novatrix_set_hosting_renewal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  plan_text text := coalesce(new.hosting_plan, '');
  monthly_amount numeric(12,2);
  period_text text;
  free_months integer := greatest(0, least(3, coalesce(new.hosting_free_months, 3)));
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
  elsif plan_text ilike '%business%' then monthly_amount := 600;
  elsif plan_text ilike '%pro%' then monthly_amount := 1200;
  else monthly_amount := 300;
  end if;
  period_text := coalesce(new.hosting_renewal_period, 'monthly');
  if free_months > 0 then
    due_date := (new.hosting_launch_date + make_interval(months => free_months))::date;
    new.hosting_free_until := due_date - 1;
  else
    due_date := case when period_text = 'yearly'
      then (new.hosting_launch_date + interval '1 year')::date
      else (new.hosting_launch_date + interval '1 month')::date end;
    new.hosting_free_until := new.hosting_launch_date - 1;
  end if;
  new.hosting_renewal_due_at := due_date;
  new.hosting_renewal_period := period_text;
  new.hosting_free_months := free_months;
  new.hosting_renewal_amount_kes := case when period_text = 'yearly'
    then case monthly_amount when 300 then 3000 when 600 then 6000 when 1200 then 12000 else 25000 end
    else monthly_amount end;
  if current_date >= due_date and new.hosting_renewal_status not in ('renewed','cancelled') then
    new.hosting_renewal_status := 'renewal_due';
  elsif new.hosting_renewal_status not in ('renewed','cancelled') then
    new.hosting_renewal_status := 'free';
  end if;
  return new;
end;
$$;

drop trigger if exists novatrix_set_hosting_renewal on public.orders;
create trigger novatrix_set_hosting_renewal
before insert or update of hosting_plan, hosting_launch_date, hosting_renewal_period, hosting_free_months
on public.orders for each row execute function public.novatrix_set_hosting_renewal();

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
      and hosting_renewal_status = 'free'
    returning id, user_id, order_number, hosting_renewal_due_at, hosting_renewal_amount_kes, hosting_renewal_period
  loop
    insert into public.notifications(user_id, title, body, type, link)
    values (
      item.user_id,
      'Hosting renewal due',
      'Hosting for order ' || item.order_number || ' has reached its renewal date (' ||
      item.hosting_renewal_due_at::text || '). Renewal amount: KSh ' ||
      coalesce(item.hosting_renewal_amount_kes,0)::text || '/' ||
      coalesce(item.hosting_renewal_period,'monthly') || '. Please contact NOVATRIX to pay manually.',
      'hosting_renewal',
      '#account'
    );
    changed_count := changed_count + 1;
  end loop;
  return changed_count;
end;
$$;
revoke all on function public.novatrix_refresh_hosting_renewal_status() from public, anon, authenticated;
grant execute on function public.novatrix_refresh_hosting_renewal_status() to service_role;
create index if not exists orders_hosting_renewal_due_idx
  on public.orders(hosting_renewal_due_at) where hosting_renewal_status in ('free','active');
commit;

-- To enable daily automatic renewal-status updates and in-site notifications:
-- First enable the pg_cron extension in Supabase Database > Extensions.
-- Then run:
-- select cron.schedule('novatrix-hosting-renewal-refresh','5 0 * * *',
--   $$select public.novatrix_refresh_hosting_renewal_status();$$);
-- Invoice email/SMS delivery still needs a configured provider. No automatic deduction is enabled.
