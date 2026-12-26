-- Invitaciones de personal con acceso restringido a su estación, buzón de avisos
-- dentro de la aplicación y preparación atómica para eliminación de cuenta.

-- ---------------------------------------------------------------------------
-- 1. Invitaciones de personal (staff_invitations) y RPCs atómicas
-- ---------------------------------------------------------------------------

create table if not exists public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete cascade,
  barber_id uuid not null references public.barbers (id) on delete cascade,
  invite_email text,
  invite_code_hash text not null unique,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_staff_invitations_owner_status
  on public.staff_invitations (owner_id, status, created_at desc);

create index if not exists idx_staff_invitations_barber_status
  on public.staff_invitations (barber_id, status);

alter table public.staff_invitations enable row level security;
revoke all on public.staff_invitations from public, anon, authenticated;
grant select on public.staff_invitations to authenticated;

drop policy if exists staff_invitations_select_owner on public.staff_invitations;
create policy staff_invitations_select_owner on public.staff_invitations
  for select to authenticated
  using (owner_id = (select auth.uid()));

create or replace function public.create_staff_invitation(
  p_barber_id uuid,
  p_invite_email text default null
)
returns table (
  invitation_id uuid,
  invite_code text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_barber public.barbers;
  v_code text;
  v_hash text;
  v_expires timestamptz := now() + interval '72 hours';
  v_id uuid;
  v_email text := nullif(lower(btrim(coalesce(p_invite_email, ''))), '');
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select * into v_barber from public.barbers where id = p_barber_id for update;
  if not found or v_barber.owner_id is distinct from v_uid then
    raise exception 'Solo el propietario puede invitar a este especialista.' using errcode = '42501';
  end if;

  update public.staff_invitations
    set status = 'revoked'
    where barber_id = p_barber_id
      and status = 'pending';

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_hash := encode(pg_catalog.sha256(convert_to(v_code, 'UTF8')), 'hex');

  insert into public.staff_invitations (
    owner_id, shop_id, barber_id, invite_email, invite_code_hash, status, expires_at
  )
  values (
    v_uid, v_barber.shop_id, v_barber.id, v_email, v_hash, 'pending', v_expires
  )
  returning id into v_id;

  return query select v_id, v_code, v_expires;
end;
$$;

revoke all on function public.create_staff_invitation(uuid, text) from public, anon;
grant execute on function public.create_staff_invitation(uuid, text) to authenticated;

create or replace function public.accept_staff_invitation(p_code text)
returns public.barbers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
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

  if v_inv.invite_email is not null and lower(coalesce(v_profile.email, '')) <> v_inv.invite_email then
    raise exception 'Este código fue emitido para otro correo.' using errcode = '42501';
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

  update public.barbers
    set profile_id = v_uid
    where id = v_inv.barber_id
    returning * into v_barber;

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

  update public.barbers set profile_id = null where id = p_barber_id;
  update public.staff_invitations
    set status = 'revoked'
    where barber_id = p_barber_id and status = 'pending';

  return true;
end;
$$;

revoke all on function public.unlink_staff_member(uuid) from public, anon;
grant execute on function public.unlink_staff_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Permisos acotados de personal vinculado (portafolio y citas propias)
-- ---------------------------------------------------------------------------

drop policy if exists portfolio_insert_own on public.barber_portfolio_photos;
create policy portfolio_insert_own on public.barber_portfolio_photos
  for insert to authenticated
  with check (
    exists (
      select 1 from public.barbers b
      where b.id = barber_portfolio_photos.barber_id
        and b.owner_id = barber_portfolio_photos.owner_id
        and (
          b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  );

drop policy if exists portfolio_update_own on public.barber_portfolio_photos;
create policy portfolio_update_own on public.barber_portfolio_photos
  for update to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = barber_portfolio_photos.barber_id
        and b.profile_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.barbers b
      where b.id = barber_portfolio_photos.barber_id
        and b.owner_id = barber_portfolio_photos.owner_id
        and (
          b.owner_id = (select auth.uid())
          or b.profile_id = (select auth.uid())
        )
    )
  );

drop policy if exists portfolio_delete_own on public.barber_portfolio_photos;
create policy portfolio_delete_own on public.barber_portfolio_photos
  for delete to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.barbers b
      where b.id = barber_portfolio_photos.barber_id
        and b.profile_id = (select auth.uid())
    )
  );

create or replace function public.enforce_portfolio_photo_limit()
returns trigger
language plpgsql
security definer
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

revoke all on function public.enforce_portfolio_photo_limit() from public, anon, authenticated;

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

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'Cita no encontrada.' using errcode = 'P0002';
  end if;

  select * into v_barber from public.barbers where id = v_appt.barber_id;
  if v_appt.client_id is distinct from v_uid
    and v_barber.owner_id is distinct from v_uid
    and v_barber.profile_id is distinct from v_uid then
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

-- ---------------------------------------------------------------------------
-- 3. Buzón de avisos en la app (user_notifications)
-- ---------------------------------------------------------------------------

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  target_route text not null default '/client/home',
  appointment_id uuid,
  store_order_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_notifications_user_created
  on public.user_notifications (user_id, created_at desc);

create index if not exists idx_user_notifications_unread
  on public.user_notifications (user_id)
  where read_at is null;

alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public, anon;
grant select, update on public.user_notifications to authenticated;

drop policy if exists user_notifications_select_own on public.user_notifications;
create policy user_notifications_select_own on public.user_notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_notifications_update_own on public.user_notifications;
create policy user_notifications_update_own on public.user_notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    return 0;
  end if;

  if p_ids is null or cardinality(p_ids) = 0 then
    update public.user_notifications
      set read_at = now()
      where user_id = (select auth.uid())
        and read_at is null;
  else
    update public.user_notifications
      set read_at = now()
      where user_id = (select auth.uid())
        and read_at is null
        and id = any(p_ids);
  end if;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create or replace function private.capture_user_notification_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_barber public.barbers;
  v_actor uuid := auth.uid();
  v_kind text;
  v_title text;
  v_body text;
  v_recipient uuid;
  v_route text;
begin
  select * into v_barber from public.barbers where id = new.barber_id;
  if tg_op = 'INSERT' then
    v_kind := 'booking';
    v_title := 'Nueva cita agendada';
    v_body := coalesce(new.client_name, 'Cliente') || ' · ' || coalesce(new.service_name, 'Servicio');
    v_route := '/pro/queue';
    for v_recipient in
      select distinct u.id from unnest(array[v_barber.owner_id, v_barber.profile_id]) as u(id)
      where u.id is not null and u.id is distinct from v_actor
    loop
      insert into public.user_notifications (user_id, kind, title, body, target_route, appointment_id)
      values (v_recipient, v_kind, v_title, v_body, v_route, new.id);
    end loop;
  elsif tg_op = 'UPDATE' then
    if new.status = 'called' and old.status is distinct from 'called' and new.client_id is not null then
      insert into public.user_notifications (user_id, kind, title, body, target_route, appointment_id)
      values (new.client_id, 'called', '¡Es tu turno!', 'Pasa a ' || coalesce(new.chair_code, 'tu estación') || '.', '/client/home', new.id);
    elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      for v_recipient in
        select distinct u.id from unnest(array[new.client_id, v_barber.owner_id, v_barber.profile_id]) as u(id)
        where u.id is not null and u.id is distinct from v_actor
      loop
        insert into public.user_notifications (user_id, kind, title, body, target_route, appointment_id)
        values (
          v_recipient,
          'cancelled',
          'Cita cancelada',
          coalesce(new.service_name, 'Servicio') || ' fue cancelada.',
          case when v_recipient = new.client_id then '/client/home' else '/pro/queue' end,
          new.id
        );
      end loop;
    elsif new.scheduled_at is distinct from old.scheduled_at then
      for v_recipient in
        select distinct u.id from unnest(array[new.client_id, v_barber.owner_id, v_barber.profile_id]) as u(id)
        where u.id is not null and u.id is distinct from v_actor
      loop
        insert into public.user_notifications (user_id, kind, title, body, target_route, appointment_id)
        values (
          v_recipient,
          'rescheduled',
          'Cita reprogramada',
          coalesce(new.service_name, 'Servicio') || ' cambió de horario.',
          case when v_recipient = new.client_id then '/client/home' else '/pro/queue' end,
          new.id
        );
      end loop;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.capture_user_notification_appointment() from public, anon, authenticated;

drop trigger if exists trg_user_notif_appointment on public.appointments;
create trigger trg_user_notif_appointment
  after insert or update on public.appointments
  for each row execute function private.capture_user_notification_appointment();

create or replace function private.capture_user_notification_store_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' and new.owner_id is distinct from v_actor then
    insert into public.user_notifications (user_id, kind, title, body, target_route, store_order_id)
    values (
      new.owner_id,
      'order_created',
      'Nuevo pedido en tienda',
      coalesce(new.order_code, 'Pedido') || ' · ' || coalesce(new.client_name, 'Cliente'),
      '/pro/store?tab=orders',
      new.id
    );
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'ready' and new.client_id is distinct from v_actor then
      insert into public.user_notifications (user_id, kind, title, body, target_route, store_order_id)
      values (
        new.client_id,
        'order_ready',
        'Pedido listo para recoger',
        coalesce(new.order_code, 'Tu pedido') || ' te espera en ' || coalesce(new.shop_name, 'el local') || '.',
        '/client/home',
        new.id
      );
    elsif new.status = 'expired' then
      insert into public.user_notifications (user_id, kind, title, body, target_route, store_order_id)
      values (
        new.client_id,
        'order_expired',
        'Reserva vencida',
        coalesce(new.order_code, 'Tu pedido') || ' venció tras 48 h sin retiro.',
        '/client/profile',
        new.id
      );
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.capture_user_notification_store_order() from public, anon, authenticated;

drop trigger if exists trg_user_notif_store_order on public.store_orders;
create trigger trg_user_notif_store_order
  after insert or update on public.store_orders
  for each row execute function private.capture_user_notification_store_order();

-- ---------------------------------------------------------------------------
-- 4. Preparación atómica para eliminación de cuenta (service_role)
-- ---------------------------------------------------------------------------

alter table public.store_orders alter column client_id drop not null;
do $$
declare
  v_con text;
begin
  select con.conname into v_con
  from pg_constraint con
  join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
  where con.conrelid = 'public.store_orders'::regclass
    and con.contype = 'f'
    and att.attname = 'client_id'
  limit 1;
  if v_con is not null then
    execute format('alter table public.store_orders drop constraint %I', v_con);
  end if;
end $$;
alter table public.store_orders
  add constraint store_orders_client_id_fkey
    foreign key (client_id) references public.profiles (id) on delete set null;

create or replace function public.prepare_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders;
  v_receipts text[] := '{}';
  v_refs text[] := '{}';
begin
  -- Recopila archivos privados del usuario antes de anonimizar.
  select coalesce(array_agg(distinct a.reference_image), '{}')
    into v_refs
    from public.appointments a
    where a.client_id = p_user_id
      and a.reference_image is not null;

  select coalesce(array_agg(distinct path), '{}')
    into v_receipts
    from (
      select o.payment_receipt_image as path
      from public.store_orders o
      where o.client_id = p_user_id and o.payment_receipt_image is not null
      union
      select a.deposit_receipt_image as path
      from public.appointments a
      where a.client_id = p_user_id and a.deposit_receipt_image is not null
    ) s;

  -- Cancela citas activas del cliente (el trigger libera inventario reservado).
  update public.appointments
    set status = 'cancelled',
        notes = 'Cita cancelada por eliminación de cuenta.'
    where client_id = p_user_id
      and status in ('pending', 'confirmed', 'called');

  -- Cancela pedidos activos y restaura stock reservado.
  for v_order in
    select *
    from public.store_orders
    where client_id = p_user_id
      and status in ('pending', 'confirmed', 'ready')
    for update
  loop
    if v_order.stock_reserved then
      with line_totals as (
        select
          (elem->>'productId')::uuid as product_id,
          sum(greatest(0, coalesce((elem->>'qty')::integer, 0)))::integer as qty
        from jsonb_array_elements(coalesce(v_order.items, '[]'::jsonb)) as elem
        where (elem->>'productId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        group by (elem->>'productId')::uuid
      ),
      locked_products as (
        select p.id, lt.qty
        from public.products p
        join line_totals lt on lt.product_id = p.id
        order by p.id
        for update of p
      )
      update public.products p
        set stock_qty = p.stock_qty + lp.qty
        from locked_products lp
        where p.id = lp.id;
    end if;

    update public.store_orders
      set status = 'cancelled',
          stock_reserved = false,
          cancelled_at = now(),
          cancel_reason = 'Cuenta eliminada por el usuario.'
      where id = v_order.id;
  end loop;

  -- Anonimiza historial para conservar contabilidad del establecimiento.
  update public.appointments
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
        reference_image = null,
        deposit_receipt_image = null
    where client_id = p_user_id;

  update public.store_orders
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
        payment_receipt_image = null
    where client_id = p_user_id;

  -- Desvincula cualquier perfil de personal asignado al usuario.
  update public.barbers set profile_id = null where profile_id = p_user_id;

  delete from public.mobile_push_installations where user_id = p_user_id;
  delete from public.client_favorites where client_id = p_user_id;
  delete from public.user_notifications where user_id = p_user_id;

  return jsonb_build_object(
    'reference_images', to_jsonb(v_refs),
    'payment_receipts', to_jsonb(v_receipts)
  );
end;
$$;

revoke all on function public.prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_account_deletion(uuid) to service_role;
