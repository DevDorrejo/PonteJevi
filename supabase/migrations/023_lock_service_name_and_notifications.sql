-- Bloquea edición de nombre/duración de servicio por clientes en UPDATE,
-- preserva ?/# en claves crudas de Storage y restringe UPDATE de notificaciones a read_at.

-- ---------------------------------------------------------------------------
-- 1. Bloqueo de service_name y duration_minutes en UPDATE por clientes
-- ---------------------------------------------------------------------------

create or replace function private.guard_appointment_server_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_barber_owner uuid;
  v_barber_shop uuid;
  v_is_staff_or_owner boolean := false;
  v_svc_count integer := 0;
  v_svc_name text;
  v_svc_items jsonb;
  v_svc_price integer := 0;
  v_svc_duration integer := 0;
  v_req_dep integer := 0;
begin
  if current_setting('app.pj_server_appt_write', true) = '1'
    or (
      coalesce(current_setting('role', true), '') not in ('authenticated', 'anon')
      and coalesce(auth.role(), '') not in ('authenticated', 'anon')
    ) then
    return new;
  end if;

  if v_uid is not null and exists (
    select 1 from private.account_deletion_requests r
    where r.user_id = v_uid
  ) then
    raise exception 'Tu cuenta está en proceso de eliminación.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.products_stock_reserved, false) = true
      or coalesce(new.deposit_verified, false) = true
      or coalesce(new.deposit_paid_dop, 0) <> 0
      or new.deposit_receipt_image is not null
      or new.deposit_receipt_version is not null then
      raise exception 'No puedes modificar directamente los campos de reserva o depósito.'
        using errcode = '42501';
    end if;

    select b.owner_id,
           b.shop_id,
           (b.owner_id = v_uid or b.profile_id = v_uid)
      into v_barber_owner, v_barber_shop, v_is_staff_or_owner
      from public.barbers b
      where b.id = new.barber_id;

    if v_barber_owner is null then
      raise exception 'Especialista no encontrado.' using errcode = '23503';
    end if;

    if not coalesce(v_is_staff_or_owner, false) then
      if (jsonb_typeof(coalesce(new.product_items, '[]'::jsonb)) = 'array'
          and jsonb_array_length(coalesce(new.product_items, '[]'::jsonb)) > 0)
        or coalesce(new.products_total_dop, 0) <> 0
        or new.payment_reference is not null
        or new.status in ('called', 'in_service', 'completed') then
        raise exception 'No tienes permiso para establecer estos campos en la cita.'
          using errcode = '42501';
      end if;

      if new.service_items is not null and jsonb_typeof(new.service_items) <> 'array' then
        raise exception 'Servicios inválidos.' using errcode = '22023';
      end if;

      if new.service_id is not null and not exists (
        select 1 from public.services sv
        where sv.id = new.service_id
          and sv.owner_id = v_barber_owner
          and (sv.shop_id is null or v_barber_shop is null or sv.shop_id = v_barber_shop)
          and (sv.barber_id is null or sv.barber_id = new.barber_id)
      ) then
        raise exception 'Servicio inválido para este establecimiento.' using errcode = '22023';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(coalesce(new.service_items, '[]'::jsonb)) as elem
        where coalesce(elem->>'serviceId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           or not exists (
             select 1 from public.services sv
             where sv.id = (elem->>'serviceId')::uuid
               and sv.owner_id = v_barber_owner
               and (sv.shop_id is null or v_barber_shop is null or sv.shop_id = v_barber_shop)
               and (sv.barber_id is null or sv.barber_id = new.barber_id)
           )
      ) then
        raise exception 'Servicio inválido para este establecimiento.' using errcode = '22023';
      end if;

      with requested_services as (
        select distinct sid
        from (
          select new.service_id as sid
          where new.service_id is not null
          union all
          select (elem->>'serviceId')::uuid as sid
          from jsonb_array_elements(coalesce(new.service_items, '[]'::jsonb)) as elem
        ) s
      )
      select
        count(*)::integer,
        string_agg(sv.name, ' + ' order by (sv.id = new.service_id) desc, sv.name),
        jsonb_agg(
          jsonb_build_object(
            'serviceId', sv.id::text,
            'name', sv.name,
            'durationMinutes', sv.duration_minutes,
            'priceDop', sv.price_dop,
            'priceType', sv.price_type
          ) order by (sv.id = new.service_id) desc, sv.name
        ),
        coalesce(sum(sv.price_dop), 0)::integer,
        coalesce(sum(sv.duration_minutes), 0)::integer,
        coalesce(sum(sv.deposit_dop) filter (where sv.requires_deposit), 0)::integer
      into v_svc_count, v_svc_name, v_svc_items, v_svc_price, v_svc_duration, v_req_dep
      from public.services sv
      join requested_services rs on rs.sid = sv.id
      where sv.owner_id = v_barber_owner
        and (sv.shop_id is null or v_barber_shop is null or sv.shop_id = v_barber_shop)
        and (sv.barber_id is null or sv.barber_id = new.barber_id);

      if coalesce(v_svc_count, 0) = 0 then
        raise exception 'Debes seleccionar al menos un servicio válido.' using errcode = '22023';
      end if;

      new.shop_id := v_barber_shop;
      new.service_name := v_svc_name;
      new.service_items := v_svc_items;
      new.price_dop := v_svc_price;
      new.duration_minutes := v_svc_duration;
      new.deposit_required_dop := v_req_dep;

      if new.deposit_required_dop > 0 then
        new.status := 'pending';
      end if;
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    select b.owner_id,
           b.shop_id,
           (b.owner_id = v_uid or b.profile_id = v_uid)
      into v_barber_owner, v_barber_shop, v_is_staff_or_owner
      from public.barbers b
      where b.id = old.barber_id;

    if new.products_stock_reserved is distinct from old.products_stock_reserved
      or new.deposit_verified is distinct from old.deposit_verified
      or new.deposit_paid_dop is distinct from old.deposit_paid_dop
      or new.deposit_receipt_image is distinct from old.deposit_receipt_image
      or new.deposit_receipt_version is distinct from old.deposit_receipt_version
      or new.deposit_required_dop is distinct from old.deposit_required_dop then
      raise exception 'Los campos de reserva y depósito solo pueden actualizarse mediante las acciones autorizadas.'
        using errcode = '42501';
    end if;

    if old.products_stock_reserved
      and (new.product_items is distinct from old.product_items
        or new.products_total_dop is distinct from old.products_total_dop) then
      raise exception 'No puedes modificar directamente los productos reservados de esta cita.'
        using errcode = '42501';
    end if;

    if not coalesce(v_is_staff_or_owner, false) then
      if new.service_id is distinct from old.service_id
        or new.service_name is distinct from old.service_name
        or new.duration_minutes is distinct from old.duration_minutes
        or new.service_items is distinct from old.service_items
        or new.barber_id is distinct from old.barber_id
        or new.shop_id is distinct from old.shop_id
        or new.price_dop is distinct from old.price_dop
        or new.payment_reference is distinct from old.payment_reference
        or new.product_items is distinct from old.product_items
        or new.products_total_dop is distinct from old.products_total_dop then
        raise exception 'No puedes modificar los detalles comerciales de esta cita.'
          using errcode = '42501';
      end if;

      if new.status is distinct from old.status and new.status <> 'cancelled' then
        raise exception 'Solo el establecimiento puede confirmar o avanzar esta cita.'
          using errcode = '42501';
      end if;
    end if;

    return new;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_appointment_server_fields() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Preservar ? y # en claves crudas que no son URLs de Storage
-- ---------------------------------------------------------------------------

create or replace function private.extract_storage_object_key(
  p_raw text,
  p_bucket text,
  p_user_id uuid
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_clean text;
  v_marker text;
  v_pos integer;
  v_key text;
begin
  if p_raw is null or char_length(p_raw) = 0 or p_user_id is null then
    return null;
  end if;

  if strpos(p_raw, '/storage/v1/object/') > 0 or p_raw ~* '^https?://' then
    v_clean := split_part(split_part(p_raw, '?', 1), '#', 1);
  else
    v_clean := p_raw;
  end if;

  if v_clean like 'data:%' then
    return null;
  end if;

  v_marker := '/storage/v1/object/';
  v_pos := strpos(v_clean, v_marker);
  if v_pos > 0 then
    v_key := substr(v_clean, v_pos + char_length(v_marker));
    v_key := regexp_replace(v_key, '^(sign|public|authenticated)/', '');
    if left(v_key, char_length(p_bucket) + 1) <> (p_bucket || '/') then
      return null;
    end if;
    v_key := substr(v_key, char_length(p_bucket) + 2);
  else
    v_key := v_clean;
  end if;

  if v_key ~ '(^|/)\.\.(/|$)'
    or not (v_key ~ ('^' || p_user_id::text || '/[^/]+$')) then
    return null;
  end if;

  return v_key;
end;
$$;

revoke all on function private.extract_storage_object_key(text, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Restringir UPDATE en user_notifications a read_at y redactar sobrevivientes
-- ---------------------------------------------------------------------------

revoke update on public.user_notifications from authenticated;
grant update (read_at) on public.user_notifications to authenticated;

update public.user_notifications n
  set body = 'Actividad de cuenta eliminada.',
      subject_user_id = null
  where n.kind in ('booking', 'order_created')
    and (
      exists (
        select 1 from public.appointments a
        where a.id = n.appointment_id
          and a.client_id is null
          and a.client_name = 'Cuenta eliminada'
      )
      or exists (
        select 1 from public.store_orders o
        where o.id = n.store_order_id
          and o.client_id is null
          and o.client_name = 'Cuenta eliminada'
      )
    );
