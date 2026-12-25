-- NOVATRIX DIGITAL customer notification centre.
-- Run this migration in Supabase SQL Editor.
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
create policy "Customers read own notifications"
on public.notifications for select to authenticated
using (auth.uid() = user_id);

-- Customers can mark only their own notification as read through this function.
-- Notification creation is reserved for a trusted server using the Supabase service role.
create or replace function public.mark_notification_read(notification_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
 update public.notifications
 set read_at = coalesce(read_at, now())
 where id = notification_id
   and user_id = (select auth.uid());
$$;
revoke all on function public.mark_notification_read(uuid) from public;
grant execute on function public.mark_notification_read(uuid) to authenticated;

create index if not exists notifications_user_created_idx
on public.notifications(user_id, created_at desc);

-- Enable Realtime updates for the notification centre if not already enabled.
do $$
begin
 if not exists (
   select 1 from pg_publication_tables
   where pubname = 'supabase_realtime'
     and schemaname = 'public'
     and tablename = 'notifications'
 ) then
   alter publication supabase_realtime add table public.notifications;
 end if;
end $$;
