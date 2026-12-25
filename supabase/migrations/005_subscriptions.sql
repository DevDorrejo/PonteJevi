-- Ponte Jevi - Migration 005 (Subscriptions, USD Pricing, Founding 50% Promo & Hard Paywall)
-- Adds: platform_billing_settings (singleton), platform_bank_accounts,
-- subscriptions, subscription_payments, subscription_events,
-- anti-spoofing plan_tier triggers on profiles/barbers,
-- 5 SECURITY DEFINER scoped RPCs, private subscription-receipts bucket,
-- and Realtime publication.

-- ---------------------------------------------------------------------------
-- 1. Platform billing settings (singleton id = 1)
-- ---------------------------------------------------------------------------

create table if not exists public.platform_billing_settings (
  id integer primary key default 1 check (id = 1),
  promo_enabled boolean not null default true,
  promo_name text not null default 'Oferta Fundadores · 50% permanente',
  promo_discount_pct integer not null default 50 check (promo_discount_pct between 0 and 90),
  promo_ends_at timestamptz,
  promo_max_slots integer check (promo_max_slots is null or promo_max_slots > 0),
  promo_claimed_count integer not null default 0 check (promo_claimed_count >= 0),
  usd_to_dop_rate numeric(8,2) not null default 60.00 check (usd_to_dop_rate > 0),
  updated_at timestamptz not null default now()
);

insert into public.platform_billing_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.platform_billing_settings enable row level security;
grant select, update on public.platform_billing_settings to authenticated;

drop policy if exists platform_billing_settings_select_auth on public.platform_billing_settings;
create policy platform_billing_settings_select_auth on public.platform_billing_settings
  for select to authenticated
  using (true);

drop policy if exists platform_billing_settings_update_admin on public.platform_billing_settings;
create policy platform_billing_settings_update_admin on public.platform_billing_settings
  for update to authenticated
  using (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true')
  with check (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

-- ---------------------------------------------------------------------------
-- 2. Ponte Jevi receiving RD bank accounts
-- ---------------------------------------------------------------------------

create table if not exists public.platform_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  bank_name text not null check (char_length(btrim(bank_name)) > 0),
  account_type text not null default 'Ahorro',
  account_number text not null check (char_length(btrim(account_number)) > 0),
  holder_name text not null check (char_length(btrim(holder_name)) > 0),
  tax_id text,
  whatsapp_number text,
  currency text not null default 'DOP' check (currency in ('DOP', 'USD')),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.platform_bank_accounts enable row level security;
grant select, insert, update, delete on public.platform_bank_accounts to authenticated;

drop policy if exists platform_bank_accounts_select_scoped on public.platform_bank_accounts;
create policy platform_bank_accounts_select_scoped on public.platform_bank_accounts
  for select to authenticated
  using (
    active = true
    or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
  );

drop policy if exists platform_bank_accounts_insert_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_insert_admin on public.platform_bank_accounts
  for insert to authenticated
  with check (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

drop policy if exists platform_bank_accounts_update_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_update_admin on public.platform_bank_accounts
  for update to authenticated
  using (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true')
  with check (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

drop policy if exists platform_bank_accounts_delete_admin on public.platform_bank_accounts;
create policy platform_bank_accounts_delete_admin on public.platform_bank_accounts
  for delete to authenticated
  using (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

-- ---------------------------------------------------------------------------
-- 3. Subscriptions (1 row per business owner)
-- ---------------------------------------------------------------------------

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references public.profiles (id) on delete cascade,
  plan_tier text not null default 'barber_free'
    check (plan_tier in (
      'barber_free', 'barber_pro', 'barber_store',
      'shop_essential', 'shop_pro', 'shop_multi'
    )),
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'annual')),
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'grace_period', 'expired', 'canceled')),
  provider text not null default 'trial'
    check (provider in ('trial', 'bank_transfer', 'stripe', 'google_play', 'apple_iap', 'admin_comp')),
  price_usd_cents integer not null default 0 check (price_usd_cents >= 0),
  locked_discount_pct integer not null default 0 check (locked_discount_pct between 0 and 90),
  promo_locked_at timestamptz,
  promo_lost_at timestamptz,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  trial_used_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  external_subscription_id text,
  external_customer_id text,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_status
  on public.subscriptions (status);

create index if not exists idx_subscriptions_updated_by
  on public.subscriptions (updated_by);

alter table public.subscriptions enable row level security;
grant select on public.subscriptions to authenticated;

drop policy if exists subscriptions_select_scoped on public.subscriptions;
create policy subscriptions_select_scoped on public.subscriptions
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
  );

-- ---------------------------------------------------------------------------
-- 4. Subscription payments (transfer receipts & invoices)
-- ---------------------------------------------------------------------------

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  requested_plan_tier text not null
    check (requested_plan_tier in (
      'barber_pro', 'barber_store',
      'shop_essential', 'shop_pro', 'shop_multi'
    )),
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'annual')),
  amount_usd_cents integer not null check (amount_usd_cents >= 0),
  amount_dop_reference integer not null default 0 check (amount_dop_reference >= 0),
  exchange_rate_used numeric(8,2) not null default 60.00 check (exchange_rate_used > 0),
  discount_pct_applied integer not null default 0 check (discount_pct_applied between 0 and 90),
  provider text not null default 'bank_transfer'
    check (provider in ('bank_transfer', 'stripe', 'google_play', 'apple_iap', 'admin_comp')),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'rejected', 'refunded', 'void')),
  bank_name text,
  reference_code text,
  receipt_path text,
  payer_note text,
  review_note text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  external_payment_id text,
  created_at timestamptz not null default now()
);

create index if not exists idx_sub_payments_user_created
  on public.subscription_payments (user_id, created_at desc);

create index if not exists idx_sub_payments_status_created
  on public.subscription_payments (status, created_at desc);

create index if not exists idx_sub_payments_subscription_id
  on public.subscription_payments (subscription_id);

create index if not exists idx_sub_payments_reviewed_by
  on public.subscription_payments (reviewed_by);

alter table public.subscription_payments enable row level security;
grant select, insert, update, delete on public.subscription_payments to authenticated;

drop policy if exists subscription_payments_select_scoped on public.subscription_payments;
create policy subscription_payments_select_scoped on public.subscription_payments
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
  );

drop policy if exists subscription_payments_insert_own on public.subscription_payments;
create policy subscription_payments_insert_own on public.subscription_payments
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending_review'
    and provider = 'bank_transfer'
  );

drop policy if exists subscription_payments_update_admin on public.subscription_payments;
create policy subscription_payments_update_admin on public.subscription_payments
  for update to authenticated
  using (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true')
  with check (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

drop policy if exists subscription_payments_delete_admin on public.subscription_payments;
create policy subscription_payments_delete_admin on public.subscription_payments
  for delete to authenticated
  using (coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true');

-- ---------------------------------------------------------------------------
-- 5. Subscription audit events (append-only)
-- ---------------------------------------------------------------------------

create table if not exists public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  event_type text not null,
  from_tier text,
  to_tier text,
  metadata jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sub_events_user_created
  on public.subscription_events (user_id, created_at desc);

create index if not exists idx_sub_events_subscription_id
  on public.subscription_events (subscription_id);

create index if not exists idx_sub_events_actor_id
  on public.subscription_events (actor_id);

alter table public.subscription_events enable row level security;
grant select on public.subscription_events to authenticated;

drop policy if exists subscription_events_select_scoped on public.subscription_events;
create policy subscription_events_select_scoped on public.subscription_events
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
  );

-- ---------------------------------------------------------------------------
-- 6. Anti-spoofing plan_tier triggers on profiles and barbers
-- ---------------------------------------------------------------------------

create or replace function public.guard_profile_plan_tier()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_trusted boolean;
begin
  v_trusted := (
    coalesce(current_setting('pontejevi.subscription_rpc', true), '') = '1'
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true'
    or current_user in ('postgres', 'service_role', 'supabase_admin')
  );

  if v_trusted then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.plan_tier <> 'barber_free' then
      new.plan_tier := 'barber_free';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.plan_tier <> old.plan_tier and new.plan_tier <> 'barber_free' then
    new.plan_tier := old.plan_tier;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_plan_tier on public.profiles;
create trigger trg_guard_profile_plan_tier
  before insert or update on public.profiles
  for each row execute function public.guard_profile_plan_tier();

create or replace function public.guard_barber_plan_tier()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_trusted boolean;
begin
  v_trusted := (
    coalesce(current_setting('pontejevi.subscription_rpc', true), '') = '1'
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'is_super_admin', 'false') = 'true'
    or current_user in ('postgres', 'service_role', 'supabase_admin')
  );

  if v_trusted then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.plan_tier <> 'barber_free' then
      new.plan_tier := 'barber_free';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.plan_tier <> old.plan_tier and new.plan_tier <> 'barber_free' then
    new.plan_tier := old.plan_tier;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_barber_plan_tier on public.barbers;
create trigger trg_guard_barber_plan_tier
  before insert or update on public.barbers
  for each row execute function public.guard_barber_plan_tier();

-- ---------------------------------------------------------------------------
-- 7. Five scoped SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------

-- 7.1 Start 30-day starter trial (once per user)
create or replace function public.start_free_month_trial(
  p_plan_tier text default 'barber_free'
)
returns public.subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sub public.subscriptions;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  if p_plan_tier not in ('barber_free', 'shop_essential') then
    raise exception 'invalid_trial_tier';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = v_uid;

  if found and v_sub.trial_used_at is not null then
    return v_sub;
  end if;

  perform set_config('pontejevi.subscription_rpc', '1', true);

  insert into public.subscriptions (
    user_id,
    plan_tier,
    billing_cycle,
    status,
    provider,
    price_usd_cents,
    locked_discount_pct,
    trial_started_at,
    trial_ends_at,
    trial_used_at,
    current_period_start,
    current_period_end,
    grace_ends_at,
    updated_by,
    updated_at
  )
  values (
    v_uid,
    p_plan_tier,
    'monthly',
    'trialing',
    'trial',
    0,
    0,
    now(),
    now() + interval '30 days',
    now(),
    now(),
    now() + interval '30 days',
    now() + interval '33 days',
    v_uid,
    now()
  )
  on conflict (user_id) do update set
    plan_tier = excluded.plan_tier,
    status = 'trialing',
    provider = 'trial',
    price_usd_cents = 0,
    trial_started_at = excluded.trial_started_at,
    trial_ends_at = excluded.trial_ends_at,
    trial_used_at = excluded.trial_used_at,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    grace_ends_at = excluded.grace_ends_at,
    updated_by = v_uid,
    updated_at = now()
  returning * into v_sub;

  update public.profiles
  set plan_tier = p_plan_tier,
      updated_at = now()
  where id = v_uid;

  update public.barbers
  set plan_tier = p_plan_tier,
      updated_at = now()
  where owner_id = v_uid;

  insert into public.subscription_events (
    user_id,
    subscription_id,
    event_type,
    from_tier,
    to_tier,
    metadata,
    actor_id
  )
  values (
    v_uid,
    v_sub.id,
    'trial_started',
    null,
    p_plan_tier,
    jsonb_build_object('trial_days', 30, 'grace_days', 3),
    v_uid
  );

  return v_sub;
end;
$$;

revoke execute on function public.start_free_month_trial(text) from public, anon;
grant execute on function public.start_free_month_trial(text) to authenticated;

-- 7.2 Reconcile current user's subscription state (grace & expiration)
create or replace function public.sync_my_subscription_state()
returns public.subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sub public.subscriptions;
  v_end timestamptz;
  v_grace timestamptz;
  v_prev_tier text;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = v_uid
  for update;

  if not found then
    return null;
  end if;

  v_prev_tier := v_sub.plan_tier;

  if v_sub.status in ('trialing', 'active') then
    v_end := case
      when v_sub.status = 'trialing' then coalesce(v_sub.trial_ends_at, v_sub.current_period_end)
      else v_sub.current_period_end
    end;

    if v_end is not null and now() > v_end then
      v_grace := coalesce(v_sub.grace_ends_at, v_end + interval '3 days');

      if now() <= v_grace then
        update public.subscriptions
        set status = 'grace_period',
            grace_ends_at = v_grace,
            updated_at = now()
        where id = v_sub.id
        returning * into v_sub;

        insert into public.subscription_events (
          user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
        ) values (
          v_uid, v_sub.id, 'entered_grace_period', v_prev_tier, v_sub.plan_tier,
          jsonb_build_object('grace_ends_at', v_grace), v_uid
        );
      else
        perform set_config('pontejevi.subscription_rpc', '1', true);

        update public.subscriptions
        set status = 'expired',
            grace_ends_at = v_grace,
            promo_lost_at = case when locked_discount_pct > 0 then now() else promo_lost_at end,
            locked_discount_pct = 0,
            updated_at = now()
        where id = v_sub.id
        returning * into v_sub;

        update public.shops
        set is_open = false,
            updated_at = now()
        where owner_id = v_uid;

        insert into public.subscription_events (
          user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
        ) values (
          v_uid, v_sub.id, 'expired', v_prev_tier, v_sub.plan_tier,
          jsonb_build_object('reason', 'past_grace_period'), v_uid
        );
      end if;
    end if;

  elsif v_sub.status = 'grace_period' then
    if v_sub.grace_ends_at is not null and now() > v_sub.grace_ends_at then
      perform set_config('pontejevi.subscription_rpc', '1', true);

      update public.subscriptions
      set status = 'expired',
          promo_lost_at = case when locked_discount_pct > 0 then now() else promo_lost_at end,
          locked_discount_pct = 0,
          updated_at = now()
      where id = v_sub.id
      returning * into v_sub;

      update public.shops
      set is_open = false,
          updated_at = now()
      where owner_id = v_uid;

      insert into public.subscription_events (
        user_id, subscription_id, event_type, from_tier, to_tier, metadata, actor_id
      ) values (
        v_uid, v_sub.id, 'expired', v_prev_tier, v_sub.plan_tier,
        jsonb_build_object('reason', 'grace_ended'), v_uid
      );
    end if;
  end if;

  return v_sub;
end;
$$;

revoke execute on function public.sync_my_subscription_state() from public, anon;
grant execute on function public.sync_my_subscription_state() to authenticated;

-- 7.3 Super-Admin approve/reject bank transfer payment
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

-- 7.4 Super-Admin grant / extend comp subscription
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

-- 7.5 Super-Admin list subscriptions joined with owner profile summary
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
-- 8. Private Storage bucket: subscription-receipts
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('subscription-receipts', 'subscription-receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists sub_receipts_select_scoped on storage.objects;
create policy sub_receipts_select_scoped on storage.objects
  for select to authenticated
  using (
    bucket_id = 'subscription-receipts'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or coalesce((select auth.jwt() -> 'app_metadata' ->> 'is_super_admin'), 'false') = 'true'
    )
  );

drop policy if exists sub_receipts_insert_own on storage.objects;
create policy sub_receipts_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists sub_receipts_update_own on storage.objects;
create policy sub_receipts_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists sub_receipts_delete_own on storage.objects;
create policy sub_receipts_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- 9. Realtime publication (idempotent)
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.subscriptions;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.subscription_payments;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.platform_billing_settings;
exception when duplicate_object then null;
end $$;
