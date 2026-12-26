-- Endurece vinculación de personal (correo verificado de Auth, estación única y guardia),
-- deriva shop_id/owner_id en portafolio con límite serializado y evita solapes al reprogramar.

-- ---------------------------------------------------------------------------
-- 1. Vinculación de personal: estación única, guardia de profile_id y correo verificado
-- ---------------------------------------------------------------------------

create unique index if not exists idx_barbers_profile_id_unique
  on public.barbers (profile_id)
  where profile_id is not null;

create or replace function private.guard_barber_profile_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.profile_id is distinct from old.profile_id then
    if current_setting('app.pj_server_barber_link', true) = '1'
      or (
        coalesce(current_setting('role', true), '') not in ('authenticated', 'anon')
        and coalesce(auth.role(), '') not in ('authenticated', 'anon')
      ) then
      return new;
    end if;
    raise exception 'Usa el flujo de invitación o desvinculación para cambiar la cuenta del especialista.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_barber_profile_link() from public, anon, authenticated;

drop trigger if exists trg_guard_barber_profile_link on public.barbers;
create trigger trg_guard_barber_profile_link
  before update of profile_id on public.barbers
  for each row execute function private.guard_barber_profile_link();

create or replace function public.accept_staff_invitation(p_code text)
returns public.barbers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_auth_email text;
  v_auth_confirmed timestamptz;
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_hash text;
  v_inv public.staff_invitations;
  v_barber public.barbers;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.account_status <> 'active' then
    raise exception 'Tu cuenta no está activa.' using errcode = '42501';
  end if;

  if char_length(v_clean) < 6 or char_length(v_clean) > 16 then
    raise exception 'Código de invitación inválido.' using errcode = '22023';
  end if;

  v_hash := encode(pg_catalog.sha256(convert_to(v_clean, 'UTF8')), 'hex');

  select * into v_inv
  from public.staff_invitations
  where invite_code_hash = v_hash
    and status = 'pending'
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Código inválido o vencido.' using errcode = 'P0002';
  end if;

  if v_inv.invite_email is not null then
    select u.email, u.email_confirmed_at
      into v_auth_email, v_auth_confirmed
      from auth.users u
      where u.id = v_uid;

    if v_auth_confirmed is null or lower(coalesce(v_auth_email, '')) <> v_inv.invite_email then
      raise exception 'Este código fue emitido para otro correo verificado.' using errcode = '42501';
    end if;
  end if;

  select * into v_barber
  from public.barbers
  where id = v_inv.barber_id
  for update;

  if not found then
    raise exception 'Especialista no encontrado.' using errcode = 'P0002';
  end if;

  if v_barber.owner_id = v_uid then
    raise exception 'Ya eres propietario de este perfil.' using errcode = '42501';
  end if;

  if v_barber.profile_id is not null and v_barber.profile_id <> v_uid then
    raise exception 'Este perfil ya está vinculado a otra cuenta.' using errcode = '23505';
  end if;

  if exists (select 1 from public.shops where owner_id = v_uid)
    or exists (select 1 from public.barbers where owner_id = v_uid) then
    raise exception 'Una cuenta propietaria no puede vincularse como personal de otro local.' using errcode = '42501';
  end if;

  if exists (select 1 from public.barbers where profile_id = v_uid and id <> v_inv.barber_id) then
    raise exception 'Tu cuenta ya está vinculada a otro especialista.' using errcode = '23505';
  end if;

  perform set_config('app.pj_server_barber_link', '1', true);
  update public.barbers
    set profile_id = v_uid
    where id = v_inv.barber_id
    returning * into v_barber;
  perform set_config('app.pj_server_barber_link', '0', true);

  if v_profile.role = 'client' then
    update public.profiles
      set role = 'barber'
      where id = v_uid;
  end if;

  update public.staff_invitations
    set status = 'accepted',
        accepted_by = v_uid,
        accepted_at = now()
    where id = v_inv.id;

  return v_barber;
end;
$$;

revoke all on function public.accept_staff_invitation(text) from public, anon;
grant execute on function public.accept_staff_invitation(text) to authenticated;

create or replace function public.unlink_staff_member(p_barber_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_barber public.barbers;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select * into v_barber from public.barbers where id = p_barber_id for update;
  if not found then
    raise exception 'Especialista no encontrado.' using errcode = 'P0002';
  end if;

  if v_barber.owner_id is distinct from v_uid and v_barber.profile_id is distinct from v_uid then
    raise exception 'No tienes permiso para desvincular este perfil.' using errcode = '42501';
  end if;

  perform set_config('app.pj_server_barber_link', '1', true);
  update public.barbers set profile_id = null where id = p_barber_id;
  perform set_config('app.pj_server_barber_link', '0', true);

  update public.staff_invitations
    set status = 'revoked'
    where barber_id = p_barber_id and status = 'pending';

  return true;
end;
$$;

revoke all on function public.unlink_staff_member(uuid) from public, anon;
grant execute on function public.unlink_staff_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Portafolio: derivación de shop_id/owner_id y límite serializado en INSERT/UPDATE
-- ---------------------------------------------------------------------------

create or replace function public.enforce_portfolio_photo_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_barber public.barbers;
  v_plan text;
  v_count integer;
  v_limit integer;
begin
  select * into v_barber from public.barbers where id = new.barber_id for update;
  if not found then
    raise exception 'Especialista no encontrado.' using errcode = '23503';
  end if;

  new.owner_id := v_barber.owner_id;
  new.shop_id := v_barber.shop_id;

  if tg_op = 'INSERT' or new.barber_id is distinct from old.barber_id then
    select p.plan_tier into v_plan
    from public.profiles p
    where p.id = v_barber.owner_id;

    v_limit := case when v_plan = 'barber_free' then 3 else 12 end;

    select count(*) into v_count
    from public.barber_portfolio_photos
    where barber_id = new.barber_id
      and (tg_op = 'INSERT' or id <> old.id);

    if v_count >= v_limit then
      raise exception 'Has alcanzado el límite de % fotos de portafolio para tu plan.', v_limit
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_portfolio_photo_limit() from public, anon, authenticated;

drop trigger if exists trg_portfolio_photo_limit on public.barber_portfolio_photos;
create trigger trg_portfolio_photo_limit
  before insert or update of barber_id, shop_id, owner_id on public.barber_portfolio_photos
  for each row execute function public.enforce_portfolio_photo_limit();

update public.barber_portfolio_photos p
  set shop_id = b.shop_id,
      owner_id = b.owner_id
  from public.barbers b
  where b.id = p.barber_id
    and (p.shop_id is distinct from b.shop_id or p.owner_id is distinct from b.owner_id);

-- ---------------------------------------------------------------------------
-- 3. Reprogramación: bloqueo por especialista y validación de intervalo completo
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
  v_new_end timestamptz;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  if p_new_scheduled_at is null or p_new_scheduled_at < now() - interval '5 minutes' then
    raise exception 'Selecciona una fecha y hora futura.' using errcode = '22023';
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'Cita no encontrada.' using errcode = 'P0002';
  end if;

  select * into v_barber from public.barbers where id = v_appt.barber_id for update;
  if v_appt.client_id is distinct from v_uid
    and v_barber.owner_id is distinct from v_uid
    and v_barber.profile_id is distinct from v_uid then
    raise exception 'No tienes permiso para reprogramar esta cita.' using errcode = '42501';
  end if;

  if v_appt.status not in ('pending', 'confirmed') then
    raise exception 'Solo puedes reprogramar citas pendientes o confirmadas.' using errcode = 'check_violation';
  end if;

  v_new_end := p_new_scheduled_at + make_interval(mins => greatest(coalesce(v_appt.duration_minutes, 30), 5));

  if exists (
    select 1
    from public.appointments other
    where other.barber_id = v_appt.barber_id
      and other.id <> v_appt.id
      and other.status in ('pending', 'confirmed', 'called', 'in_service')
      and other.scheduled_at < v_new_end
      and (other.scheduled_at + make_interval(mins => greatest(coalesce(other.duration_minutes, 30), 5))) > p_new_scheduled_at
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
