-- Ponte Jevi - Migration 004 (Advisor Hardening)
-- Revokes public RPC execute on Supabase's rls_auto_enable() helper if present,
-- and adds covering indexes for all foreign keys.

do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

create index if not exists idx_appointment_messages_sender_id
  on public.appointment_messages (sender_id);

create index if not exists idx_appointments_service_id
  on public.appointments (service_id);

create index if not exists idx_appointments_shop_client_id
  on public.appointments (shop_client_id);

create index if not exists idx_appointments_shop_id
  on public.appointments (shop_id);

create index if not exists idx_barbers_profile_id
  on public.barbers (profile_id);

create index if not exists idx_daily_cash_closes_shop_id
  on public.daily_cash_closes (shop_id);

create index if not exists idx_product_categories_shop_id
  on public.product_categories (shop_id);

create index if not exists idx_products_category_id
  on public.products (category_id);

create index if not exists idx_products_shop_id
  on public.products (shop_id);

create index if not exists idx_profiles_trusted_barber_id
  on public.profiles (trusted_barber_id);

create index if not exists idx_services_owner_id
  on public.services (owner_id);

create index if not exists idx_services_shop_id
  on public.services (shop_id);

create index if not exists idx_shop_clients_linked_profile_id
  on public.shop_clients (linked_profile_id);

create index if not exists idx_shop_expenses_shop_id
  on public.shop_expenses (shop_id);
