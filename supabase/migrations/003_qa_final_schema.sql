-- Ponte Jevi - Migration 003 (QA Final Schema & Post-Quantum Ready RLS)
-- Adds: chair_count, schedule_overrides, monthly_savings_target_pct,
-- normalized duplicate-shop unique index, shop_bank_accounts (strict RLS),
-- soft-delete deleted_at on barbers & services, checkout payment metadata,
-- daily_cash_closes, private reference-images & payment-receipts buckets,
-- and Realtime publication for barbers & shops.

-- ---------------------------------------------------------------------------
-- 1. Extend shops (QA-20 duplicate protection, QA-21 chairs, QA-13 savings)
-- ---------------------------------------------------------------------------

alter table public.shops
  add column if not exists chair_count integer not null default 4
    check (chair_count between 1 and 30);

alter table public.shops
  add column if not exists schedule_overrides jsonb not null default '[]'::jsonb;

alter table public.shops
  add column if not exists monthly_savings_target_pct integer not null default 20
    check (monthly_savings_target_pct between 0 and 80);

create unique index if not exists idx_shops_owner_name_unique
  on public.shops (owner_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------
-- 2. Dedicated bank accounts table (QA-23) — never exposed anonymously
-- ---------------------------------------------------------------------------

create table if not exists public.shop_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete cascade,
  bank_name text not null check (char_length(btrim(bank_name)) > 0),
  account_type text not null default 'Ahorro',
  account_number text not null check (char_length(btrim(account_number)) > 0),
  holder_name text not null check (char_length(btrim(holder_name)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_shop_bank_accounts_shop_id
  on public.shop_bank_accounts (shop_id);

create index if not exists idx_shop_bank_accounts_owner_id
  on public.shop_bank_accounts (owner_id);

alter table public.shop_bank_accounts enable row level security;
grant select, insert, update, delete on public.shop_bank_accounts to authenticated;

drop policy if exists shop_bank_accounts_select_scoped on public.shop_bank_accounts;
create policy shop_bank_accounts_select_scoped on public.shop_bank_accounts
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.appointments a
      where a.shop_id = shop_bank_accounts.shop_id
        and a.client_id = (select auth.uid())
        and a.status in ('pending', 'confirmed', 'called', 'in_service')
    )
  );

drop policy if exists shop_bank_accounts_insert_own on public.shop_bank_accounts;
create policy shop_bank_accounts_insert_own on public.shop_bank_accounts
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists shop_bank_accounts_update_own on public.shop_bank_accounts;
create policy shop_bank_accounts_update_own on public.shop_bank_accounts
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists shop_bank_accounts_delete_own on public.shop_bank_accounts;
create policy shop_bank_accounts_delete_own on public.shop_bank_accounts
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 3. Soft-delete trash & recovery for barbers and services (QA-17, QA-19)
-- ---------------------------------------------------------------------------

alter table public.barbers
  add column if not exists deleted_at timestamptz;

alter table public.services
  add column if not exists deleted_at timestamptz;

create index if not exists idx_barbers_active_shop
  on public.barbers (shop_id)
  where deleted_at is null;

create index if not exists idx_services_active_barber
  on public.services (barber_id, active)
  where deleted_at is null;

-- Update barber limit trigger to ignore soft-deleted barbers
create or replace function public.enforce_free_plan_barber_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_plan text;
  v_count integer;
  v_limit integer;
begin
  select p.plan_tier into v_plan
  from public.profiles p
  where p.id = new.owner_id;

  v_limit := case v_plan
    when 'barber_free' then 1
    when 'barber_pro' then 1
    when 'barber_store' then 1
    when 'shop_essential' then 5
    when 'shop_pro' then 15
    else null
  end;

  if v_limit is not null then
    select count(*) into v_count
    from public.barbers b
    where b.owner_id = new.owner_id
      and b.deleted_at is null
      and b.id <> new.id;

    if v_count >= v_limit then
      raise exception 'Tu plan permite máximo % barbero(s).', v_limit
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

-- Update service limit trigger to ignore soft-deleted services
create or replace function public.enforce_free_plan_service_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_plan text;
  v_count integer;
begin
  if not new.active or new.deleted_at is not null then
    return new;
  end if;

  select p.plan_tier into v_plan
  from public.profiles p
  where p.id = new.owner_id;

  if v_plan = 'barber_free' then
    select count(*) into v_count
    from public.services s
    where s.barber_id = new.barber_id
      and s.active = true
      and s.deleted_at is null
      and s.id <> new.id;

    if v_count >= 6 then
      raise exception 'El plan Barbero Gratis permite máximo 6 cortes o servicios activos.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Checkout payment metadata on appointments (QA-23)
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column if not exists payment_method text
    check (payment_method is null or payment_method in ('cash', 'transfer', 'card'));

alter table public.appointments
  add column if not exists tip_dop integer not null default 0
    check (tip_dop >= 0);

alter table public.appointments
  add column if not exists payment_reference text;

alter table public.appointments
  add column if not exists payment_card_last4 text
    check (payment_card_last4 is null or payment_card_last4 ~ '^[0-9]{4}$');

alter table public.appointments
  add column if not exists cash_received_dop integer
    check (cash_received_dop is null or cash_received_dop >= 0);

alter table public.appointments
  add column if not exists cash_change_dop integer
    check (cash_change_dop is null or cash_change_dop >= 0);

alter table public.appointments
  add column if not exists payment_receipt_image text;

-- ---------------------------------------------------------------------------
-- 5. Daily cash reconciliation ledger (QA-15)
-- ---------------------------------------------------------------------------

create table if not exists public.daily_cash_closes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete set null,
  close_date date not null,
  expected_cash_dop integer not null default 0,
  counted_cash_dop integer not null default 0,
  difference_dop integer not null default 0,
  note text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_daily_cash_closes_owner_date
  on public.daily_cash_closes (owner_id, close_date desc);

alter table public.daily_cash_closes enable row level security;
grant select, insert, update, delete on public.daily_cash_closes to authenticated;

drop policy if exists daily_cash_closes_select_own on public.daily_cash_closes;
create policy daily_cash_closes_select_own on public.daily_cash_closes
  for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists daily_cash_closes_insert_own on public.daily_cash_closes;
create policy daily_cash_closes_insert_own on public.daily_cash_closes
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists daily_cash_closes_update_own on public.daily_cash_closes;
create policy daily_cash_closes_update_own on public.daily_cash_closes
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists daily_cash_closes_delete_own on public.daily_cash_closes;
create policy daily_cash_closes_delete_own on public.daily_cash_closes
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 6. Private Storage buckets: reference-images & payment-receipts
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('reference-images', 'reference-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('payment-receipts', 'payment-receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists reference_images_select_own on storage.objects;
create policy reference_images_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists reference_images_insert_own on storage.objects;
create policy reference_images_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists reference_images_update_own on storage.objects;
create policy reference_images_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists reference_images_delete_own on storage.objects;
create policy reference_images_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists payment_receipts_select_own on storage.objects;
create policy payment_receipts_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists payment_receipts_insert_own on storage.objects;
create policy payment_receipts_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists payment_receipts_update_own on storage.objects;
create policy payment_receipts_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists payment_receipts_delete_own on storage.objects;
create policy payment_receipts_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- 7. Realtime publication (idempotent)
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.barbers;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.shops;
exception when duplicate_object then null;
end $$;
