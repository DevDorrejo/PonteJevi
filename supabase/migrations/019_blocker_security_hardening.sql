-- Endurecimiento de seguridad para reservas de inventario en citas,
-- autorización de depósitos y comprobantes, eliminación de cuenta reintentable
-- y validación segura ante nulos en pedidos de tienda.

-- ---------------------------------------------------------------------------
-- 1. Reservas de inventario de citas controladas por el servidor
-- ---------------------------------------------------------------------------

create table if not exists private.appointment_product_reservations (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  qty integer not null check (qty > 0),
  status text not null default 'reserved'
    check (status in ('reserved', 'consumed', 'released')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (appointment_id, product_id)
);

revoke all on private.appointment_product_reservations from public, anon, authenticated;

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

  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array'
    or jsonb_array_length(p_items) < 1
    or jsonb_array_length(p_items) > 20 then
    raise exception 'Selecciona entre 1 y 20 productos.' using errcode = '22023';
  end if;

  select * into v_appt
  from public.appointments
  where id = p_appointment_id
  for update;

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
    select
      (elem->>'productId')::uuid as product_id,
      sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  )
  select count(*) into v_requested_count from req;

  if exists (
    select 1
    from (
      select
        (elem->>'productId')::uuid as product_id,
        sum((elem->>'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) as elem
      group by (elem->>'productId')::uuid
    ) req
    where req.qty > 25
  ) then
    raise exception 'Máximo 25 unidades por producto.' using errcode = '22023';
  end if;

  perform p.id
  from public.products p
  join (
    select
      (elem->>'productId')::uuid as product_id,
      sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  ) req on req.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or v_appt.shop_id is null or p.shop_id = v_appt.shop_id)
    and p.active = true
  order by p.id
  for update of p;

  select count(*) into v_found_count
  from public.products p
  join (
    select
      (elem->>'productId')::uuid as product_id,
      sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  ) req on req.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or v_appt.shop_id is null or p.shop_id = v_appt.shop_id)
    and p.active = true;

  if v_found_count <> v_requested_count then
    raise exception 'Uno o más productos no están disponibles en este local.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.products p
    join (
      select
        (elem->>'productId')::uuid as product_id,
        sum((elem->>'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) as elem
      group by (elem->>'productId')::uuid
    ) req on req.product_id = p.id
    where p.stock_qty < req.qty
  ) then
    raise exception 'Stock insuficiente para uno o más productos.' using errcode = 'check_violation';
  end if;

  with req as (
    select
      (elem->>'productId')::uuid as product_id,
      sum((elem->>'qty')::integer)::integer as qty
    from jsonb_array_elements(p_items) as elem
    group by (elem->>'productId')::uuid
  )
  update public.products p
    set stock_qty = p.stock_qty - req.qty
    from req
    where p.id = req.product_id;

  with req as (
    select
      (elem->>'productId')::uuid as product_id,
      sum((elem->>'qty')::integer)::integer as qty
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
          and status = 'reserved';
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
          and status = 'reserved';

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
          and status = 'reserved';
    end if;
    return old;
  end if;

  return new;
end;
$$;

revoke all on function public.release_appointment_product_stock() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Protección de columnas del servidor en citas y comprobantes ligados al cliente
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

  if tg_op = 'INSERT' then
    if coalesce(new.products_stock_reserved, false) = true
      or coalesce(new.deposit_verified, false) = true
      or coalesce(new.deposit_paid_dop, 0) <> 0
      or new.deposit_receipt_image is not null then
      raise exception 'No puedes modificar directamente los campos de reserva o depósito.'
        using errcode = '42501';
    end if;

    select b.owner_id,
           (b.owner_id = v_uid or b.profile_id = v_uid)
      into v_barber_owner, v_is_staff_or_owner
      from public.barbers b
      where b.id = new.barber_id;

    if not coalesce(v_is_staff_or_owner, false) then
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
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.products_stock_reserved is distinct from old.products_stock_reserved
      or new.deposit_verified is distinct from old.deposit_verified
      or new.deposit_paid_dop is distinct from old.deposit_paid_dop
      or new.deposit_receipt_image is distinct from old.deposit_receipt_image
      or new.deposit_required_dop is distinct from old.deposit_required_dop then
      raise exception 'Los campos de reserva y depósito solo pueden actualizarse mediante las acciones autorizadas.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_appointment_server_fields() from public, anon, authenticated;

-- Prefijo trg_00 para ejecutarse antes de trg_appointments_release_product_stock.
drop trigger if exists trg_00_guard_appointment_server_fields on public.appointments;
create trigger trg_00_guard_appointment_server_fields
  before insert or update on public.appointments
  for each row execute function private.guard_appointment_server_fields();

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
      or not (v_receipt ~ ('^' || v_uid::text || '/[^/]+$')) then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;

    if not exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'payment-receipts'
        and o.name = v_receipt
        and (storage.foldername(o.name))[1] = v_uid::text
    ) then
      raise exception 'El comprobante indicado no existe o no pertenece a tu cuenta.' using errcode = '42501';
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

  if v_appt.deposit_verified then
    raise exception 'El depósito ya fue verificado y no puede editarse.' using errcode = 'check_violation';
  end if;

  perform set_config('app.pj_server_appt_write', '1', true);

  update public.appointments
    set deposit_receipt_image = coalesce(v_receipt, deposit_receipt_image),
        payment_reference = coalesce(v_ref, payment_reference)
    where id = p_appointment_id
    returning * into v_appt;

  perform set_config('app.pj_server_appt_write', '0', true);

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

  perform set_config('app.pj_server_appt_write', '1', true);

  update public.appointments
    set deposit_verified = coalesce(p_verified, false),
        deposit_paid_dop = case when coalesce(p_verified, false) then deposit_required_dop else 0 end,
        status = case
          when coalesce(p_verified, false) and status = 'pending' then 'confirmed'
          else status
        end
    where id = p_appointment_id
    returning * into v_appt;

  perform set_config('app.pj_server_appt_write', '0', true);

  return v_appt;
end;
$$;

revoke all on function public.verify_appointment_deposit(uuid, boolean) from public, anon;
grant execute on function public.verify_appointment_deposit(uuid, boolean) to authenticated;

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
        and a.client_id is not null
        and (storage.foldername(storage.objects.name))[1] = a.client_id::text
        and a.deposit_receipt_image = storage.objects.name
    )
  );

drop policy if exists payment_receipts_select_store_order_owner on storage.objects;
create policy payment_receipts_select_store_order_owner on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-receipts'
    and exists (
      select 1
      from public.store_orders o
      where o.owner_id = (select auth.uid())
        and o.client_id is not null
        and (storage.foldername(storage.objects.name))[1] = o.client_id::text
        and o.payment_receipt_image = storage.objects.name
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Eliminación de cuenta reintentable (Storage primero) y anonimización completa
-- ---------------------------------------------------------------------------

create table if not exists private.account_deletion_requests (
  user_id uuid primary key,
  status text not null default 'pending'
    check (status in ('pending', 'storage_cleaned', 'completed')),
  storage_objects jsonb not null default '[]'::jsonb,
  last_error text,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

revoke all on private.account_deletion_requests from public, anon, authenticated;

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

  if position('..' in v_key) > 0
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
    where o.owner = p_user_id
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
      and position('..' in name) = 0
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

create or replace function public.record_account_deletion_error(
  p_user_id uuid,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.account_deletion_requests
    set last_error = left(coalesce(p_error, 'Error'), 500),
        updated_at = now()
    where user_id = p_user_id;
end;
$$;

revoke all on function public.record_account_deletion_error(uuid, text) from public, anon, authenticated;
grant execute on function public.record_account_deletion_error(uuid, text) to service_role;

create or replace function public.complete_account_deletion(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.account_deletion_requests where user_id = p_user_id;
end;
$$;

revoke all on function public.complete_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.complete_account_deletion(uuid) to service_role;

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

  -- Serializa contra pedidos o citas concurrentes del mismo usuario.
  perform 1 from public.profiles where id = p_user_id for update;

  if exists (
    select 1
    from storage.objects o
    where o.owner = p_user_id
       or (
         o.bucket_id in ('reference-images', 'payment-receipts')
         and (storage.foldername(o.name))[1] = p_user_id::text
       )
  ) then
    raise exception 'Quedan archivos privados por eliminar en Storage.' using errcode = '40001';
  end if;

  perform set_config('app.pj_server_appt_write', '1', true);

  select coalesce(array_agg(a.id), '{}')
    into v_appt_ids
    from public.appointments a
    where a.client_id = p_user_id;

  select coalesce(array_agg(o.id), '{}')
    into v_order_ids
    from public.store_orders o
    where o.client_id = p_user_id;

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

  -- Anonimiza historial y copias derivadas conservando datos contables.
  update public.appointments
    set client_id = null,
        client_name = 'Cuenta eliminada',
        client_phone = null,
        reference_image = null,
        deposit_receipt_image = null,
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

  update public.appointment_messages
    set sender_id = null,
        sender_name = 'Cuenta eliminada'
    where sender_id = p_user_id;

  if cardinality(v_appt_ids) > 0 or cardinality(v_order_ids) > 0 then
    update public.user_notifications
      set body = 'Actividad de cuenta eliminada.'
      where user_id <> p_user_id
        and (
          (cardinality(v_appt_ids) > 0 and appointment_id = any(v_appt_ids))
          or (cardinality(v_order_ids) > 0 and store_order_id = any(v_order_ids))
        );
  end if;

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
-- 4. Autorización segura ante nulos y bloqueo de edición tras verificación en pedidos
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
  v_order public.store_orders;
  v_method text := coalesce(nullif(btrim(p_payment_method), ''), 'transfer');
  v_receipt text := nullif(btrim(coalesce(p_payment_receipt_image, '')), '');
  v_ref text := nullif(left(btrim(coalesce(p_payment_reference, '')), 120), '');
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  if v_method not in ('cash', 'transfer', 'card') then
    raise exception 'Método de pago inválido.' using errcode = '22023';
  end if;

  if v_receipt is not null then
    if position('..' in v_receipt) > 0
      or not (v_receipt ~ ('^' || v_uid::text || '/[^/]+$')) then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;

    if not exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'payment-receipts'
        and o.name = v_receipt
        and (storage.foldername(o.name))[1] = v_uid::text
    ) then
      raise exception 'El comprobante indicado no existe o no pertenece a tu cuenta.' using errcode = '42501';
    end if;
  end if;

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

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

create or replace function public.transition_store_order_status(
  p_order_id uuid,
  p_next_status text,
  p_payment_method text default null,
  p_payment_reference text default null,
  p_payment_verified boolean default null,
  p_cancel_reason text default null
)
returns public.store_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.store_orders;
  v_is_client boolean;
  v_is_owner boolean;
  v_target text := coalesce(nullif(btrim(p_next_status), ''), '');
  v_method text := nullif(btrim(coalesce(p_payment_method, '')), '');
  v_ref text := nullif(left(btrim(coalesce(p_payment_reference, '')), 120), '');
  v_reason text := nullif(left(btrim(coalesce(p_cancel_reason, '')), 240), '');
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  v_is_client := (v_order.client_id is not null and v_order.client_id = v_uid);
  v_is_owner := (v_order.owner_id is not null and v_order.owner_id = v_uid);
  if not v_is_client and not v_is_owner then
    raise exception 'No tienes permiso para modificar este pedido.' using errcode = '42501';
  end if;

  if v_order.status in ('completed', 'cancelled', 'expired') then
    raise exception 'Este pedido ya fue cerrado.' using errcode = 'check_violation';
  end if;

  if v_method is not null and v_method not in ('cash', 'transfer', 'card') then
    raise exception 'Método de pago inválido.' using errcode = '22023';
  end if;

  if v_is_client and not v_is_owner then
    if v_target <> 'cancelled' then
      raise exception 'Solo puedes cancelar un pedido pendiente.' using errcode = '42501';
    end if;
    p_payment_verified := null;
    v_method := null;
    v_ref := null;
  else
    if v_target not in ('pending', 'confirmed', 'ready', 'completed', 'cancelled') then
      raise exception 'Estado de pedido inválido.' using errcode = '22023';
    end if;
  end if;

  if v_target = 'cancelled' and v_order.stock_reserved then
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
    set status = v_target,
        payment_method = coalesce(v_method, payment_method),
        payment_reference = coalesce(v_ref, payment_reference),
        payment_verified = coalesce(p_payment_verified, payment_verified),
        stock_reserved = case when v_target in ('cancelled', 'completed') then false else stock_reserved end,
        ready_at = case when v_target = 'ready' then coalesce(ready_at, now()) else ready_at end,
        expires_at = case when v_target = 'ready' then greatest(expires_at, now() + interval '48 hours') else expires_at end,
        completed_at = case when v_target = 'completed' then now() else completed_at end,
        cancelled_at = case when v_target = 'cancelled' then now() else cancelled_at end,
        cancel_reason = case when v_target = 'cancelled' then coalesce(v_reason, cancel_reason) else cancel_reason end
    where id = p_order_id
    returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.transition_store_order_status(uuid, text, text, text, boolean, text) from public, anon;
grant execute on function public.transition_store_order_status(uuid, text, text, text, boolean, text) to authenticated;
