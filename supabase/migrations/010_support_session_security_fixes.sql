-- Ponte Jevi - Migration 010 (Support Permissions & Session Revocation Security Fixes)
-- 1. Restrict authenticated SELECT on public.support_tickets to user-visible columns (hides internal admin_notes & resolved_by)
-- 2. Add service_role-only public.admin_revoke_user_sessions(p_user_id uuid) for reliable server-side force sign-out

revoke select on public.support_tickets from authenticated;
grant select (
  id,
  ticket_code,
  user_id,
  category,
  subject,
  description,
  status,
  priority,
  diagnostics,
  public_reply,
  replied_at,
  resolved_at,
  created_at,
  updated_at
) on public.support_tickets to authenticated;

create or replace function public.admin_revoke_user_sessions(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_sessions integer := 0;
  v_deleted_tokens integer := 0;
begin
  if p_user_id is null then
    raise exception 'missing_user_id';
  end if;

  delete from auth.refresh_tokens
  where user_id = p_user_id::text;
  get diagnostics v_deleted_tokens = row_count;

  delete from auth.sessions
  where user_id = p_user_id;
  get diagnostics v_deleted_sessions = row_count;

  return jsonb_build_object(
    'revoked_sessions', v_deleted_sessions,
    'revoked_refresh_tokens', v_deleted_tokens
  );
end;
$$;

revoke execute on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;
