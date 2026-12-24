-- Ponte Jevi RD - Migration 002
-- Adds: 6-tier multi-plan entitlements, shop GPS geofence & photo gallery,
-- private Client DB with loyalty stamps, Store categories & products,
-- barber commissions, shop expenses & net profit, and shop-images Storage bucket.

-- ---------------------------------------------------------------------------
-- 1. Migrate profiles & barbers plan_tier to 6-tier ladder
-- ---------------------------------------------------------------------------

alter table public.profiles drop constraint if exists profiles_plan_tier_check;
update public.profiles set plan_tier = 'barber_free' where plan_tier = 'free';
update public.profiles set plan_tier = 'shop_pro' where plan_tier = 'barbershop';
alter table public.profiles
  add constraint profiles_plan_tier_check
    check (plan_tier in (
      'barber_free', 'barber_pro', 'barber_store',
      'shop_essential', 'shop_pro', 'shop_multi'
    ));
alter table public.profiles alter column plan_tier set default 'barber_free';

alter table public.profiles
  add column if not exists client_geofence_alert_meters integer not null default 250
    check (client_geofence_alert_meters between 50 and 1000);

alter table public.profiles
  add column if not exists home_latitude double precision,
  add column if not exists home_longitude double precision,
  add column if not exists home_address text;

alter table public.barbers drop constraint if exists barbers_plan_tier_check;
update public.barbers set plan_tier = 'barber_free' where plan_tier = 'free';
update public.barbers set plan_tier = 'shop_pro' where plan_tier = 'barbershop';
alter table public.barbers
  add constraint barbers_plan_tier_check
    check (plan_tier in (
      'barber_free', 'barber_pro', 'barber_store',
      'shop_essential', 'shop_pro', 'shop_multi'
    ));
alter table public.barbers alter column plan_tier set default 'barber_free';

alter table public.barbers
  add column if not exists commission_pct integer not null default 60
    check (commission_pct between 0 and 100);

-- ---------------------------------------------------------------------------
-- 2. Extend shops with photo gallery & configurable geofence alert distance
-- ---------------------------------------------------------------------------

alter table public.shops
  add column if not exists photos text[] not null default '{}';

alter table public.shops
  add column if not exists geofence_radius_meters integer not null default 250
    check (geofence_radius_meters between 50 and 1000);

-- ---------------------------------------------------------------------------
-- 3. New tables: shop_clients, product_categories, products, shop_expenses
-- ---------------------------------------------------------------------------

create table if not exists public.shop_clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  linked_profile_id uuid references public.profiles (id) on delete set null,
  name text not null check (char_length(btrim(name)) > 0),
  phone text,
  preferred_cut text default '',
  notes text default '',
  visit_count integer not null default 0 check (visit_count >= 0),
  loyalty_stamps integer not null default 0 check (loyalty_stamps >= 0 and loyalty_stamps <= 9),
  total_spent_dop integer not null default 0 check (total_spent_dop >= 0),
  last_visit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete cascade,
  name text not null check (char_length(btrim(name)) > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete cascade,
  category_id uuid references public.product_categories (id) on delete set null,
  name text not null check (char_length(btrim(name)) > 0),
  price_dop integer not null check (price_dop >= 0),
  stock_qty integer not null default 0 check (stock_qty >= 0),
  low_stock_threshold integer not null default 3 check (low_stock_threshold >= 0),
  image_url text,
  photos text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shop_expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete cascade,
  category text not null default 'Operación',
  description text not null check (char_length(btrim(description)) > 0),
  amount_dop integer not null check (amount_dop >= 0),
  incurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.appointments
  add column if not exists shop_client_id uuid
    references public.shop_clients (id) on delete set null;

alter table public.appointments
  add column if not exists product_items jsonb not null default '[]'::jsonb;

alter table public.appointments
  add column if not exists products_total_dop integer not null default 0
    check (products_total_dop >= 0);

alter table public.appointments
  add column if not exists loyalty_reward_applied boolean not null default false;

-- ---------------------------------------------------------------------------
-- 4. Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_shop_clients_owner_name
  on public.shop_clients (owner_id, lower(name));

create index if not exists idx_shop_clients_owner_phone
  on public.shop_clients (owner_id, phone);

create index if not exists idx_product_categories_owner
  on public.product_categories (owner_id, sort_order);

create index if not exists idx_products_owner_cat_active
  on public.products (owner_id, category_id, active);

create index if not exists idx_shop_expenses_owner_incurred
  on public.shop_expenses (owner_id, incurred_at desc);

-- ---------------------------------------------------------------------------
-- 5. Updated-at triggers
-- ---------------------------------------------------------------------------

drop trigger if exists trg_shop_clients_updated_at on public.shop_clients;
create trigger trg_shop_clients_updated_at
  before update on public.shop_clients
  for each row execute function public.set_updated_at();

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. Multi-tier entitlement triggers (SECURITY INVOKER, empty search_path)
-- ---------------------------------------------------------------------------

create or replace function public.enforce_free_plan_shop_limit()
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
    when 'shop_essential' then 1
    when 'shop_pro' then 3
    else null
  end;

  if v_limit is not null then
    select count(*) into v_count
    from public.shops s
    where s.owner_id = new.owner_id
      and s.id <> new.id;

    if v_count >= v_limit then
      raise exception 'Tu plan permite máximo % local(es).', v_limit
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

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
      and b.id <> new.id;

    if v_count >= v_limit then
      raise exception 'Tu plan permite máximo % barbero(s).', v_limit
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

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
  if not new.active then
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
      and s.id <> new.id;

    if v_count >= 6 then
      raise exception 'El plan Barbero Gratis permite máximo 6 cortes o servicios activos.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_client_db_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_plan text;
  v_count integer;
begin
  select p.plan_tier into v_plan
  from public.profiles p
  where p.id = new.owner_id;

  if v_plan = 'barber_free' then
    select count(*) into v_count
    from public.shop_clients c
    where c.owner_id = new.owner_id
      and c.id <> new.id;

    if v_count >= 25 then
      raise exception 'El plan Barbero Gratis permite hasta 25 clientes registrados.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_shop_clients_limit on public.shop_clients;
create trigger trg_shop_clients_limit
  before insert on public.shop_clients
  for each row execute function public.enforce_client_db_limit();

create or replace function public.enforce_store_entitlement()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_plan text;
begin
  select p.plan_tier into v_plan
  from public.profiles p
  where p.id = new.owner_id;

  if v_plan not in ('barber_store', 'shop_pro', 'shop_multi') then
    raise exception 'La tienda de productos y gastos requiere Barbero Tienda, Barbería Pro o Multi-Local.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_products_entitlement on public.products;
create trigger trg_products_entitlement
  before insert on public.products
  for each row execute function public.enforce_store_entitlement();

drop trigger if exists trg_shop_expenses_entitlement on public.shop_expenses;
create trigger trg_shop_expenses_entitlement
  before insert on public.shop_expenses
  for each row execute function public.enforce_store_entitlement();

-- ---------------------------------------------------------------------------
-- 7. Row Level Security & explicit grants
-- ---------------------------------------------------------------------------

alter table public.shop_clients enable row level security;
alter table public.product_categories enable row level security;
alter table public.products enable row level security;
alter table public.shop_expenses enable row level security;

grant select, insert, update, delete on public.shop_clients to authenticated;
grant select, insert, update, delete on public.product_categories to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.shop_expenses to authenticated;
grant select on public.product_categories, public.products to anon;

-- shop_clients (private to owner)
create policy shop_clients_select_own on public.shop_clients
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy shop_clients_insert_own on public.shop_clients
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy shop_clients_update_own on public.shop_clients
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy shop_clients_delete_own on public.shop_clients
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- product_categories (public read for storefront, owner write)
create policy product_categories_select_public on public.product_categories
  for select to anon, authenticated
  using (true);

create policy product_categories_insert_own on public.product_categories
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy product_categories_update_own on public.product_categories
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy product_categories_delete_own on public.product_categories
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- products (public read for storefront, owner write)
create policy products_select_public on public.products
  for select to anon, authenticated
  using (true);

create policy products_insert_own on public.products
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy products_update_own on public.products
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy products_delete_own on public.products
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- shop_expenses (private to owner)
create policy shop_expenses_select_own on public.shop_expenses
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy shop_expenses_insert_own on public.shop_expenses
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy shop_expenses_update_own on public.shop_expenses
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy shop_expenses_delete_own on public.shop_expenses
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 8. Storage bucket: shop-images (public read, owner-scoped CRUD for upsert)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'shop-images',
  'shop-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

create policy shop_images_select_public on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'shop-images');

create policy shop_images_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy shop_images_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy shop_images_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
