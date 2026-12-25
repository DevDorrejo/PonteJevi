-- Ponte Jevi - Migration 008 (Ops Enhancements: pg_cron automation + Support public replies)
-- 1. Enables pg_cron and schedules daily 04:00 UTC execution of public.admin_run_ops_maintenance()
-- 2. Adds user-visible public_reply + replied_at columns to public.support_tickets

create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (
      select 1 from cron.job where jobname = 'pontejevi_daily_ops_maintenance'
    ) then
      perform cron.schedule(
        'pontejevi_daily_ops_maintenance',
        '0 4 * * *',
        'select public.admin_run_ops_maintenance();'
      );
    end if;
  end if;
end $$;

alter table public.support_tickets
  add column if not exists public_reply text not null default '',
  add column if not exists replied_at timestamptz;

drop policy if exists support_tickets_insert_own on public.support_tickets;
create policy support_tickets_insert_own on public.support_tickets
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'open'
    and priority in ('low', 'normal', 'high')
    and admin_notes = ''
    and public_reply = ''
    and replied_at is null
    and resolved_at is null
    and resolved_by is null
  );
