-- Cierre de hallazgos pendientes de auditoría en reservas de inventario,
-- autorización de depósitos/comprobantes, eliminación de cuenta y avisos de pedidos.

-- ---------------------------------------------------------------------------
-- 1. Versión de comprobante de depósito y relleno inicial del libro de reservas
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column if not exists deposit_receipt_version text;

insert into private.appointment_product_reservations (
  appointment_id, product_id, owner_id, qty, status, created_at, updated_at
)
select
  a.id,
  p.id,
  b.owner_id,
  sum(greatest(0, coalesce((elem->>'qty')::integer, 0)))::integer as qty,
  'reserved',
  now(),
  now()
from public.appointments a
join public.barbers b on b.id = a.barber_id
cross join lateral jsonb_array_elements(coalesce(a.product_items, '[]'::jsonb)) as elem
join public.products p
  on (elem->>'productId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 and p.id = (elem->>'productId')::uuid
 and p.owner_id = b.owner_id
where a.products_stock_reserved = true
  and a.status in ('pending', 'confirmed', 'called', 'in_service')
group by a.id, p.id, b.owner_id
having sum(greatest(0, coalesce((elem->>'qty')::integer, 0))) > 0
on conflict (appointment_id, product_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Reserva de inventario en citas acotada al local del especialista
-- ---------------------------------------------------------------------------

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
    appointment_id, product_id, owner_id, qty, status, created_at, updated_at
  )
  select p_appointment_id, req.product_id, v_barber.owner_id, req.qty, 'reserved', now(), now()
  from req
  on conflict (appointment_id, product_id) do update
    set owner_id = excluded.owner_id,
        qty = case
          when private.appointment_product_reservations.status = 'reserved'
            then private.appointment_product_reservations.qty + excluded.qty
          else excluded.qty
        end,
        status = 'reserved',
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
    and r.status = 'reserved';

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

-- ---------------------------------------------------------------------------
-- 3. Guardia estricta de campos del servidor y máquina de estados de depósito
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

  select b.owner_id,
         b.shop_id,
         (b.owner_id = v_uid or b.profile_id = v_uid)
    into v_barber_owner, v_barber_shop, v_is_staff_or_owner
    from public.barbers b
    where b.id = new.barber_id;

  if tg_op = 'INSERT' then
    if coalesce(new.products_stock_reserved, false) = true
      or coalesce(new.deposit_verified, false) = true
      or coalesce(new.deposit_paid_dop, 0) <> 0
      or new.deposit_receipt_image is not null
      or new.deposit_receipt_version is not null then
      raise exception 'No puedes modificar directamente los campos de reserva o depósito.'
        using errcode = '42501';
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

      new.shop_id := v_barber_shop;

      if jsonb_typeof(coalesce(new.service_items, '[]'::jsonb)) = 'array'
        and jsonb_array_length(coalesce(new.service_items, '[]'::jsonb)) > 0 then
        select coalesce(sum(s.deposit_dop) filter (where s.requires_deposit), 0)::integer
          into v_req_dep
          from public.services s
          where s.owner_id = v_barber_owner
            and s.id in (
              select distinct (elem->>'serviceId')::uuid
              from jsonb_array_elements(new.service_items) as elem
              where (elem->>'serviceId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            );
      elsif new.service_id is not null then
        select case when s.requires_deposit then s.deposit_dop else 0 end
          into v_req_dep
          from public.services s
          where s.id = new.service_id
            and s.owner_id = v_barber_owner;
        v_req_dep := coalesce(v_req_dep, 0);
      end if;

      new.deposit_required_dop := v_req_dep;
      if v_req_dep > 0 then
        new.status := 'pending';
      end if;
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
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
-- 4. Comprobantes ligados al propietario real (owner_id), versión e inmutabilidad
-- ---------------------------------------------------------------------------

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
  v_caller_status text;
  v_appt public.appointments;
  v_receipt text := nullif(btrim(coalesce(p_receipt_path, '')), '');
  v_ref text := nullif(left(btrim(coalesce(p_payment_reference, '')), 120), '');
  v_obj_version text;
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

  if v_receipt is not null then
    if v_receipt ~ '(^|/)\.\.(/|$)'
      or not (v_receipt ~ ('^' || v_uid::text || '/[^/]+$')) then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;

    select coalesce(o.version, o.id::text)
      into v_obj_version
      from storage.objects o
      where o.bucket_id = 'payment-receipts'
        and o.name = v_receipt
        and (storage.foldername(o.name))[1] = v_uid::text
        and (o.owner_id = v_uid::text or (o.owner_id is null and o.owner = v_uid));

    if v_obj_version is null then
      raise exception 'El comprobante indicado no existe o no pertenece a tu cuenta.' using errcode = '42501';
    end if;
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id for update;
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

  if v_appt.deposit_verified then
    raise exception 'El depósito ya fue verificado y no puede editarse.' using errcode = 'check_violation';
  end if;

  perform set_config('app.pj_server_appt_write', '1', true);
  update public.appointments
    set deposit_receipt_image = coalesce(v_receipt, deposit_receipt_image),
        deposit_receipt_version = case when v_receipt is not null then v_obj_version else deposit_receipt_version end,
        payment_reference = coalesce(v_ref, payment_reference)
    where id = p_appointment_id
    returning * into v_appt;
  perform set_config('app.pj_server_appt_write', '0', true);

  return v_appt;
end;
$$;

revoke all on function public.submit_appointment_deposit_proof(uuid, text, text) from public, anon;
grant execute on function public.submit_appointment_deposit_proof(uuid, text, text) to authenticated;

drop function if exists public.verify_appointment_deposit(uuid, boolean);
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
    if (p_expected_receipt is not null and p_expected_receipt is distinct from v_appt.deposit_receipt_image)
      or (p_expected_version is not null and p_expected_version is distinct from v_appt.deposit_receipt_version) then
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

alter policy payment_receipts_select_deposit_owner on storage.objects
  using (
    bucket_id = 'payment-receipts'
    and exists (
      select 1
      from public.appointments a
      join public.barbers b on b.id = a.barber_id
      where b.owner_id = (select auth.uid())
        and a.client_id is not null
        and (storage.foldername(storage.objects.name))[1] = a.client_id::text
        and (
          storage.objects.owner_id = a.client_id::text
          or (storage.objects.owner_id is null and storage.objects.owner = a.client_id)
        )
        and a.deposit_receipt_image = storage.objects.name
    )
  );

alter policy payment_receipts_select_store_order_owner on storage.objects
  using (
    bucket_id = 'payment-receipts'
    and exists (
      select 1
      from public.store_orders o
      where o.owner_id = (select auth.uid())
        and o.client_id is not null
        and (storage.foldername(storage.objects.name))[1] = o.client_id::text
        and (
          storage.objects.owner_id = o.client_id::text
          or (storage.objects.owner_id is null and storage.objects.owner = o.client_id)
        )
        and o.payment_receipt_image = storage.objects.name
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
  );

alter policy payment_receipts_delete_own on storage.objects
  using (
    bucket_id = 'payment-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      owner_id = (select auth.uid())::text
      or (owner_id is null and owner = (select auth.uid()))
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
  );

-- ---------------------------------------------------------------------------
-- 5. Eliminación de cuenta completa (owner_id, bloqueo post-prepare, shop_clients)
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
  if p_raw is null or btrim(p_raw) = '' or p_user_id is null then
    return null;
  end if;

  v_clean := split_part(split_part(btrim(p_raw), '?', 1), '#', 1);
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
    where bucket_id is not null and btrim(bucket_id) <> ''
      and name is not null and btrim(name) <> ''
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
  v_full_name text;
  v_appt_ids uuid[] := '{}';
  v_order_ids uuid[] := '{}';
begin
  if p_user_id is null then
    raise exception 'Usuario inválido.' using errcode = '22023';
  end if;

  select p.full_name into v_full_name
  from public.profiles p
  where p.id = p_user_id
  for update;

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

  -- Bloquea nuevas escrituras mientras se elimina la cuenta en autenticación.
  update public.profiles
    set account_status = 'suspended'
    where id = p_user_id;

  perform set_config('app.pj_server_appt_write', '1', true);

  select coalesce(array_agg(a.id), '{}')
    into v_appt_ids
    from public.appointments a
    where a.client_id = p_user_id;

  select coalesce(array_agg(o.id), '{}')
    into v_order_ids
    from public.store_orders o
    where o.client_id = p_user_id;

  update public.appointments
    set status = 'cancelled',
        notes = 'Cita cancelada por eliminación de cuenta.'
    where client_id = p_user_id
      and status in ('pending', 'confirmed', 'called');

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

  update public.appointments
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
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
          v_full_name is not null
          and char_length(btrim(v_full_name)) >= 2
          and n.appointment_id is not null
          and not exists (select 1 from public.appointments a where a.id = n.appointment_id)
          and position(lower(btrim(v_full_name)) in lower(n.body)) > 0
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

-- ---------------------------------------------------------------------------
-- 6. Comprobante de pedido ligado a owner_id y avisos tolerantes a client_id NULL
-- ---------------------------------------------------------------------------

create or replace function public.update_store_order_payment_proof(
  p_order_id uuid,
  p_payment_method text,
  p_payment_reference text default null,
  p_payment_receipt_image text default null
)
returns public.store_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_status text;
  v_order public.store_orders;
  v_method text := coalesce(nullif(btrim(p_payment_method), ''), 'transfer');
  v_receipt text := nullif(btrim(coalesce(p_payment_receipt_image, '')), '');
  v_ref text := nullif(left(btrim(coalesce(p_payment_reference, '')), 120), '');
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

  if v_method not in ('cash', 'transfer', 'card') then
    raise exception 'Método de pago inválido.' using errcode = '22023';
  end if;

  if v_receipt is not null then
    if v_receipt ~ '(^|/)\.\.(/|$)'
      or not (v_receipt ~ ('^' || v_uid::text || '/[^/]+$')) then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;

    if not exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'payment-receipts'
        and o.name = v_receipt
        and (storage.foldername(o.name))[1] = v_uid::text
        and (o.owner_id = v_uid::text or (o.owner_id is null and o.owner = v_uid))
    ) then
      raise exception 'El comprobante indicado no existe o no pertenece a tu cuenta.' using errcode = '42501';
    end if;
  end if;

  select * into v_order from public.store_orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if v_order.client_id is distinct from v_uid then
    raise exception 'No tienes permiso para actualizar este pedido.' using errcode = '42501';
  end if;

  if v_order.status not in ('pending', 'confirmed', 'ready') then
    raise exception 'Este pedido ya no admite cambios de pago.' using errcode = 'check_violation';
  end if;

  if v_order.payment_verified then
    raise exception 'El pago ya fue verificado y no puede editarse.' using errcode = 'check_violation';
  end if;

  update public.store_orders
    set payment_method = v_method,
        payment_reference = coalesce(v_ref, payment_reference),
        payment_receipt_image = coalesce(v_receipt, payment_receipt_image)
    where id = p_order_id
    returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.update_store_order_payment_proof(uuid, text, text, text) from public, anon;
grant execute on function public.update_store_order_payment_proof(uuid, text, text, text) to authenticated;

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
    if new.status = 'ready' and new.client_id is not null and new.client_id is distinct from v_actor then
      insert into public.user_notifications (user_id, kind, title, body, target_route, store_order_id)
      values (
        new.client_id,
        'order_ready',
        'Pedido listo para recoger',
        coalesce(new.order_code, 'Tu pedido') || ' te espera en ' || coalesce(new.shop_name, 'el local') || '.',
        '/client/home',
        new.id
      );
    elsif new.status = 'expired' and new.client_id is not null then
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
