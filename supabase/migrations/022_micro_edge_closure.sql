-- Cierre final de casos borde en inventario, depósitos, comprobantes,
-- políticas de almacenamiento y eliminación de cuenta.

-- ---------------------------------------------------------------------------
-- 1. Integridad de reservas de inventario verificadas por RPC
-- ---------------------------------------------------------------------------

alter table private.appointment_product_reservations
  add column if not exists verified_by_rpc boolean not null default false;

create or replace function public.reserve_appointment_products(
  p_appointment_id uuid,
  p_items jsonb
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_status text;
  v_appt public.appointments;
  v_barber public.barbers;
  v_owner public.profiles;
  v_requested_count integer;
  v_found_count integer;
  v_merged jsonb;
  v_total integer := 0;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select p.account_status into v_caller_status
  from public.profiles p
  where p.id = v_uid;

  if coalesce(v_caller_status, '') <> 'active'
    or exists (
      select 1 from private.account_deletion_requests r
      where r.user_id = v_uid and r.status <> 'pending'
    ) then
    raise exception 'Tu cuenta no está activa.' using errcode = '42501';
  end if;

  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array'
    or jsonb_array_length(p_items) < 1
    or jsonb_array_length(p_items) > 20 then
    raise exception 'Selecciona entre 1 y 20 productos.' using errcode = '22023';
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'Turno no encontrado.' using errcode = 'P0002';
  end if;

  select * into v_barber from public.barbers where id = v_appt.barber_id;
  if v_appt.client_id is distinct from v_uid
    and v_barber.owner_id is distinct from v_uid
    and v_barber.profile_id is distinct from v_uid then
    raise exception 'No tienes permiso para agregar productos a este turno.' using errcode = '42501';
  end if;

  if v_appt.status not in ('pending', 'confirmed', 'called', 'in_service') then
    raise exception 'Este turno ya no admite productos adicionales.' using errcode = 'check_violation';
  end if;

  select * into v_owner from public.profiles where id = v_barber.owner_id;
  if not found or v_owner.plan_tier not in ('barber_store', 'shop_pro', 'shop_multi') then
    raise exception 'Este local no tiene la tienda habilitada.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as elem
    where not ((elem->>'productId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       or coalesce((elem->>'qty')::integer, 0) < 1
       or coalesce((elem->>'qty')::integer, 0) > 25
  ) then
    raise exception 'Uno o más productos tienen cantidades inválidas (1 a 25).' using errcode = '22023';
  end if;

  with req as (
    select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  )
  select count(*) into v_requested_count from req;

  if exists (
    select 1 from (
      select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) as elem
      group by (elem->>'productId')::uuid
    ) req where req.qty > 25
  ) then
    raise exception 'Máximo 25 unidades por producto.' using errcode = '22023';
  end if;

  perform p.id
  from public.products p
  join (
    select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  ) req on req.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or p.shop_id = v_barber.shop_id)
    and p.active = true
  order by p.id
  for update of p;

  select count(*) into v_found_count
  from public.products p
  join (
    select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  ) req on req.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or p.shop_id = v_barber.shop_id)
    and p.active = true;

  if v_found_count <> v_requested_count then
    raise exception 'Uno o más productos no están disponibles en este local.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.products p
    join (
      select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) as elem
      group by (elem->>'productId')::uuid
    ) req on req.product_id = p.id
    where p.stock_qty < req.qty
  ) then
    raise exception 'Stock insuficiente para uno o más productos.' using errcode = 'check_violation';
  end if;

  with req as (
    select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  )
  update public.products p
    set stock_qty = p.stock_qty - req.qty
    from req
    where p.id = req.product_id;

  with req as (
    select (elem->>'productId')::uuid as product_id, sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  )
  insert into private.appointment_product_reservations (
    appointment_id, product_id, owner_id, qty, status, verified_by_rpc, created_at, updated_at
  )
  select p_appointment_id, req.product_id, v_barber.owner_id, req.qty, 'reserved', true, now(), now()
  from req
  on conflict (appointment_id, product_id) do update
    set owner_id = excluded.owner_id,
        qty = case
          when private.appointment_product_reservations.status = 'reserved'
            then private.appointment_product_reservations.qty + excluded.qty
          else excluded.qty
        end,
        status = 'reserved',
        verified_by_rpc = true,
        updated_at = now();

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'productId', r.product_id::text,
      'name', p.name,
      'qty', r.qty,
      'unitPriceDop', p.price_dop
    ) order by p.name), '[]'::jsonb),
    coalesce(sum(r.qty * p.price_dop), 0)::integer
  into v_merged, v_total
  from private.appointment_product_reservations r
  join public.products p on p.id = r.product_id and p.owner_id = r.owner_id
  where r.appointment_id = p_appointment_id
    and r.status = 'reserved'
    and r.verified_by_rpc = true;

  perform set_config('app.pj_server_appt_write', '1', true);
  update public.appointments
    set product_items = v_merged,
        products_total_dop = v_total,
        products_stock_reserved = (v_total > 0 or jsonb_array_length(v_merged) > 0)
    where id = p_appointment_id
    returning * into v_appt;
  perform set_config('app.pj_server_appt_write', '0', true);

  return v_appt;
end;
$$;

revoke all on function public.reserve_appointment_products(uuid, jsonb) from public, anon;
grant execute on function public.reserve_appointment_products(uuid, jsonb) to authenticated;

create or replace function public.release_appointment_product_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.status = 'completed' and old.status is distinct from 'completed' then
      update private.appointment_product_reservations
        set status = 'consumed', updated_at = now()
        where appointment_id = old.id
          and status = 'reserved'
          and verified_by_rpc = true;
      new.products_stock_reserved := false;
      return new;
    end if;

    if new.status in ('cancelled', 'no_show')
      and old.status not in ('cancelled', 'no_show', 'completed') then
      with locked_products as (
        select p.id, r.qty
        from private.appointment_product_reservations r
        join public.products p on p.id = r.product_id and p.owner_id = r.owner_id
        where r.appointment_id = old.id
          and r.status = 'reserved'
          and r.verified_by_rpc = true
        order by p.id
        for update of p
      )
      update public.products p
        set stock_qty = p.stock_qty + lp.qty
        from locked_products lp
        where p.id = lp.id;

      update private.appointment_product_reservations
        set status = 'released', updated_at = now()
        where appointment_id = old.id
          and status = 'reserved'
          and verified_by_rpc = true;

      new.products_stock_reserved := false;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status not in ('cancelled', 'no_show', 'completed') then
      with locked_products as (
        select p.id, r.qty
        from private.appointment_product_reservations r
        join public.products p on p.id = r.product_id and p.owner_id = r.owner_id
        where r.appointment_id = old.id
          and r.status = 'reserved'
          and r.verified_by_rpc = true
        order by p.id
        for update of p
      )
      update public.products p
        set stock_qty = p.stock_qty + lp.qty
        from locked_products lp
        where p.id = lp.id;

      update private.appointment_product_reservations
        set status = 'released', updated_at = now()
        where appointment_id = old.id
          and status = 'reserved'
          and verified_by_rpc = true;
    end if;
    return old;
  end if;

  return new;
end;
$$;

revoke all on function public.release_appointment_product_stock() from public, anon, authenticated;

do $$
begin
  delete from private.appointment_product_reservations
  where verified_by_rpc = false;

  perform set_config('app.pj_server_appt_write', '1', true);

  update public.appointments a
    set product_items = coalesce((
          select jsonb_agg(jsonb_build_object(
            'productId', r.product_id::text,
            'name', p.name,
            'qty', r.qty,
            'unitPriceDop', p.price_dop
          ) order by p.name)
          from private.appointment_product_reservations r
          join public.products p on p.id = r.product_id and p.owner_id = r.owner_id
          where r.appointment_id = a.id
            and r.verified_by_rpc = true
            and r.status in ('reserved', 'consumed')
        ), '[]'::jsonb),
        products_total_dop = coalesce((
          select sum(r.qty * p.price_dop)::integer
          from private.appointment_product_reservations r
          join public.products p on p.id = r.product_id and p.owner_id = r.owner_id
          where r.appointment_id = a.id
            and r.verified_by_rpc = true
            and r.status in ('reserved', 'consumed')
        ), 0),
        products_stock_reserved = exists (
          select 1
          from private.appointment_product_reservations r2
          where r2.appointment_id = a.id
            and r2.verified_by_rpc = true
            and r2.status = 'reserved'
        )
    where a.products_stock_reserved = true
       or coalesce(a.products_total_dop, 0) <> 0
       or (
         jsonb_typeof(coalesce(a.product_items, '[]'::jsonb)) = 'array'
         and jsonb_array_length(coalesce(a.product_items, '[]'::jsonb)) > 0
       );

  perform set_config('app.pj_server_appt_write', '0', true);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Depósitos, servicios canónicos, bloqueo FOR SHARE y DELETE con referencia
-- ---------------------------------------------------------------------------

do $$
begin
  perform set_config('app.pj_server_appt_write', '1', true);

  update public.appointments a
    set deposit_receipt_version = coalesce(o.version, o.id::text)
    from storage.objects o
    where a.deposit_receipt_image is not null
      and a.deposit_receipt_version is null
      and o.bucket_id = 'payment-receipts'
      and o.name = a.deposit_receipt_image
      and (
        a.client_id is null
        or o.owner_id = a.client_id::text
        or (o.owner_id is null and o.owner = a.client_id)
      );

  perform set_config('app.pj_server_appt_write', '0', true);
end $$;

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

create or replace function public.verify_appointment_deposit(
  p_appointment_id uuid,
  p_verified boolean,
  p_expected_receipt text default null,
  p_expected_version text default null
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

  select * into v_appt from public.appointments where id = p_appointment_id for update;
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

  if coalesce(p_verified, false) then
    if v_appt.deposit_receipt_image is not null then
      if p_expected_receipt is null
        or p_expected_receipt is distinct from v_appt.deposit_receipt_image
        or p_expected_version is null
        or p_expected_version is distinct from v_appt.deposit_receipt_version then
        raise exception 'El comprobante cambió antes de la verificación. Actualiza y revísalo de nuevo.'
          using errcode = '40001';
      end if;

      perform 1
      from storage.objects o
      where o.bucket_id = 'payment-receipts'
        and o.name = v_appt.deposit_receipt_image
        and (
          o.owner_id = v_appt.client_id::text
          or (o.owner_id is null and o.owner = v_appt.client_id)
        )
        and coalesce(o.version, o.id::text) = v_appt.deposit_receipt_version
      for share;

      if not found then
        raise exception 'El comprobante en almacenamiento fue modificado o eliminado.'
          using errcode = '40001';
      end if;
    elsif p_expected_receipt is not null or p_expected_version is not null then
      raise exception 'El comprobante cambió antes de la verificación. Actualiza y revísalo de nuevo.'
        using errcode = '40001';
    end if;
  end if;

  perform set_config('app.pj_server_appt_write', '1', true);
  update public.appointments
    set deposit_verified = coalesce(p_verified, false),
        deposit_paid_dop = case when coalesce(p_verified, false) then deposit_required_dop else 0 end,
        status = case when coalesce(p_verified, false) and status = 'pending' then 'confirmed' else status end
    where id = p_appointment_id
    returning * into v_appt;
  perform set_config('app.pj_server_appt_write', '0', true);

  return v_appt;
end;
$$;

revoke all on function public.verify_appointment_deposit(uuid, boolean, text, text) from public, anon;
grant execute on function public.verify_appointment_deposit(uuid, boolean, text, text) to authenticated;

alter policy appointments_delete_owner on public.appointments
  using (
    exists (
      select 1 from public.barbers b
      where b.id = appointments.barber_id
        and b.owner_id = (select auth.uid())
    )
    or (
      client_id = (select auth.uid())
      and status in ('pending', 'confirmed', 'cancelled')
      and deposit_verified = false
      and deposit_receipt_image is null
      and payment_reference is null
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Eliminación de cuenta, claves exactas, notificaciones y bloqueo en 5 buckets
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

  v_clean := split_part(split_part(p_raw, '?', 1), '#', 1);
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

create or replace function private.can_upload_storage(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null
    and exists (
      select 1 from public.profiles p
      where p.id = p_uid
        and p.account_status = 'active'
    )
    and not exists (
      select 1 from private.account_deletion_requests r
      where r.user_id = p_uid
    );
$$;

revoke all on function private.can_upload_storage(uuid) from public, anon;
grant execute on function private.can_upload_storage(uuid) to authenticated;

alter table public.user_notifications
  add column if not exists subject_user_id uuid;

create index if not exists idx_user_notifications_subject_user
  on public.user_notifications (subject_user_id)
  where subject_user_id is not null;

create or replace function private.capture_user_notification_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_barber public.barbers;
  v_actor uuid := auth.uid();
  v_recipient uuid;
begin
  select * into v_barber from public.barbers where id = new.barber_id;
  if tg_op = 'INSERT' then
    for v_recipient in
      select distinct u.id from unnest(array[v_barber.owner_id, v_barber.profile_id]) as u(id)
      where u.id is not null and u.id is distinct from v_actor
    loop
      insert into public.user_notifications (
        user_id, subject_user_id, kind, title, body, target_route, appointment_id
      ) values (
        v_recipient,
        new.client_id,
        'booking',
        'Nueva cita agendada',
        coalesce(new.client_name, 'Cliente') || ' · ' || coalesce(new.service_name, 'Servicio'),
        '/pro/queue',
        new.id
      );
    end loop;
  elsif tg_op = 'UPDATE' then
    if new.status = 'called' and old.status is distinct from 'called' and new.client_id is not null then
      insert into public.user_notifications (
        user_id, subject_user_id, kind, title, body, target_route, appointment_id
      ) values (
        new.client_id,
        new.client_id,
        'called',
        '¡Es tu turno!',
        'Pasa a ' || coalesce(new.chair_code, 'tu estación') || '.',
        '/client/home',
        new.id
      );
    elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      for v_recipient in
        select distinct u.id from unnest(array[new.client_id, v_barber.owner_id, v_barber.profile_id]) as u(id)
        where u.id is not null and u.id is distinct from v_actor
      loop
        insert into public.user_notifications (
          user_id, subject_user_id, kind, title, body, target_route, appointment_id
        ) values (
          v_recipient,
          new.client_id,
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
        insert into public.user_notifications (
          user_id, subject_user_id, kind, title, body, target_route, appointment_id
        ) values (
          v_recipient,
          new.client_id,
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
    insert into public.user_notifications (
      user_id, subject_user_id, kind, title, body, target_route, store_order_id
    ) values (
      new.owner_id,
      new.client_id,
      'order_created',
      'Nuevo pedido en tienda',
      coalesce(new.order_code, 'Pedido') || ' · ' || coalesce(new.client_name, 'Cliente'),
      '/pro/store?tab=orders',
      new.id
    );
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'ready' and new.client_id is not null and new.client_id is distinct from v_actor then
      insert into public.user_notifications (
        user_id, subject_user_id, kind, title, body, target_route, store_order_id
      ) values (
        new.client_id,
        new.client_id,
        'order_ready',
        'Pedido listo para recoger',
        coalesce(new.order_code, 'Tu pedido') || ' te espera en ' || coalesce(new.shop_name, 'el local') || '.',
        '/client/home',
        new.id
      );
    elsif new.status = 'expired' and new.client_id is not null then
      insert into public.user_notifications (
        user_id, subject_user_id, kind, title, body, target_route, store_order_id
      ) values (
        new.client_id,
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

update public.user_notifications n
  set subject_user_id = a.client_id
  from public.appointments a
  where n.appointment_id = a.id
    and n.subject_user_id is null
    and a.client_id is not null;

update public.user_notifications n
  set subject_user_id = o.client_id
  from public.store_orders o
  where n.store_order_id = o.id
    and n.subject_user_id is null
    and o.client_id is not null;

update public.user_notifications n
  set body = 'Actividad de cuenta eliminada.'
  where n.kind in ('booking', 'order_created')
    and (
      (n.appointment_id is not null and not exists (select 1 from public.appointments a where a.id = n.appointment_id))
      or (n.store_order_id is not null and not exists (select 1 from public.store_orders o where o.id = n.store_order_id))
    );

do $$
begin
  perform set_config('app.pj_server_appt_write', '1', true);

  update public.appointments
    set notes = '',
        client_review_note = null
    where client_id is null
      and client_name = 'Cuenta eliminada'
      and (coalesce(notes, '') <> '' or client_review_note is not null);

  perform set_config('app.pj_server_appt_write', '0', true);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Políticas de subida/actualización en los 5 buckets de Storage
-- ---------------------------------------------------------------------------

alter policy cut_images_insert_own on storage.objects
  with check (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy cut_images_update_own on storage.objects
  using (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  )
  with check (
    bucket_id = 'cut-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy shop_images_insert_own on storage.objects
  with check (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy shop_images_update_own on storage.objects
  using (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  )
  with check (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy reference_images_insert_own on storage.objects
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy reference_images_update_own on storage.objects
  using (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  )
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy payment_receipts_insert_own on storage.objects
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy payment_receipts_update_own on storage.objects
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      owner_id = (select auth.uid())::text
      or (owner_id is null and owner = (select auth.uid()))
    )
    and private.can_upload_storage((select auth.uid()))
    and not exists (
      select 1 from public.appointments a
      where a.deposit_receipt_image = storage.objects.name
        and a.deposit_verified = true
    )
    and not exists (
      select 1 from public.store_orders o
      where o.payment_receipt_image = storage.objects.name
        and o.payment_verified = true
    )
  )
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      owner_id = (select auth.uid())::text
      or (owner_id is null and owner = (select auth.uid()))
    )
    and private.can_upload_storage((select auth.uid()))
  );

alter policy sub_receipts_insert_own on storage.objects
  with check (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

alter policy sub_receipts_update_own on storage.objects
  using (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  )
  with check (
    bucket_id = 'subscription-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.can_upload_storage((select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- 5. Preparación y anonimización modular de eliminación de cuenta
-- ---------------------------------------------------------------------------

create or replace function private.anonymize_deleted_user_records(
  p_user_id uuid,
  p_appt_ids uuid[],
  p_order_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.pj_server_appt_write', '1', true);
  update public.appointments
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
        notes = '',
        client_review_note = null,
        reference_image = null,
        deposit_receipt_image = null,
        deposit_receipt_version = null,
        payment_receipt_image = null
    where client_id = p_user_id;
  perform set_config('app.pj_server_appt_write', '0', true);

  update public.store_orders
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
        payment_receipt_image = null,
        client_note = ''
    where client_id = p_user_id;

  update public.shop_clients
    set linked_profile_id = null,
        name = 'Cuenta eliminada',
        phone = null,
        preferred_cut = '',
        notes = ''
    where linked_profile_id = p_user_id;

  update public.appointment_messages
    set sender_id = null,
        sender_name = 'Cuenta eliminada'
    where sender_id = p_user_id;

  update public.user_notifications
    set body = 'Actividad de cuenta eliminada.',
        subject_user_id = null
    where user_id <> p_user_id
      and (
        subject_user_id = p_user_id
        or (cardinality(p_appt_ids) > 0 and appointment_id = any(p_appt_ids))
        or (cardinality(p_order_ids) > 0 and store_order_id = any(p_order_ids))
      );

  update public.barbers set profile_id = null where profile_id = p_user_id;

  delete from public.mobile_push_installations where user_id = p_user_id;
  delete from public.client_favorites where client_id = p_user_id;
  delete from public.user_notifications where user_id = p_user_id;
end;
$$;

revoke all on function private.anonymize_deleted_user_records(uuid, uuid[], uuid[]) from public, anon, authenticated;

create or replace function public.prepare_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders;
  v_appt_ids uuid[] := '{}';
  v_order_ids uuid[] := '{}';
begin
  if p_user_id is null then
    raise exception 'Usuario inválido.' using errcode = '22023';
  end if;

  perform 1 from public.profiles where id = p_user_id for update;

  if exists (
    select 1
    from storage.objects o
    where o.owner_id = p_user_id::text
       or o.owner = p_user_id
       or (
         o.bucket_id in ('reference-images', 'payment-receipts')
         and (storage.foldername(o.name))[1] = p_user_id::text
       )
  ) then
    raise exception 'Quedan archivos privados por eliminar en Storage.' using errcode = '40001';
  end if;

  update public.profiles
    set account_status = 'suspended'
    where id = p_user_id;

  select coalesce(array_agg(a.id), '{}') into v_appt_ids
    from public.appointments a where a.client_id = p_user_id;
  select coalesce(array_agg(o.id), '{}') into v_order_ids
    from public.store_orders o where o.client_id = p_user_id;

  perform set_config('app.pj_server_appt_write', '1', true);
  update public.appointments
    set status = 'cancelled',
        notes = 'Cita cancelada por eliminación de cuenta.'
    where client_id = p_user_id
      and status in ('pending', 'confirmed', 'called');
  perform set_config('app.pj_server_appt_write', '0', true);

  for v_order in
    select * from public.store_orders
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
        select p.id, lt.qty from public.products p join line_totals lt on lt.product_id = p.id order by p.id for update of p
      )
      update public.products p set stock_qty = p.stock_qty + lp.qty from locked_products lp where p.id = lp.id;
    end if;

    update public.store_orders
      set status = 'cancelled', stock_reserved = false, cancelled_at = now(), cancel_reason = 'Cuenta eliminada por el usuario.'
      where id = v_order.id;
  end loop;

  perform private.anonymize_deleted_user_records(p_user_id, v_appt_ids, v_order_ids);

  insert into private.account_deletion_requests (
    user_id, status, storage_objects, last_error, requested_at, updated_at
  )
  values (p_user_id, 'storage_cleaned', '[]'::jsonb, null, now(), now())
  on conflict (user_id) do update
    set status = 'storage_cleaned',
        last_error = null,
        updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'anonymized_appointments', cardinality(v_appt_ids),
    'anonymized_orders', cardinality(v_order_ids)
  );
end;
$$;

revoke all on function public.prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_account_deletion(uuid) to service_role;
