-- Combos de múltiples servicios, depósitos opcionales, reprogramación de citas,
-- favoritos múltiples y galería de portafolio por especialista.

-- ---------------------------------------------------------------------------
-- 1. Extensiones en services y appointments
-- ---------------------------------------------------------------------------

alter table public.services
  add column if not exists requires_deposit boolean not null default false,
  add column if not exists deposit_dop integer not null default 0
    check (deposit_dop >= 0);

alter table public.appointments
  add column if not exists service_items jsonb not null default '[]'::jsonb,
  add column if not exists deposit_required_dop integer not null default 0
    check (deposit_required_dop >= 0),
  add column if not exists deposit_paid_dop integer not null default 0
    check (deposit_paid_dop >= 0),
  add column if not exists deposit_receipt_image text,
  add column if not exists deposit_verified boolean not null default false,
  add column if not exists rescheduled_from timestamptz,
  add column if not exists rescheduled_count integer not null default 0
    check (rescheduled_count >= 0);

-- ---------------------------------------------------------------------------
-- 2. Favoritos múltiples (client_favorites) sincronizados con trusted_barber_id
-- ---------------------------------------------------------------------------

create table if not exists public.client_favorites (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  barber_id uuid not null references public.barbers (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete set null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (client_id, barber_id)
);

create index if not exists idx_client_favorites_client
  on public.client_favorites (client_id, is_primary desc, created_at desc);

alter table public.client_favorites enable row level security;
revoke all on public.client_favorites from public, anon;
grant select, insert, update, delete on public.client_favorites to authenticated;

drop policy if exists client_favorites_select_own on public.client_favorites;
create policy client_favorites_select_own on public.client_favorites
  for select to authenticated
  using (client_id = (select auth.uid()));

drop policy if exists client_favorites_insert_own on public.client_favorites;
create policy client_favorites_insert_own on public.client_favorites
  for insert to authenticated
  with check (client_id = (select auth.uid()));

drop policy if exists client_favorites_update_own on public.client_favorites;
create policy client_favorites_update_own on public.client_favorites
  for update to authenticated
  using (client_id = (select auth.uid()))
  with check (client_id = (select auth.uid()));

drop policy if exists client_favorites_delete_own on public.client_favorites;
create policy client_favorites_delete_own on public.client_favorites
  for delete to authenticated
  using (client_id = (select auth.uid()));

create or replace function public.sync_primary_favorite_to_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_primary then
    update public.client_favorites
      set is_primary = false
      where client_id = new.client_id
        and id <> new.id
        and is_primary = true;

    update public.profiles
      set trusted_barber_id = new.barber_id
      where id = new.client_id;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_primary_favorite_to_profile() from public, anon, authenticated;

drop trigger if exists trg_client_favorites_sync_primary on public.client_favorites;
create trigger trg_client_favorites_sync_primary
  after insert or update of is_primary on public.client_favorites
  for each row execute function public.sync_primary_favorite_to_profile();

-- ---------------------------------------------------------------------------
-- 3. Portafolio de trabajos por especialista
-- ---------------------------------------------------------------------------

create table if not exists public.barber_portfolio_photos (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.barbers (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid references public.shops (id) on delete set null,
  image_url text not null check (char_length(btrim(image_url)) > 0),
  caption text not null default '',
  category text not null default 'Trabajo',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_portfolio_barber_order
  on public.barber_portfolio_photos (barber_id, sort_order, created_at desc);

create index if not exists idx_portfolio_shop_created
  on public.barber_portfolio_photos (shop_id, created_at desc);

alter table public.barber_portfolio_photos enable row level security;
revoke all on public.barber_portfolio_photos from public;
grant select on public.barber_portfolio_photos to anon, authenticated;
grant insert, update, delete on public.barber_portfolio_photos to authenticated;

drop policy if exists portfolio_select_public on public.barber_portfolio_photos;
create policy portfolio_select_public on public.barber_portfolio_photos
  for select to anon, authenticated
  using (true);

drop policy if exists portfolio_insert_own on public.barber_portfolio_photos;
create policy portfolio_insert_own on public.barber_portfolio_photos
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists portfolio_update_own on public.barber_portfolio_photos;
create policy portfolio_update_own on public.barber_portfolio_photos
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists portfolio_delete_own on public.barber_portfolio_photos;
create policy portfolio_delete_own on public.barber_portfolio_photos
  for delete to authenticated
  using (owner_id = (select auth.uid()));

create or replace function public.enforce_portfolio_photo_limit()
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

  v_limit := case when v_plan = 'barber_free' then 3 else 12 end;

  select count(*) into v_count
  from public.barber_portfolio_photos
  where barber_id = new.barber_id;

  if v_count >= v_limit then
    raise exception 'Has alcanzado el límite de % fotos de portafolio para tu plan.', v_limit
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_portfolio_photo_limit on public.barber_portfolio_photos;
create trigger trg_portfolio_photo_limit
  before insert on public.barber_portfolio_photos
  for each row execute function public.enforce_portfolio_photo_limit();

-- ---------------------------------------------------------------------------
-- 4. Acceso del propietario a comprobantes de depósito en citas
-- ---------------------------------------------------------------------------

drop policy if exists payment_receipts_select_deposit_owner on storage.objects;
create policy payment_receipts_select_deposit_owner on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-receipts'
    and exists (
      select 1
      from public.appointments a
      join public.barbers b on b.id = a.barber_id
      where b.owner_id = (select auth.uid())
        and a.deposit_receipt_image = storage.objects.name
    )
  );

-- ---------------------------------------------------------------------------
-- 5. RPCs atómicas de reprogramación y depósitos
-- ---------------------------------------------------------------------------

create or replace function public.reschedule_appointment(
  p_appointment_id uuid,
  p_new_scheduled_at timestamptz
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appt public.appointments;
  v_barber public.barbers;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  if p_new_scheduled_at is null or p_new_scheduled_at < now() - interval '5 minutes' then
    raise exception 'Selecciona una fecha y hora futura.' using errcode = '22023';
  end if;

  select * into v_appt
  from public.appointments
  where id = p_appointment_id
  for update;

  if not found then
    raise exception 'Cita no encontrada.' using errcode = 'P0002';
  end if;

  select * into v_barber from public.barbers where id = v_appt.barber_id;
  if v_appt.client_id is distinct from v_uid and v_barber.owner_id is distinct from v_uid then
    raise exception 'No tienes permiso para reprogramar esta cita.' using errcode = '42501';
  end if;

  if v_appt.status not in ('pending', 'confirmed') then
    raise exception 'Solo puedes reprogramar citas pendientes o confirmadas.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1
    from public.appointments other
    where other.barber_id = v_appt.barber_id
      and other.id <> v_appt.id
      and other.status in ('pending', 'confirmed', 'called', 'in_service')
      and other.scheduled_at = p_new_scheduled_at
  ) then
    raise exception 'Ese horario ya está ocupado. Elige otra hora.' using errcode = '23505';
  end if;

  update public.appointments
    set rescheduled_from = coalesce(rescheduled_from, scheduled_at),
        scheduled_at = p_new_scheduled_at,
        rescheduled_count = rescheduled_count + 1
    where id = p_appointment_id
    returning * into v_appt;

  return v_appt;
end;
$$;

revoke all on function public.reschedule_appointment(uuid, timestamptz) from public, anon;
grant execute on function public.reschedule_appointment(uuid, timestamptz) to authenticated;

create or replace function public.submit_appointment_deposit_proof(
  p_appointment_id uuid,
  p_receipt_path text default null,
  p_payment_reference text default null
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appt public.appointments;
  v_receipt text := nullif(btrim(coalesce(p_receipt_path, '')), '');
  v_ref text := nullif(left(btrim(coalesce(p_payment_reference, '')), 120), '');
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  if v_receipt is not null then
    if position('..' in v_receipt) > 0
      or left(v_receipt, length(v_uid::text) + 1) <> (v_uid::text || '/') then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;
  end if;

  select * into v_appt
  from public.appointments
  where id = p_appointment_id
  for update;

  if not found then
    raise exception 'Cita no encontrada.' using errcode = 'P0002';
  end if;

  if v_appt.client_id is distinct from v_uid then
    raise exception 'No tienes permiso para actualizar esta cita.' using errcode = '42501';
  end if;

  if v_appt.status not in ('pending', 'confirmed') then
    raise exception 'Esta cita ya no admite comprobantes de depósito.' using errcode = 'check_violation';
  end if;

  if v_appt.deposit_required_dop <= 0 then
    raise exception 'Esta cita no requiere depósito.' using errcode = 'check_violation';
  end if;

  update public.appointments
    set deposit_receipt_image = coalesce(v_receipt, deposit_receipt_image),
        payment_reference = coalesce(v_ref, payment_reference)
    where id = p_appointment_id
    returning * into v_appt;

  return v_appt;
end;
$$;

revoke all on function public.submit_appointment_deposit_proof(uuid, text, text) from public, anon;
grant execute on function public.submit_appointment_deposit_proof(uuid, text, text) to authenticated;

create or replace function public.verify_appointment_deposit(
  p_appointment_id uuid,
  p_verified boolean
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appt public.appointments;
  v_barber public.barbers;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select * into v_appt
  from public.appointments
  where id = p_appointment_id
  for update;

  if not found then
    raise exception 'Cita no encontrada.' using errcode = 'P0002';
  end if;

  select * into v_barber from public.barbers where id = v_appt.barber_id;
  if v_barber.owner_id is distinct from v_uid then
    raise exception 'No tienes permiso para verificar este depósito.' using errcode = '42501';
  end if;

  if v_appt.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'Esta cita ya fue cerrada.' using errcode = 'check_violation';
  end if;

  update public.appointments
    set deposit_verified = coalesce(p_verified, false),
        deposit_paid_dop = case when coalesce(p_verified, false) then deposit_required_dop else 0 end,
        status = case
          when coalesce(p_verified, false) and status = 'pending' then 'confirmed'
          else status
        end
    where id = p_appointment_id
    returning * into v_appt;

  return v_appt;
end;
$$;

revoke all on function public.verify_appointment_deposit(uuid, boolean) from public, anon;
grant execute on function public.verify_appointment_deposit(uuid, boolean) to authenticated;
