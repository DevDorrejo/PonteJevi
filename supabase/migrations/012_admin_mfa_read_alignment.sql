-- Ponte Jevi - Migration 012 (Align Billing Read Policies & Storage with Admin MFA)
-- Enforces private.is_admin_mfa_satisfied() on the super-admin branch of billing SELECT policies
-- and wraps auth.uid()/auth.jwt() in (select ...) to eliminate auth_rls_initplan warnings.

drop policy if exists platform_bank_accounts_select_scoped on public.platform_bank_accounts;
create policy platform_bank_accounts_select_scoped on public.platform_bank_accounts
  for select to authenticated
  using (
    active = true
    or (
      coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
      and (select private.is_admin_mfa_satisfied())
    )
  );

drop policy if exists subscriptions_select_scoped on public.subscriptions;
create policy subscriptions_select_scoped on public.subscriptions
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
      and (select private.is_admin_mfa_satisfied())
    )
  );

drop policy if exists subscription_payments_select_scoped on public.subscription_payments;
create policy subscription_payments_select_scoped on public.subscription_payments
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
      and (select private.is_admin_mfa_satisfied())
    )
  );

drop policy if exists subscription_events_select_scoped on public.subscription_events;
create policy subscription_events_select_scoped on public.subscription_events
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
      and (select private.is_admin_mfa_satisfied())
    )
  );

drop policy if exists sub_receipts_select_scoped on storage.objects;
create policy sub_receipts_select_scoped on storage.objects
  for select to authenticated
  using (
    bucket_id = 'subscription-receipts'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (
        coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
        and (select private.is_admin_mfa_satisfied())
      )
    )
  );
