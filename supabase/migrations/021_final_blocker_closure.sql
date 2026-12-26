-- Cierre definitivo de casos borde en reservas de inventario, autorización de depósitos,
-- protección de comprobantes y eliminación de cuenta en cascada.

-- ---------------------------------------------------------------------------
-- 1. Limpieza de reservas heredadas fuera de su sucursal o propietario
-- ---------------------------------------------------------------------------

delete from private.appointment_product_reservations r
using public.appointments a, public.barbers b, public.products p
where r.appointment_id = a.id
  and b.id = a.barber_id
  and p.id = r.product_id
  and (
    p.owner_id is distinct from b.owner_id
    or (p.shop_id is not null and p.shop_id is distinct from b.shop_id)
  );

-- ---------------------------------------------------------------------------
-- 2. Guardia de citas usando OLD.barber_id en UPDATE y unión de servicios en INSERT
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
    where r.user_id = v_uid and r.status <> 'pending'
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

    if not coalesce(v_is_staff_or_owner, false) then
      if (jsonb_typeof(coalesce(new.product_items, '[]'::jsonb)) = 'array'
          and jsonb_array_length(coalesce(new.product_items, '[]'::jsonb)) > 0)
        or coalesce(new.products_total_dop, 0) <> 0
        or new.payment_reference is not null
        or new.status in ('called', 'in_service', 'completed') then
        raise exception 'No tienes permiso para establecer estos campos en la cita.'
          using errcode = '42501';
      end if;

      new.shop_id := v_barber_shop;

      -- Une service_id y service_items para impedir ocultar un servicio con depósito.
      with requested_services as (
        select distinct sid
        from (
          select new.service_id as sid
          where new.service_id is not null
          union all
          select (elem->>'serviceId')::uuid as sid
          from jsonb_array_elements(
            case when jsonb_typeof(coalesce(new.service_items, '[]'::jsonb)) = 'array'
                 then new.service_items else '[]'::jsonb end
          ) as elem
          where (elem->>'serviceId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ) s
      )
      select coalesce(sum(sv.deposit_dop) filter (where sv.requires_deposit), 0)::integer
        into v_req_dep
        from public.services sv
        join requested_services rs on rs.sid = sv.id
        where sv.owner_id = v_barber_owner;

      new.deposit_required_dop := coalesce(v_req_dep, 0);
      if new.deposit_required_dop > 0 then
        new.status := 'pending';
      end if;
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Evalúa permisos contra la estación ORIGINAL (OLD.barber_id).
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

-- ---------------------------------------------------------------------------
-- 3. Verificación viva del objeto de comprobante y bloqueo de borrado por cliente
-- ---------------------------------------------------------------------------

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

      if not exists (
        select 1
        from storage.objects o
        where o.bucket_id = 'payment-receipts'
          and o.name = v_appt.deposit_receipt_image
          and (
            o.owner_id = v_appt.client_id::text
            or (o.owner_id is null and o.owner = v_appt.client_id)
          )
          and coalesce(o.version, o.id::text) = v_appt.deposit_receipt_version
      ) then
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

drop policy if exists appointments_delete_owner on public.appointments;
create policy appointments_delete_owner on public.appointments
  for delete to authenticated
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
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Eliminación atómica en cascada, claves exactas sin trim y bloqueo de subidas
-- ---------------------------------------------------------------------------

delete from private.account_deletion_requests r
where not exists (select 1 from auth.users u where u.id = r.user_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'private.account_deletion_requests'::regclass
      and conname = 'account_deletion_requests_user_id_fkey'
  ) then
    alter table private.account_deletion_requests
      add constraint account_deletion_requests_user_id_fkey
        foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
end $$;

create or replace function public.begin_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_objects jsonb := '[]'::jsonb;
begin
  if p_user_id is null then
    raise exception 'Usuario inválido.' using errcode = '22023';
  end if;

  with prev_objs as (
    select
      elem->>'bucket_id' as bucket_id,
      elem->>'name' as name
    from private.account_deletion_requests r,
         jsonb_array_elements(coalesce(r.storage_objects, '[]'::jsonb)) as elem
    where r.user_id = p_user_id
  ),
  owned_objs as (
    select o.bucket_id, o.name
    from storage.objects o
    where o.owner_id = p_user_id::text
       or o.owner = p_user_id
       or (
         o.bucket_id in ('reference-images', 'payment-receipts')
         and (storage.foldername(o.name))[1] = p_user_id::text
       )
  ),
  ref_objs as (
    select 'reference-images'::text as bucket_id,
           private.extract_storage_object_key(a.reference_image, 'reference-images', p_user_id) as name
    from public.appointments a
    where a.client_id = p_user_id and a.reference_image is not null
    union
    select 'payment-receipts'::text as bucket_id,
           private.extract_storage_object_key(a.deposit_receipt_image, 'payment-receipts', p_user_id) as name
    from public.appointments a
    where a.client_id = p_user_id and a.deposit_receipt_image is not null
    union
    select 'payment-receipts'::text as bucket_id,
           private.extract_storage_object_key(a.payment_receipt_image, 'payment-receipts', p_user_id) as name
    from public.appointments a
    where a.client_id = p_user_id and a.payment_receipt_image is not null
    union
    select 'payment-receipts'::text as bucket_id,
           private.extract_storage_object_key(o.payment_receipt_image, 'payment-receipts', p_user_id) as name
    from public.store_orders o
    where o.client_id = p_user_id and o.payment_receipt_image is not null
  ),
  merged as (
    select distinct bucket_id, name
    from (
      select * from prev_objs
      union all
      select * from owned_objs
      union all
      select * from ref_objs
    ) u
    where bucket_id is not null and char_length(bucket_id) > 0
      and name is not null and char_length(name) > 0
      and not (name ~ '(^|/)\.\.(/|$)')
    order by bucket_id, name
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('bucket_id', bucket_id, 'name', name)),
    '[]'::jsonb
  )
  into v_objects
  from merged;

  insert into private.account_deletion_requests (
    user_id, status, storage_objects, last_error, requested_at, updated_at
  )
  values (p_user_id, 'pending', v_objects, null, now(), now())
  on conflict (user_id) do update
    set status = case
          when private.account_deletion_requests.status = 'storage_cleaned' then 'storage_cleaned'
          else 'pending'
        end,
        storage_objects = v_objects,
        last_error = null,
        updated_at = now();

  return jsonb_build_object('storage_objects', v_objects);
end;
$$;

revoke all on function public.begin_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.begin_account_deletion(uuid) to service_role;

create or replace function public.prepare_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders;
  v_names text[] := '{}';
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

  select coalesce(array_agg(distinct lower(btrim(n))), '{}')
    into v_names
    from (
      select p.full_name as n from public.profiles p where p.id = p_user_id
      union all
      select a.client_name from public.appointments a where a.client_id = p_user_id
      union all
      select o.client_name from public.store_orders o where o.client_id = p_user_id
      union all
      select sc.name from public.shop_clients sc where sc.linked_profile_id = p_user_id
    ) s
    where n is not null
      and char_length(btrim(n)) >= 2
      and lower(btrim(n)) <> 'cuenta eliminada';

  update public.profiles
    set account_status = 'suspended'
    where id = p_user_id;

  perform set_config('app.pj_server_appt_write', '1', true);

  select coalesce(array_agg(a.id), '{}') into v_appt_ids
    from public.appointments a where a.client_id = p_user_id;
  select coalesce(array_agg(o.id), '{}') into v_order_ids
    from public.store_orders o where o.client_id = p_user_id;

  update public.appointments
    set status = 'cancelled',
        notes = 'Cita cancelada por eliminación de cuenta.'
    where client_id = p_user_id
      and status in ('pending', 'confirmed', 'called');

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

  update public.user_notifications n
    set body = 'Actividad de cuenta eliminada.'
    where n.user_id <> p_user_id
      and (
        (cardinality(v_appt_ids) > 0 and n.appointment_id = any(v_appt_ids))
        or (cardinality(v_order_ids) > 0 and n.store_order_id = any(v_order_ids))
        or (
          cardinality(v_names) > 0
          and (
            (n.appointment_id is not null and not exists (select 1 from public.appointments a where a.id = n.appointment_id))
            or (n.store_order_id is not null and not exists (select 1 from public.store_orders o where o.id = n.store_order_id))
          )
          and exists (
            select 1 from unnest(v_names) as nm
            where position(nm in lower(n.body)) > 0
          )
        )
      );

  update public.barbers set profile_id = null where profile_id = p_user_id;

  delete from public.mobile_push_installations where user_id = p_user_id;
  delete from public.client_favorites where client_id = p_user_id;
  delete from public.user_notifications where user_id = p_user_id;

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

alter policy reference_images_insert_own on storage.objects
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
  );

alter policy reference_images_update_own on storage.objects
  using (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
  )
  with check (
    bucket_id = 'reference-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
  );

alter policy payment_receipts_insert_own on storage.objects
  with check (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
  );

alter policy payment_receipts_update_own on storage.objects
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      owner_id = (select auth.uid())::text
      or (owner_id is null and owner = (select auth.uid()))
    )
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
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
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.account_status = 'active'
    )
  );
