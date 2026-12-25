-- Ponte Jevi - Migration 006 (Admin Operations, Telemetry, Remote Config, Support & Audit)
-- Builds on top of 005_subscriptions.sql without duplicating billing/plan-tier logic.
-- Adds:
--   1. Account lifecycle & diagnostic metadata on public.profiles + anti-spoofing trigger
--   2. Active-owner visibility filter on public.shops (hides suspended/banned shops from Explore)
--   3. public.admin_audit_logs (immutable, service_role only)
--   4. public.app_config (singleton remote config + Realtime)
--   5. public.app_error_logs (Supabase-native client/sync telemetry)
--   6. public.support_tickets (in-app problem reports + diagnostic snapshots)
--   7. public.marketing_leads (founding barbers & waitlist CRM)
--   8. public.admin_run_ops_maintenance() (service_role / pg_cron daily reconciliation + log pruning)

-- ---------------------------------------------------------------------------
-- 1. Extend public.profiles with account status & client diagnostics
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists account_status text not null default 'active'
    check (account_status in ('active', 'suspended', 'banned')),
  add column if not exists status_reason text,
  add column if not exists suspended_at timestamptz,
  add column if not exists last_seen_at timestamptz,
  add column if not exists last_app_version text,
  add column if not exists last_platform text
    check (last_platform in ('web', 'android', 'ios') or last_platform is null);

create index if not exists idx_profiles_non_active_status
  on public.profiles (account_status)
  where account_status <> 'active';

create index if not exists idx_profiles_last_seen_at
  on public.profiles (last_seen_at desc nulls last);

-- Companion anti-spoofing trigger matching 005_subscriptions.sql's trust model
create or replace function public.guard_profile_account_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_trusted boolean;
begin
  v_trusted := (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true'
    or current_user in ('postgres', 'service_role', 'supabase_admin')
  );

  if v_trusted then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.account_status := 'active';
    new.status_reason := null;
    new.suspended_at := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    new.account_status := old.account_status;
    new.status_reason := old.status_reason;
    new.suspended_at := old.suspended_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_account_status on public.profiles;
create trigger trg_guard_profile_account_status
  before insert or update on public.profiles
  for each row execute function public.guard_profile_account_status();

-- ---------------------------------------------------------------------------
-- 2. Hide suspended/banned owners' shops from public Explore
-- ---------------------------------------------------------------------------

create or replace function public.is_profile_active(p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = p_user_id
      and p.account_status = 'active'
  );
$$;

grant execute on function public.is_profile_active(uuid) to anon, authenticated;

drop policy if exists shops_select_public on public.shops;
create policy shops_select_public on public.shops
  for select to anon, authenticated
  using (
    owner_id = (select auth.uid())
    or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    or public.is_profile_active(owner_id)
  );

-- ---------------------------------------------------------------------------
-- 3. Immutable Admin Audit Logs (accessed strictly via service_role / admin-api)
-- ---------------------------------------------------------------------------

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  actor_email text not null,
  actor_role text not null default 'super_admin'
    check (actor_role in ('super_admin', 'support', 'system')),
  action text not null check (char_length(btrim(action)) > 0),
  target_type text not null check (char_length(btrim(target_type)) > 0),
  target_id text,
  target_user_id uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(btrim(reason)) >= 3),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_logs_created_at
  on public.admin_audit_logs (created_at desc);

create index if not exists idx_admin_audit_logs_actor_id
  on public.admin_audit_logs (actor_id, created_at desc);

create index if not exists idx_admin_audit_logs_target_user_id
  on public.admin_audit_logs (target_user_id, created_at desc);

create index if not exists idx_admin_audit_logs_action
  on public.admin_audit_logs (action, created_at desc);

alter table public.admin_audit_logs enable row level security;
revoke all on public.admin_audit_logs from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. App Remote Config (singleton id = 1)
-- ---------------------------------------------------------------------------

create table if not exists public.app_config (
  id smallint primary key default 1 check (id = 1),
  maintenance_mode boolean not null default false,
  maintenance_message text not null default 'Estamos realizando mejoras en Ponte Jevi. Volvemos pronto.',
  min_android_version_code integer not null default 1 check (min_android_version_code >= 1),
  recommended_android_version_code integer not null default 1 check (recommended_android_version_code >= 1),
  android_update_url text not null default 'https://pontejevi.com',
  global_banner_enabled boolean not null default false,
  global_banner_text text not null default '',
  global_banner_tone text not null default 'info'
    check (global_banner_tone in ('info', 'warning', 'success')),
  feature_flags jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.app_config (id)
values (1)
on conflict (id) do nothing;

create index if not exists idx_app_config_updated_by
  on public.app_config (updated_by);

drop trigger if exists trg_app_config_updated_at on public.app_config;
create trigger trg_app_config_updated_at
  before update on public.app_config
  for each row execute function public.set_updated_at();

alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
grant select on public.app_config to anon, authenticated;

drop policy if exists app_config_select_public on public.app_config;
create policy app_config_select_public on public.app_config
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- 5. Client & Sync Error Telemetry (app_error_logs)
-- ---------------------------------------------------------------------------

create table if not exists public.app_error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  fingerprint text not null check (char_length(btrim(fingerprint)) between 1 and 160),
  severity text not null default 'error'
    check (severity in ('warn', 'error', 'fatal')),
  source text not null default 'angular'
    check (source in ('angular', 'window', 'sync', 'storage', 'auth', 'network', 'subscription', 'manual')),
  message text not null check (char_length(btrim(message)) between 1 and 1000),
  stack text check (stack is null or char_length(stack) <= 4000),
  route text check (route is null or char_length(route) <= 255),
  platform text not null default 'web'
    check (platform in ('web', 'android', 'ios')),
  app_version text not null default '1.0'
    check (char_length(app_version) <= 40),
  context jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_app_error_logs_created_at
  on public.app_error_logs (created_at desc);

create index if not exists idx_app_error_logs_fingerprint
  on public.app_error_logs (fingerprint, created_at desc);

create index if not exists idx_app_error_logs_user_id
  on public.app_error_logs (user_id, created_at desc);

create index if not exists idx_app_error_logs_resolved_by
  on public.app_error_logs (resolved_by);

create index if not exists idx_app_error_logs_unresolved
  on public.app_error_logs (severity, created_at desc)
  where resolved_at is null;

alter table public.app_error_logs enable row level security;
revoke all on public.app_error_logs from anon, authenticated;
grant insert on public.app_error_logs to authenticated;

drop policy if exists app_error_logs_insert_own on public.app_error_logs;
create policy app_error_logs_insert_own on public.app_error_logs
  for insert to authenticated
  with check (
    (user_id is null or user_id = (select auth.uid()))
    and resolved_at is null
    and resolved_by is null
  );

-- ---------------------------------------------------------------------------
-- 6. In-App Support Tickets (with Diagnostic Snapshots)
-- ---------------------------------------------------------------------------

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_code text unique not null check (char_length(btrim(ticket_code)) between 4 and 32),
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null default 'bug'
    check (category in ('bug', 'sync', 'account', 'billing', 'abuse', 'other')),
  subject text not null check (char_length(btrim(subject)) between 3 and 160),
  description text not null check (char_length(btrim(description)) between 5 and 2000),
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'resolved', 'closed')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  diagnostics jsonb not null default '{}'::jsonb,
  admin_notes text not null default '',
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_support_tickets_user_id
  on public.support_tickets (user_id, created_at desc);

create index if not exists idx_support_tickets_status_created
  on public.support_tickets (status, created_at desc);

create index if not exists idx_support_tickets_resolved_by
  on public.support_tickets (resolved_by);

drop trigger if exists trg_support_tickets_updated_at on public.support_tickets;
create trigger trg_support_tickets_updated_at
  before update on public.support_tickets
  for each row execute function public.set_updated_at();

alter table public.support_tickets enable row level security;
revoke all on public.support_tickets from anon, authenticated;
grant select, insert on public.support_tickets to authenticated;

drop policy if exists support_tickets_select_own on public.support_tickets;
create policy support_tickets_select_own on public.support_tickets
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists support_tickets_insert_own on public.support_tickets;
create policy support_tickets_insert_own on public.support_tickets
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'open'
    and priority in ('low', 'normal', 'high')
    and admin_notes = ''
    and resolved_at is null
    and resolved_by is null
  );

-- ---------------------------------------------------------------------------
-- 7. Marketing Leads / Founding Barbers Waitlist CRM
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_leads (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 140),
  role text not null check (role in ('barber', 'barbershop', 'client')),
  shop_name text,
  city text not null default 'Santo Domingo',
  chairs_count integer check (chairs_count is null or chairs_count >= 1),
  whatsapp text,
  email text not null check (char_length(btrim(email)) between 4 and 200),
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  referral_code text,
  status text not null default 'new'
    check (status in ('new', 'contacted', 'demo_scheduled', 'active_founder', 'waitlist', 'dismissed')),
  admin_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_marketing_leads_created_at
  on public.marketing_leads (created_at desc);

create index if not exists idx_marketing_leads_role_city
  on public.marketing_leads (role, city);

create index if not exists idx_marketing_leads_status
  on public.marketing_leads (status, created_at desc);

drop trigger if exists trg_marketing_leads_updated_at on public.marketing_leads;
create trigger trg_marketing_leads_updated_at
  before update on public.marketing_leads
  for each row execute function public.set_updated_at();

alter table public.marketing_leads enable row level security;
revoke all on public.marketing_leads from anon, authenticated;
grant insert on public.marketing_leads to anon, authenticated;

drop policy if exists marketing_leads_insert_public on public.marketing_leads;
create policy marketing_leads_insert_public on public.marketing_leads
  for insert to anon, authenticated
  with check (
    status = 'new'
    and admin_notes = ''
    and char_length(btrim(full_name)) >= 2
    and char_length(btrim(email)) >= 4
  );

-- ---------------------------------------------------------------------------
-- 8. Daily Ops Maintenance Routine (service_role & pg_cron only)
-- ---------------------------------------------------------------------------

create or replace function public.admin_run_ops_maintenance()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_expired_trials integer := 0;
  v_moved_grace integer := 0;
  v_expired_grace integer := 0;
  v_pruned_errors integer := 0;
  v_sub record;
begin
  perform set_config('pontejevi.subscription_rpc', '1', true);

  -- 1. Trials past trial_ends_at -> expired
  for v_sub in
    select id, user_id, plan_tier
    from public.subscriptions
    where status = 'trialing'
      and trial_ends_at is not null
      and trial_ends_at < v_now
  loop
    update public.subscriptions
      set status = 'expired',
          updated_at = v_now
      where id = v_sub.id;

    insert into public.subscription_events (user_id, subscription_id, event_type, metadata)
    values (
      v_sub.user_id,
      v_sub.id,
      'trial_expired_auto',
      jsonb_build_object('previous_plan_tier', v_sub.plan_tier, 'reconciled_at', v_now)
    );

    v_expired_trials := v_expired_trials + 1;
  end loop;

  -- 2. Active subscriptions past current_period_end -> 3-day grace_period
  for v_sub in
    select id, user_id, plan_tier
    from public.subscriptions
    where status = 'active'
      and current_period_end is not null
      and current_period_end < v_now
  loop
    update public.subscriptions
      set status = 'grace_period',
          grace_ends_at = v_now + interval '3 days',
          updated_at = v_now
      where id = v_sub.id;

    insert into public.subscription_events (user_id, subscription_id, event_type, metadata)
    values (
      v_sub.user_id,
      v_sub.id,
      'entered_grace_period_auto',
      jsonb_build_object('plan_tier', v_sub.plan_tier, 'grace_ends_at', v_now + interval '3 days')
    );

    v_moved_grace := v_moved_grace + 1;
  end loop;

  -- 3. Grace periods past grace_ends_at -> expired (lose locked promo, downgrade profile/barber tier)
  for v_sub in
    select id, user_id, plan_tier, locked_discount_pct
    from public.subscriptions
    where status = 'grace_period'
      and grace_ends_at is not null
      and grace_ends_at < v_now
  loop
    update public.subscriptions
      set status = 'expired',
          locked_discount_pct = 0,
          promo_lost_at = coalesce(promo_lost_at, v_now),
          updated_at = v_now
      where id = v_sub.id;

    update public.profiles
      set plan_tier = 'barber_free'
      where id = v_sub.user_id
        and plan_tier <> 'barber_free';

    update public.barbers
      set plan_tier = 'barber_free'
      where owner_id = v_sub.user_id
        and plan_tier <> 'barber_free';

    insert into public.subscription_events (user_id, subscription_id, event_type, metadata)
    values (
      v_sub.user_id,
      v_sub.id,
      'grace_expired_auto',
      jsonb_build_object('previous_plan_tier', v_sub.plan_tier, 'lost_discount_pct', v_sub.locked_discount_pct)
    );

    v_expired_grace := v_expired_grace + 1;
  end loop;

  -- 4. Prune app_error_logs older than 30 days
  delete from public.app_error_logs
  where created_at < (v_now - interval '30 days');
  get diagnostics v_pruned_errors = row_count;

  -- 5. Record system audit entry when anything changed
  if (v_expired_trials + v_moved_grace + v_expired_grace + v_pruned_errors) > 0 then
    insert into public.admin_audit_logs (
      actor_id, actor_email, actor_role, action, target_type, reason, metadata
    ) values (
      null,
      'system@pontejevi.app',
      'system',
      'maintenance.run',
      'system',
      'Automated daily subscription reconciliation and 30-day error log retention pruning',
      jsonb_build_object(
        'expired_trials', v_expired_trials,
        'moved_to_grace', v_moved_grace,
        'expired_grace', v_expired_grace,
        'pruned_error_logs', v_pruned_errors
      )
    );
  end if;

  return jsonb_build_object(
    'ran_at', v_now,
    'expired_trials', v_expired_trials,
    'moved_to_grace', v_moved_grace,
    'expired_grace', v_expired_grace,
    'pruned_error_logs', v_pruned_errors
  );
end;
$$;

revoke execute on function public.admin_run_ops_maintenance() from public, anon, authenticated;
grant execute on function public.admin_run_ops_maintenance() to service_role;

-- Schedule daily maintenance at 04:00 UTC if pg_cron is enabled on the project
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
exception when others then
  -- pg_cron schema unavailable or insufficient privilege; manual trigger remains available in /admin/overview
  null;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Realtime publication for app_config (idempotent)
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.app_config;
exception when duplicate_object then null;
end $$;
