-- Ponte Jevi RD - Initial Hardened Schema
-- Covers: profiles (with trusted barber preference), shops, barbers,
-- services (with 6-active free plan cap), appointments (queue + walk-ins + live ETA),
-- appointment_messages (realtime schedule chat), and cut-images Storage bucket.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Core tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text unique,
  full_name text not null,
  phone text,
  avatar_initials text not null default 'PJ',
  preferred_cut_note text default '',
  role text not null default 'client'
    check (role in ('client', 'barber', 'shop_owner')),
  plan_tier text not null default 'free'
    check (plan_tier in ('free', 'barbershop')),
  open_trusted_catalog_first boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  district text not null default 'Santo Domingo',
  address text not null default '',
  working_hours text not null default 'Lun - Sáb · 9:00 AM - 7:30 PM',
  latitude double precision not null default 18.4721,
  longitude double precision not null default -69.9396,
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.barbers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  profile_id uuid references public.profiles (id) on delete set null,
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null,
  specialty text not null default 'Cortes y barba',
  chair_label text not null default 'Silla #1',
  initials text not null default 'PJ',
  rating numeric(2,1) not null default 5.0 check (rating >= 0 and rating <= 5),
  review_count integer not null default 0 check (review_count >= 0),
  working_hours text not null default 'Lun - Sáb · 9:00 AM - 7:30 PM',
  is_available boolean not null default true,
  plan_tier text not null default 'free'
    check (plan_tier in ('free', 'barbershop')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists trusted_barber_id uuid
    references public.barbers (id) on delete set null;

create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete cascade,
  barber_id uuid not null references public.barbers (id) on delete cascade,
  name text not null,
  category text not null default 'Corte',
  duration_minutes integer not null check (duration_minutes >= 5 and duration_minutes <= 240),
  price_dop integer not null check (price_dop >= 0),
  preset_key text,
  image_url text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.profiles (id) on delete set null,
  client_name text not null,
  client_phone text,
  shop_id uuid references public.shops (id) on delete set null,
  barber_id uuid not null references public.barbers (id) on delete cascade,
  service_id uuid references public.services (id) on delete set null,
  service_name text not null,
  price_dop integer not null check (price_dop >= 0),
  duration_minutes integer not null check (duration_minutes >= 5 and duration_minutes <= 240),
  chair_code text not null default 'Silla #1',
  scheduled_at timestamptz not null default now(),
  queue_order integer not null default 0,
  is_walk_in boolean not null default false,
  status text not null default 'confirmed'
    check (status in ('pending', 'confirmed', 'called', 'in_service', 'completed', 'cancelled', 'no_show')),
  notes text default '',
  reference_image text,
  called_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  client_eta_minutes integer check (client_eta_minutes is null or client_eta_minutes >= 0),
  client_distance_meters integer check (client_distance_meters is null or client_distance_meters >= 0),
  client_share_eta boolean not null default false,
  client_eta_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.appointment_messages (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  sender_id uuid references public.profiles (id) on delete set null,
  sender_name text not null,
  sender_role text not null
    check (sender_role in ('client', 'barber', 'shop_owner')),
  body text not null check (char_length(btrim(body)) > 0 and char_length(body) <= 1000),
  read_by_client boolean not null default false,
  read_by_barber boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_shops_owner_id
  on public.shops (owner_id);

create index if not exists idx_barbers_shop_id
  on public.barbers (shop_id);

create index if not exists idx_barbers_owner_id
  on public.barbers (owner_id);

create index if not exists idx_services_barber_active
  on public.services (barber_id, active);

create index if not exists idx_appointments_barber_sched_status
  on public.appointments (barber_id, scheduled_at, status);

create index if not exists idx_appointments_client_sched_desc
  on public.appointments (client_id, scheduled_at desc);

create index if not exists idx_appointment_messages_appt_created
  on public.appointment_messages (appointment_id, created_at asc);

-- ---------------------------------------------------------------------------
-- 3. Trigger functions (SECURITY INVOKER, empty search_path)
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_shops_updated_at on public.shops;
create trigger trg_shops_updated_at
  before update on public.shops
  for each row execute function public.set_updated_at();

drop trigger if exists trg_barbers_updated_at on public.barbers;
create trigger trg_barbers_updated_at
  before update on public.barbers
  for each row execute function public.set_updated_at();

drop trigger if exists trg_services_updated_at on public.services;
create trigger trg_services_updated_at
  before update on public.services
  for each row execute function public.set_updated_at();

drop trigger if exists trg_appointments_updated_at on public.appointments;
create trigger trg_appointments_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

create or replace function public.enforce_free_plan_shop_limit()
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

  if v_plan = 'free' then
    select count(*) into v_count
    from public.shops s
    where s.owner_id = new.owner_id
      and s.id <> new.id;

    if v_count >= 1 then
      raise exception 'El plan gratis permite máximo 1 local o estudio.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_shops_free_limit on public.shops;
create trigger trg_shops_free_limit
  before insert on public.shops
  for each row execute function public.enforce_free_plan_shop_limit();

create or replace function public.enforce_free_plan_barber_limit()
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

  if v_plan = 'free' then
    select count(*) into v_count
    from public.barbers b
    where b.owner_id = new.owner_id
      and b.id <> new.id;

    if v_count >= 1 then
      raise exception 'El plan gratis permite máximo 1 perfil de barbero.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_barbers_free_limit on public.barbers;
create trigger trg_barbers_free_limit
  before insert on public.barbers
  for each row execute function public.enforce_free_plan_barber_limit();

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

  if v_plan = 'free' then
    select count(*) into v_count
    from public.services s
    where s.barber_id = new.barber_id
      and s.active = true
      and s.id <> new.id;

    if v_count >= 6 then
      raise exception 'El plan gratis permite máximo 6 cortes o servicios activos.'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_services_free_limit on public.services;
create trigger trg_services_free_limit
  before insert or update of active on public.services
  for each row execute function public.enforce_free_plan_service_limit();

-- ---------------------------------------------------------------------------
-- 4. Row Level Security & explicit grants
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.barbers enable row level security;
alter table public.services enable row level security;
alter table public.appointments enable row level security;
alter table public.appointment_messages enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.shops, public.barbers, public.services to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant insert, update, delete on public.shops, public.barbers, public.services to authenticated;
grant select, insert, update, delete on public.appointments to authenticated;
grant select, insert, update on public.appointment_messages to authenticated;

-- profiles
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- shops
create policy shops_select_public on public.shops
  for select to anon, authenticated
  using (true);

create policy shops_insert_owner on public.shops
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy shops_update_owner on public.shops
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy shops_delete_owner on public.shops
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- barbers
create policy barbers_select_public on public.barbers
  for select to anon, authenticated
  using (true);

create policy barbers_insert_owner on public.barbers
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy barbers_update_owner on public.barbers
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy barbers_delete_owner on public.barbers
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- services
create policy services_select_public on public.services
  for select to anon, authenticated
  using (true);

create policy services_insert_owner on public.services
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy services_update_owner on public.services
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy services_delete_owner on public.services
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- appointments (client or barber/owner)
create policy appointments_select_participant on public.appointments
  for select to authenticated
  using (
    client_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and (b.owner_id = (select auth.uid()) or b.profile_id = (select auth.uid()))
    )
  );

create policy appointments_insert_participant on public.appointments
  for insert to authenticated
  with check (
    client_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and (b.owner_id = (select auth.uid()) or b.profile_id = (select auth.uid()))
    )
  );

create policy appointments_update_participant on public.appointments
  for update to authenticated
  using (
    client_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and (b.owner_id = (select auth.uid()) or b.profile_id = (select auth.uid()))
    )
  )
  with check (
    client_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and (b.owner_id = (select auth.uid()) or b.profile_id = (select auth.uid()))
    )
  );

create policy appointments_delete_owner on public.appointments
  for delete to authenticated
  using (
    client_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and b.owner_id = (select auth.uid())
    )
  );

-- appointment_messages
create policy messages_select_participant on public.appointment_messages
  for select to authenticated
  using (
    exists (
      select 1
      from public.appointments a
      left join public.barbers b on b.id = a.barber_id
      where a.id = appointment_messages.appointment_id
        and (
          a.client_id = (select auth.uid())
          or b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  );

create policy messages_insert_participant on public.appointment_messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1
      from public.appointments a
      left join public.barbers b on b.id = a.barber_id
      where a.id = appointment_messages.appointment_id
        and (
          a.client_id = (select auth.uid())
          or b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  );

create policy messages_update_participant on public.appointment_messages
  for update to authenticated
  using (
    exists (
      select 1
      from public.appointments a
      left join public.barbers b on b.id = a.barber_id
      where a.id = appointment_messages.appointment_id
        and (
          a.client_id = (select auth.uid())
          or b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  )
  with check (
    exists (
      select 1
      from public.appointments a
      left join public.barbers b on b.id = a.barber_id
      where a.id = appointment_messages.appointment_id
        and (
          a.client_id = (select auth.uid())
          or b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Storage bucket: cut-images (public read, owner-scoped CRUD for upsert)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cut-images',
  'cut-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
)
on conflict (id) do nothing;

create policy cut_images_select_public on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'cut-images');

create policy cut_images_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy cut_images_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy cut_images_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- 6. Realtime publication
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table public.appointments;
alter publication supabase_realtime add table public.appointment_messages;
