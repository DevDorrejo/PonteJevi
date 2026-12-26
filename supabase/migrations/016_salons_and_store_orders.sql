-- Salones de belleza y barberías unisex, reseñas públicas y pedidos de tienda para recoger.
-- Incluye reserva atómica de inventario, vencimiento automático de reservas sin pago verificado
-- y extensión de notificaciones móviles para eventos de tienda.

-- ---------------------------------------------------------------------------
-- 1. Extensiones de vertical (barbería / salón / unisex) y servicios
-- ---------------------------------------------------------------------------

alter table public.shops
  add column if not exists business_type text not null default 'barbershop'
    check (business_type in ('barbershop', 'salon', 'unisex'));

alter table public.barbers
  add column if not exists role_title text;

alter table public.services
  add column if not exists price_type text not null default 'fixed'
    check (price_type in ('fixed', 'from', 'quote'));

alter table public.appointments
  add column if not exists products_stock_reserved boolean not null default false;

alter table public.appointments
  add column if not exists client_rating integer
    check (client_rating is null or (client_rating >= 1 and client_rating <= 5));

alter table public.appointments
  add column if not exists client_review_note text;

-- Amplía el tope de duración de 240 a 600 minutos para tratamientos largos de salón.
do $$
declare
  c record;
begin
  for c in
    select con.conname, rel.relname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname in ('services', 'appointments')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%duration_minutes%'
  loop
    execute format('alter table public.%I drop constraint if exists %I', c.relname, c.conname);
  end loop;
end $$;

alter table public.services
  add constraint services_duration_minutes_check
    check (duration_minutes >= 5 and duration_minutes <= 600);

alter table public.appointments
  add constraint appointments_duration_minutes_check
    check (duration_minutes >= 5 and duration_minutes <= 600);

-- ---------------------------------------------------------------------------
-- 2. Liberación automática de inventario al cancelar, ausentarse o eliminar cita
-- ---------------------------------------------------------------------------

create or replace function public.release_appointment_product_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_should_release boolean := false;
begin
  if not coalesce(old.products_stock_reserved, false) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    v_should_release := true;
  elsif tg_op = 'UPDATE'
    and new.status in ('cancelled', 'no_show')
    and old.status not in ('cancelled', 'no_show', 'completed') then
    v_should_release := true;
  end if;

  if not v_should_release then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  with line_totals as (
    select
      (elem->>'productId')::uuid as product_id,
      sum(greatest(0, coalesce((elem->>'qty')::integer, 0)))::integer as qty
    from jsonb_array_elements(coalesce(old.product_items, '[]'::jsonb)) as elem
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

  if tg_op = 'UPDATE' then
    new.products_stock_reserved := false;
    return new;
  end if;

  return old;
end;
$$;

revoke all on function public.release_appointment_product_stock() from public, anon, authenticated;

drop trigger if exists trg_appointments_release_product_stock on public.appointments;
create trigger trg_appointments_release_product_stock
  before update or delete on public.appointments
  for each row execute function public.release_appointment_product_stock();

-- ---------------------------------------------------------------------------
-- 3. Reseñas públicas sin datos personales
-- ---------------------------------------------------------------------------

create or replace function public.get_shop_public_reviews(
  p_shop_id uuid,
  p_limit integer default 20
)
returns table (
  id uuid,
  barber_id uuid,
  barber_name text,
  service_name text,
  reviewer_name text,
  rating integer,
  review_note text,
  completed_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select
    a.id,
    a.barber_id,
    coalesce(b.name, 'Especialista') as barber_name,
    a.service_name,
    coalesce(nullif(split_part(btrim(a.client_name), ' ', 1), ''), 'Cliente') as reviewer_name,
    a.client_rating as rating,
    nullif(btrim(coalesce(a.client_review_note, '')), '') as review_note,
    coalesce(a.completed_at, a.updated_at) as completed_at
  from public.appointments a
  left join public.barbers b on b.id = a.barber_id
  where a.shop_id = p_shop_id
    and a.status = 'completed'
    and a.client_rating is not null
  order by coalesce(a.completed_at, a.updated_at) desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke all on function public.get_shop_public_reviews(uuid, integer) from public;
grant execute on function public.get_shop_public_reviews(uuid, integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Tabla de pedidos de tienda (recoger en local) y RLS estricto
-- ---------------------------------------------------------------------------

create table if not exists public.store_orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null,
  client_id uuid not null references public.profiles (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete cascade,
  client_name text not null,
  client_phone text,
  shop_name text not null,
  items jsonb not null default '[]'::jsonb,
  total_dop integer not null check (total_dop >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'ready', 'completed', 'cancelled', 'expired')),
  stock_reserved boolean not null default true,
  payment_method text not null default 'cash'
    check (payment_method in ('cash', 'transfer', 'card')),
  payment_reference text,
  payment_receipt_image text,
  payment_verified boolean not null default false,
  client_note text not null default '',
  cancel_reason text,
  expires_at timestamptz not null,
  ready_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_store_orders_client_created
  on public.store_orders (client_id, created_at desc);

create index if not exists idx_store_orders_owner_status_created
  on public.store_orders (owner_id, status, created_at desc);

create index if not exists idx_store_orders_shop_status
  on public.store_orders (shop_id, status);

create index if not exists idx_store_orders_expirable
  on public.store_orders (expires_at)
  where status in ('pending', 'confirmed', 'ready') and payment_verified = false;

drop trigger if exists trg_store_orders_updated_at on public.store_orders;
create trigger trg_store_orders_updated_at
  before update on public.store_orders
  for each row execute function public.set_updated_at();

alter table public.store_orders enable row level security;
revoke all on public.store_orders from public, anon, authenticated;
grant select on public.store_orders to authenticated;

drop policy if exists store_orders_select_participant on public.store_orders;
create policy store_orders_select_participant on public.store_orders
  for select to authenticated
  using (
    client_id = (select auth.uid())
    or owner_id = (select auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 5. Resumen público de tiendas activas y RPCs atómicas de pedido / reserva
-- ---------------------------------------------------------------------------

create or replace function public.get_storefront_summary()
returns table (
  shop_id uuid,
  owner_id uuid,
  product_count integer
)
language sql
security definer
set search_path = ''
as $$
  select
    s.id as shop_id,
    s.owner_id,
    count(p.id)::integer as product_count
  from public.shops s
  join public.profiles owner_profile on owner_profile.id = s.owner_id
  join public.products p
    on p.owner_id = s.owner_id
   and (p.shop_id is null or p.shop_id = s.id)
   and p.active = true
   and p.stock_qty > 0
  where owner_profile.account_status = 'active'
    and owner_profile.plan_tier in ('barber_store', 'shop_pro', 'shop_multi')
  group by s.id, s.owner_id;
$$;

revoke all on function public.get_storefront_summary() from public;
grant execute on function public.get_storefront_summary() to anon, authenticated;

create or replace function public.create_store_order(
  p_shop_id uuid,
  p_items jsonb,
  p_payment_method text default 'cash',
  p_client_note text default ''
)
returns public.store_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.profiles;
  v_shop public.shops;
  v_owner public.profiles;
  v_method text := coalesce(nullif(btrim(p_payment_method), ''), 'cash');
  v_note text := left(coalesce(btrim(p_client_note), ''), 400);
  v_requested_count integer;
  v_found_count integer;
  v_total integer := 0;
  v_items_json jsonb := '[]'::jsonb;
  v_order public.store_orders;
  v_code text;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión para realizar un pedido.' using errcode = '42501';
  end if;

  select * into v_client from public.profiles where id = v_uid;
  if not found or v_client.account_status <> 'active' then
    raise exception 'Tu cuenta no está activa.' using errcode = '42501';
  end if;

  if v_method not in ('cash', 'transfer', 'card') then
    raise exception 'Método de pago inválido.' using errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' then
    raise exception 'Selecciona al menos un producto.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then
    raise exception 'El pedido debe incluir entre 1 y 20 líneas de productos.' using errcode = '22023';
  end if;

  select * into v_shop from public.shops where id = p_shop_id;
  if not found then
    raise exception 'El local seleccionado no existe.' using errcode = 'P0002';
  end if;

  select * into v_owner from public.profiles where id = v_shop.owner_id;
  if not found
    or v_owner.account_status <> 'active'
    or v_owner.plan_tier not in ('barber_store', 'shop_pro', 'shop_multi') then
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

  create temporary table if not exists _pj_order_req (
    product_id uuid primary key,
    qty integer not null
  ) on commit drop;
  truncate table _pj_order_req;

  insert into _pj_order_req (product_id, qty)
  select
    (elem->>'productId')::uuid,
    sum((elem->>'qty')::integer)::integer
  from jsonb_array_elements(p_items) as elem
  group by (elem->>'productId')::uuid;

  select count(*) into v_requested_count from _pj_order_req;
  if exists (select 1 from _pj_order_req where qty > 25) then
    raise exception 'Máximo 25 unidades por producto.' using errcode = '22023';
  end if;

  perform p.id
  from public.products p
  join _pj_order_req r on r.product_id = p.id
  where p.owner_id = v_shop.owner_id
    and (p.shop_id is null or p.shop_id = v_shop.id)
    and p.active = true
  order by p.id
  for update of p;

  select count(*) into v_found_count
  from public.products p
  join _pj_order_req r on r.product_id = p.id
  where p.owner_id = v_shop.owner_id
    and (p.shop_id is null or p.shop_id = v_shop.id)
    and p.active = true;

  if v_found_count <> v_requested_count then
    raise exception 'Uno o más productos ya no están disponibles en este local.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.products p
    join _pj_order_req r on r.product_id = p.id
    where p.stock_qty < r.qty
  ) then
    raise exception 'No hay existencias suficientes para uno o más productos.' using errcode = 'check_violation';
  end if;

  select
    coalesce(sum(p.price_dop * r.qty), 0)::integer,
    coalesce(jsonb_agg(jsonb_build_object(
      'productId', p.id,
      'name', p.name,
      'qty', r.qty,
      'unitPriceDop', p.price_dop,
      'imageUrl', coalesce(p.photos[1], p.image_url)
    ) order by p.name), '[]'::jsonb)
  into v_total, v_items_json
  from public.products p
  join _pj_order_req r on r.product_id = p.id;

  update public.products p
    set stock_qty = p.stock_qty - r.qty
    from _pj_order_req r
    where p.id = r.product_id;

  v_code := 'PJ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.store_orders (
    order_code,
    client_id,
    owner_id,
    shop_id,
    client_name,
    client_phone,
    shop_name,
    items,
    total_dop,
    status,
    stock_reserved,
    payment_method,
    client_note,
    expires_at
  )
  values (
    v_code,
    v_uid,
    v_shop.owner_id,
    v_shop.id,
    v_client.full_name,
    v_client.phone,
    v_shop.name,
    v_items_json,
    v_total,
    'pending',
    true,
    v_method,
    v_note,
    now() + interval '48 hours'
  )
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.create_store_order(uuid, jsonb, text, text) from public, anon;
grant execute on function public.create_store_order(uuid, jsonb, text, text) to authenticated;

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
      or left(v_receipt, length(v_uid::text) + 1) <> (v_uid::text || '/') then
      raise exception 'Ruta de comprobante inválida.' using errcode = '42501';
    end if;
  end if;

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido no encontrado.' using errcode = 'P0002';
  end if;

  if v_order.client_id <> v_uid then
    raise exception 'No tienes permiso para actualizar este pedido.' using errcode = '42501';
  end if;

  if v_order.status not in ('pending', 'confirmed', 'ready') then
    raise exception 'Este pedido ya no admite cambios de pago.' using errcode = 'check_violation';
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

  v_is_client := v_order.client_id = v_uid;
  v_is_owner := v_order.owner_id = v_uid;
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
  if v_appt.client_id is distinct from v_uid and v_barber.owner_id is distinct from v_uid then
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

  create temporary table if not exists _pj_appt_req (
    product_id uuid primary key,
    qty integer not null
  ) on commit drop;
  truncate table _pj_appt_req;

  insert into _pj_appt_req (product_id, qty)
  select
    (elem->>'productId')::uuid,
    sum((elem->>'qty')::integer)::integer
  from jsonb_array_elements(p_items) as elem
  group by (elem->>'productId')::uuid;

  select count(*) into v_requested_count from _pj_appt_req;

  perform p.id
  from public.products p
  join _pj_appt_req r on r.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or v_appt.shop_id is null or p.shop_id = v_appt.shop_id)
    and p.active = true
  order by p.id
  for update of p;

  select count(*) into v_found_count
  from public.products p
  join _pj_appt_req r on r.product_id = p.id
  where p.owner_id = v_barber.owner_id
    and (p.shop_id is null or v_appt.shop_id is null or p.shop_id = v_appt.shop_id)
    and p.active = true;

  if v_found_count <> v_requested_count then
    raise exception 'Uno o más productos no están disponibles en este local.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.products p
    join _pj_appt_req r on r.product_id = p.id
    where p.stock_qty < r.qty
  ) then
    raise exception 'Stock insuficiente para uno o más productos.' using errcode = 'check_violation';
  end if;

  update public.products p
    set stock_qty = p.stock_qty - r.qty
    from _pj_appt_req r
    where p.id = r.product_id;

  with existing_lines as (
    select
      (elem->>'productId') as product_id,
      elem->>'name' as name,
      greatest(0, coalesce((elem->>'qty')::integer, 0)) as qty,
      greatest(0, coalesce((elem->>'unitPriceDop')::integer, 0)) as unit_price_dop
    from jsonb_array_elements(coalesce(v_appt.product_items, '[]'::jsonb)) as elem
  ),
  added_lines as (
    select
      p.id::text as product_id,
      p.name,
      r.qty,
      p.price_dop as unit_price_dop
    from public.products p
    join _pj_appt_req r on r.product_id = p.id
  ),
  combined as (
    select
      product_id,
      max(name) as name,
      sum(qty)::integer as qty,
      max(unit_price_dop)::integer as unit_price_dop
    from (
      select * from existing_lines
      union all
      select * from added_lines
    ) s
    group by product_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'productId', product_id,
      'name', name,
      'qty', qty,
      'unitPriceDop', unit_price_dop
    ) order by name), '[]'::jsonb),
    coalesce(sum(qty * unit_price_dop), 0)::integer
  into v_merged, v_total
  from combined;

  update public.appointments
    set product_items = v_merged,
        products_total_dop = v_total,
        products_stock_reserved = true
    where id = p_appointment_id
    returning * into v_appt;

  return v_appt;
end;
$$;

revoke all on function public.reserve_appointment_products(uuid, jsonb) from public, anon;
grant execute on function public.reserve_appointment_products(uuid, jsonb) to authenticated;

create or replace function public.expire_stale_store_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders;
  v_count integer := 0;
begin
  for v_order in
    select *
    from public.store_orders
    where status in ('pending', 'confirmed', 'ready')
      and payment_verified = false
      and expires_at <= now()
    order by expires_at asc
    limit 100
    for update skip locked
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
      set status = 'expired',
          stock_reserved = false,
          cancelled_at = now(),
          cancel_reason = coalesce(cancel_reason, 'Reserva vencida automáticamente (48 h sin retiro).')
      where id = v_order.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_stale_store_orders() from public, anon, authenticated;
grant execute on function public.expire_stale_store_orders() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('expire-stale-store-orders')
    where exists (
      select 1 from cron.job where jobname = 'expire-stale-store-orders'
    );
    perform cron.schedule(
      'expire-stale-store-orders',
      '*/15 * * * *',
      'select public.expire_stale_store_orders();'
    );
  end if;
exception when undefined_table or insufficient_privilege then
  null;
end $$;

-- ---------------------------------------------------------------------------
-- 6. RLS extendido: cuentas bancarias para pedidos activos y comprobantes
-- ---------------------------------------------------------------------------

drop policy if exists shop_bank_accounts_select_scoped on public.shop_bank_accounts;
create policy shop_bank_accounts_select_scoped on public.shop_bank_accounts
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or exists (
      select 1 from public.appointments a
      where a.shop_id = shop_bank_accounts.shop_id
        and a.client_id = (select auth.uid())
        and a.status in ('pending', 'confirmed', 'called', 'in_service')
    )
    or exists (
      select 1 from public.store_orders o
      where o.shop_id = shop_bank_accounts.shop_id
        and o.client_id = (select auth.uid())
        and o.status in ('pending', 'confirmed', 'ready')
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
        and o.payment_receipt_image = storage.objects.name
    )
  );

-- ---------------------------------------------------------------------------
-- 7. Extensión de notificaciones push para pedidos de tienda
-- ---------------------------------------------------------------------------

alter table public.mobile_push_events
  alter column appointment_id drop not null;

alter table public.mobile_push_events
  add column if not exists store_order_id uuid;

do $$
begin
  alter table public.mobile_push_events
    add constraint mobile_push_events_target_check
      check (appointment_id is not null or store_order_id is not null);
exception when duplicate_object then null;
end $$;

do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'mobile_push_events'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%kind%'
  loop
    execute format('alter table public.mobile_push_events drop constraint if exists %I', c.conname);
  end loop;
end $$;

alter table public.mobile_push_events
  add constraint mobile_push_events_kind_check
    check (kind in (
      'chat', 'booking', 'rescheduled', 'cancelled', 'called', 'call_ended',
      'order_created', 'order_ready', 'order_cancelled', 'order_expired'
    ));

create or replace function private.capture_mobile_push_store_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_type text;
  event_id text;
  recipient uuid;
  actor uuid := auth.uid();
begin
  if not exists (select 1 from public.app_config where id = 1 and feature_flags @> '{"mobile_push":true}') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    event_type := 'order_created';
    recipient := new.owner_id;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'ready' then
      event_type := 'order_ready';
      recipient := new.client_id;
    elsif new.status = 'cancelled' then
      event_type := 'order_cancelled';
      recipient := case when actor = new.client_id then new.owner_id else new.client_id end;
    elsif new.status = 'expired' then
      event_type := 'order_expired';
      recipient := new.client_id;
    end if;
  end if;

  if event_type is null or recipient is null or recipient is not distinct from actor then
    return new;
  end if;

  event_id := new.id || ':' || event_type || ':' || new.updated_at;
  insert into public.mobile_push_events (event_key, recipient_id, store_order_id, kind, expires_at)
  values (event_id, recipient, new.id, event_type, now() + interval '24 hours')
  on conflict (event_key, recipient_id) do nothing;

  return new;
end;
$$;

revoke all on function private.capture_mobile_push_store_order() from public, anon, authenticated;

drop trigger if exists mobile_push_store_order on public.store_orders;
create trigger mobile_push_store_order
  after insert or update on public.store_orders
  for each row execute function private.capture_mobile_push_store_order();
