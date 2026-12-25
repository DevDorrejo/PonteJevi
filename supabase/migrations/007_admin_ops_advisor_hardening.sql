-- Ponte Jevi - Migration 007 (Admin Ops Advisor Hardening)
-- Moves is_profile_active() out of the exposed public schema into private schema
-- and wraps (select auth.jwt()) cleanly in shops_select_public to eliminate initplan warnings.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

create or replace function private.is_profile_active(p_user_id uuid)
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

revoke execute on function private.is_profile_active(uuid) from public;
grant execute on function private.is_profile_active(uuid) to anon, authenticated, service_role;

drop policy if exists shops_select_public on public.shops;
create policy shops_select_public on public.shops
  for select to anon, authenticated
  using (
    owner_id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    or private.is_profile_active(owner_id)
  );

drop function if exists public.is_profile_active(uuid);
