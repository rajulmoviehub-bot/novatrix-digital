-- NOVATRIX DIGITAL: repair notification schema used by the order trigger.
-- Idempotent: safe to apply even where only some notification columns exist.

alter table public.notifications
  add column if not exists title text not null default 'NOVATRIX update',
  add column if not exists message text not null default '',
  add column if not exists body text not null default '',
  add column if not exists type text not null default 'general',
  add column if not exists link text,
  add column if not exists read_at timestamptz,
  add column if not exists created_at timestamptz not null default now();

-- Keep legacy and current notification clients in sync.
update public.notifications
set message = coalesce(nullif(message, ''), body, title, 'NOVATRIX update'),
    body = coalesce(nullif(body, ''), message, title, 'NOVATRIX update')
where message = '' or body = '';

create or replace function public.novatrix_order_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_note text;
  notification_title text;
  notification_message text;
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

  notification_message := 'Order ' || new.order_number || ': ' || event_note;

  insert into public.order_status_history(order_id, status, note)
  values (new.id, new.status, event_note);

  insert into public.notifications(user_id, title, message, body, type, link)
  values (
    new.user_id,
    notification_title,
    notification_message,
    notification_message,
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
