-- Ponte Jevi - Migration 011 (Admin MFA Alignment for Billing RPCs and RLS)
-- 1. Adds public.app_config.require_admin_mfa (default false to prevent lockout before TOTP enrollment)
-- 2. Adds private.is_admin_mfa_satisfied() matching admin-auth Edge Function enforcement
-- 3. Aligns super-admin billing RPCs and write RLS policies with the same MFA assurance check

alter table public.app_config
  add column if not exists require_admin_mfa boolean not null default false;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

create or replace function private.is_admin_mfa_satisfied()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_aal text := coalesce((select auth.jwt()) ->> 'aal', '');
  v_require_mfa boolean := false;
  v_has_verified_factor boolean := false;
begin
  if v_uid is null then
    return false;
  end if;

  if v_aal = 'aal2' then
    return true;
  end if;

  select coalesce(c.require_admin_mfa, false)
  into v_require_mfa
  from public.app_config c
  where c.id = 1;

  if coalesce(v_require_mfa, false) then
    return false;
  end if;

  select exists (
    select 1
    from auth.mfa_factors f
    where f.user_id = v_uid
      and f.status = 'verified'
  )
  into v_has_verified_factor;

  return not v_has_verified_factor;
end;
$$;

revoke all on function private.is_admin_mfa_satisfied() from public, anon;
grant execute on function private.is_admin_mfa_satisfied() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Super-Admin billing RPCs aligned with MFA assurance check
-- ---------------------------------------------------------------------------

create or replace function public.admin_review_subscription_payment(
  p_payment_id uuid,
  p_decision text,
  p_review_note text default null
)
returns public.subscription_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_uid uuid := auth.uid();
  v_is_admin boolean := coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true';
  v_pay public.subscription_payments;
  v_sub public.subscriptions;
  v_settings public.platform_billing_settings;
  v_lock_pct integer := 0;
  v_newly_locked boolean := false;
  v_base_start timestamptz;
  v_period_end timestamptz;
  v_grace_end timestamptz;
  v_prev_tier text;
  v_target_role text;
begin
  if not v_is_admin then
    raise exception 'forbidden';
  end if;

  if not private.is_admin_mfa_satisfied() then
    raise exception 'mfa_aal2_required';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision';
  end if;

  select * into v_pay
  from public.subscription_payments
  where id = p_payment_id
  for update;

  if not found then
    raise exception 'payment_not_found';
  end if;

  if v_pay.status <> 'pending_review' then
    raise exception 'payment_already_reviewed';
  end if;

  if p_decision = 'rejected' then
    update public.subscription_payments
    set status = 'rejected',
        review_note = p_review_note,
        reviewed_by = v_admin_uid,
        reviewed_at = now()
    where id = v_pay.id
    returning * into v_pay;

    insert into public.subscription_events (
      user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
    ) values (
      v_pay.user_id, v_pay.subscription_id, 'payment_rejected', null, v_pay.requested_plan_tier,
      jsonb_build_object('payment_id', v_pay.id, 'note', coalesce(p_review_note, '')), v_admin_uid
    );

    return v_pay;
  end if;

  -- Approved path
  select * into v_settings
  from public.platform_billing_settings
  where id = 1
  for update;

  select * into v_sub
  from public.subscriptions
  where user_id = v_pay.user_id
  for update;

  v_prev_tier := v_sub.plan_tier;

  if v_pay.billing_cycle = 'monthly' then
    if coalesce(v_sub.locked_discount_pct, 0) > 0 then
      v_lock_pct := v_sub.locked_discount_pct;
    elsif v_settings.promo_enabled
      and (v_settings.promo_ends_at is null or now() <= v_settings.promo_ends_at)
      and (v_settings.promo_max_slots is null or v_settings.promo_claimed_count < v_settings.promo_max_slots)
    then
      v_lock_pct := v_settings.promo_discount_pct;
      v_newly_locked := (v_sub.promo_locked_at is null);
    end if;
  else
    v_lock_pct := coalesce(v_sub.locked_discount_pct, 0);
  end if;

  if v_newly_locked then
    update public.platform_billing_settings
    set promo_claimed_count = promo_claimed_count + 1,
        updated_at = now()
    where id = 1;
  end if;

  v_base_start := greatest(now(), coalesce(v_sub.current_period_end, now()));
  v_period_end := case
    when v_pay.billing_cycle = 'annual' then v_base_start + interval '1 year'
    else v_base_start + interval '1 month'
  end;
  v_grace_end := v_period_end + interval '3 days';

  perform set_config('pontejevi.subscription_rpc', '1', true);

  insert into public.subscriptions (
    user_id,
    plan_tier,
    billing_cycle,
    status,
    provider,
    price_usd_cents,
    locked_discount_pct,
    promo_locked_at,
    current_period_start,
    current_period_end,
    grace_ends_at,
    updated_by,
    updated_at
  )
  values (
    v_pay.user_id,
    v_pay.requested_plan_tier,
    v_pay.billing_cycle,
    'active',
    v_pay.provider,
    v_pay.amount_usd_cents,
    v_lock_pct,
    case when v_lock_pct > 0 then now() else null end,
    now(),
    v_period_end,
    v_grace_end,
    v_admin_uid,
    now()
  )
  on conflict (user_id) do update set
    plan_tier = excluded.plan_tier,
    billing_cycle = excluded.billing_cycle,
    status = 'active',
    provider = excluded.provider,
    price_usd_cents = excluded.price_usd_cents,
    locked_discount_pct = excluded.locked_discount_pct,
    promo_locked_at = coalesce(public.subscriptions.promo_locked_at, excluded.promo_locked_at),
    promo_lost_at = case when excluded.locked_discount_pct > 0 then null else public.subscriptions.promo_lost_at end,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    grace_ends_at = excluded.grace_ends_at,
    updated_by = v_admin_uid,
    updated_at = now()
  returning * into v_sub;

  v_target_role := case
    when v_pay.requested_plan_tier like 'shop_%' then 'shop_owner'
    else 'barber'
  end;

  update public.profiles
  set plan_tier = v_pay.requested_plan_tier,
      role = v_target_role,
      updated_at = now()
  where id = v_pay.user_id;

  update public.barbers
  set plan_tier = v_pay.requested_plan_tier,
      updated_at = now()
  where owner_id = v_pay.user_id;

  update public.shops
  set is_open = true,
      updated_at = now()
  where owner_id = v_pay.user_id;

  update public.subscription_payments
  set status = 'approved',
      subscription_id = v_sub.id,
      review_note = p_review_note,
      reviewed_by = v_admin_uid,
      reviewed_at = now()
  where id = v_pay.id
  returning * into v_pay;

  insert into public.subscription_events (
    user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
  ) values (
    v_pay.user_id, v_sub.id, 'payment_approved', v_prev_tier, v_pay.requested_plan_tier,
    jsonb_build_object(
      'payment_id', v_pay.id,
      'billing_cycle', v_pay.billing_cycle,
      'amount_usd_cents', v_pay.amount_usd_cents,
      'locked_discount_pct', v_lock_pct,
      'period_end', v_period_end
    ),
    v_admin_uid
  );

  return v_pay;
end;
$$;

revoke execute on function public.admin_review_subscription_payment(uuid, text, text) from public, anon;
grant execute on function public.admin_review_subscription_payment(uuid, text, text) to authenticated;

create or replace function public.admin_grant_subscription(
  p_user_id uuid,
  p_plan_tier text,
  p_billing_cycle text default 'monthly',
  p_days integer default 30,
  p_locked_discount_pct integer default 0,
  p_note text default null
)
returns public.subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_uid uuid := auth.uid();
  v_is_admin boolean := coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true';
  v_sub public.subscriptions;
  v_prev_tier text;
  v_base_start timestamptz;
  v_period_end timestamptz;
  v_grace_end timestamptz;
  v_target_role text;
begin
  if not v_is_admin then
    raise exception 'forbidden';
  end if;

  if not private.is_admin_mfa_satisfied() then
    raise exception 'mfa_aal2_required';
  end if;

  if p_plan_tier not in ('barber_free','barber_pro','barber_store','shop_essential','shop_pro','shop_multi') then
    raise exception 'invalid_plan_tier';
  end if;

  if p_billing_cycle not in ('monthly', 'annual') then
    raise exception 'invalid_billing_cycle';
  end if;

  if p_days < 1 or p_days > 730 then
    raise exception 'invalid_days';
  end if;

  if p_locked_discount_pct < 0 or p_locked_discount_pct > 90 then
    raise exception 'invalid_discount';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = p_user_id
  for update;

  v_prev_tier := v_sub.plan_tier;
  v_base_start := greatest(now(), coalesce(v_sub.current_period_end, now()));
  v_period_end := v_base_start + make_interval(days => p_days);
  v_grace_end := v_period_end + interval '3 days';

  perform set_config('pontejevi.subscription_rpc', '1', true);

  insert into public.subscriptions (
    user_id,
    plan_tier,
    billing_cycle,
    status,
    provider,
    price_usd_cents,
    locked_discount_pct,
    promo_locked_at,
    current_period_start,
    current_period_end,
    grace_ends_at,
    updated_by,
    updated_at
  )
  values (
    p_user_id,
    p_plan_tier,
    p_billing_cycle,
    'active',
    'admin_comp',
    0,
    p_locked_discount_pct,
    case when p_locked_discount_pct > 0 then now() else null end,
    now(),
    v_period_end,
    v_grace_end,
    v_admin_uid,
    now()
  )
  on conflict (user_id) do update set
    plan_tier = excluded.plan_tier,
    billing_cycle = excluded.billing_cycle,
    status = 'active',
    provider = 'admin_comp',
    locked_discount_pct = excluded.locked_discount_pct,
    promo_locked_at = case
      when excluded.locked_discount_pct > 0 then coalesce(public.subscriptions.promo_locked_at, now())
      else null
    end,
    promo_lost_at = case when excluded.locked_discount_pct > 0 then null else public.subscriptions.promo_lost_at end,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    grace_ends_at = excluded.grace_ends_at,
    updated_by = v_admin_uid,
    updated_at = now()
  returning * into v_sub;

  v_target_role := case
    when p_plan_tier like 'shop_%' then 'shop_owner'
    else 'barber'
  end;

  update public.profiles
  set plan_tier = p_plan_tier,
      role = v_target_role,
      updated_at = now()
  where id = p_user_id;

  update public.barbers
  set plan_tier = p_plan_tier,
      updated_at = now()
  where owner_id = p_user_id;

  update public.shops
  set is_open = true,
      updated_at = now()
  where owner_id = p_user_id;

  insert into public.subscription_events (
    user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
  ) values (
    p_user_id, v_sub.id, 'admin_comp_granted', v_prev_tier, p_plan_tier,
    jsonb_build_object(
      'days', p_days,
      'locked_discount_pct', p_locked_discount_pct,
      'note', coalesce(p_note, '')
    ),
    v_admin_uid
  );

  return v_sub;
end;
$$;

revoke execute on function public.admin_grant_subscription(uuid, text, text, integer, integer, text) from public, anon;
grant execute on function public.admin_grant_subscription(uuid, text, text, integer, integer, text) to authenticated;

create or replace function public.admin_list_subscriptions()
returns table (
  id uuid,
  user_id uuid,
  owner_name text,
  owner_email text,
  owner_phone text,
  owner_role text,
  plan_tier text,
  billing_cycle text,
  status text,
  provider text,
  price_usd_cents integer,
  locked_discount_pct integer,
  promo_locked_at timestamptz,
  promo_lost_at timestamptz,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  trial_used_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_admin boolean := coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true';
begin
  if not v_is_admin then
    raise exception 'forbidden';
  end if;

  if not private.is_admin_mfa_satisfied() then
    raise exception 'mfa_aal2_required';
  end if;

  return query
  select
    s.id,
    s.user_id,
    p.full_name as owner_name,
    p.email as owner_email,
    p.phone as owner_phone,
    p.role as owner_role,
    s.plan_tier,
    s.billing_cycle,
    s.status,
    s.provider,
    s.price_usd_cents,
    s.locked_discount_pct,
    s.promo_locked_at,
    s.promo_lost_at,
    s.trial_started_at,
    s.trial_ends_at,
    s.trial_used_at,
    s.current_period_start,
    s.current_period_end,
    s.grace_ends_at,
    s.updated_at
  from public.subscriptions s
  join public.profiles p on p.id = s.user_id
  order by
    case s.status
      when 'grace_period' then 1
      when 'expired' then 2
      when 'trialing' then 3
      when 'active' then 4
      else 5
    end,
    coalesce(s.current_period_end, s.trial_ends_at, s.updated_at) asc;
end;
$$;

revoke execute on function public.admin_list_subscriptions() from public, anon;
grant execute on function public.admin_list_subscriptions() to authenticated;

-- ---------------------------------------------------------------------------
-- Super-Admin billing write RLS policies aligned with MFA assurance check
-- ---------------------------------------------------------------------------

drop policy if exists platform_billing_settings_update_admin on public.platform_billing_settings;
create policy platform_billing_settings_update_admin on public.platform_billing_settings
  for update to authenticated
  using (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  )
  with check (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );

drop policy if exists platform_bank_accounts_insert_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_insert_admin on public.platform_bank_accounts
  for insert to authenticated
  with check (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );

drop policy if exists platform_bank_accounts_update_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_update_admin on public.platform_bank_accounts
  for update to authenticated
  using (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  )
  with check (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );

drop policy if exists platform_bank_accounts_delete_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_delete_admin on public.platform_bank_accounts
  for delete to authenticated
  using (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );

drop policy if exists subscription_payments_update_admin on public.subscription_payments;
create policy subscription_payments_update_admin on public.subscription_payments
  for update to authenticated
  using (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  )
  with check (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );

drop policy if exists subscription_payments_delete_admin on public.subscription_payments;
create policy subscription_payments_delete_admin on public.subscription_payments
  for delete to authenticated
  using (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    and (select private.is_admin_mfa_satisfied())
  );
