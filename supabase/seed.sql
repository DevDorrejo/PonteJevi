-- Ponte Jevi RD - Optional Local Development Seed
-- Run after creating matching auth users in Supabase Auth Studio or via CLI.
-- Idempotent inserts keyed by fixed UUIDs.

do $$
declare
  v_owner_id uuid := '11111111-1111-4111-8111-111111111111';
  v_free_barber_id uuid := '22222222-2222-4222-8222-222222222222';
  v_client_id uuid := '33333333-3333-4333-8333-333333333333';
begin
  if not exists (select 1 from auth.users where id = v_owner_id) then
    raise notice 'Seed skipped: create auth.users entries first for local Supabase demo.';
    return;
  end if;

  insert into public.profiles (id, email, full_name, phone, avatar_initials, role, plan_tier)
  values
    (v_owner_id, 'barberia@pontejevi.do', 'José Martínez', '809-555-0101', 'JM', 'shop_owner', 'barbershop'),
    (v_free_barber_id, 'carlos@pontejevi.do', 'Carlos Reyes', '809-555-0199', 'CR', 'barber', 'free'),
    (v_client_id, 'cliente@pontejevi.do', 'Walddys Dorrejo', '809-555-0142', 'WD', 'client', 'free')
  on conflict (id) do nothing;

  insert into public.shops (id, owner_id, name, district, address, working_hours, latitude, longitude, is_open)
  values
    ('aaaa1111-1111-4111-8111-111111111111', v_owner_id, 'Barbería El Clásico RD', 'Piantini', 'Av. Winston Churchill #45', 'Lun - Sáb · 9:00 AM - 7:30 PM', 18.4721, -69.9396, true),
    ('aaaa2222-2222-4222-8222-222222222222', v_owner_id, 'Sucursal Zona Colonial', 'Zona Colonial', 'Calle El Conde #108', 'Mar - Dom · 10:00 AM - 8:00 PM', 18.4730, -69.8834, true),
    ('aaaa3333-3333-4333-8333-333333333333', v_free_barber_id, 'Studio Carlos Fade', 'Naco', 'C/ Fantino Falco #22', 'Lun - Sáb · 9:30 AM - 7:00 PM', 18.4754, -69.9278, true)
  on conflict (id) do nothing;

  insert into public.barbers (id, owner_id, profile_id, shop_id, name, specialty, chair_label, initials, rating, review_count, plan_tier)
  values
    ('bbbb1111-1111-4111-8111-111111111111', v_owner_id, v_owner_id, 'aaaa1111-1111-4111-8111-111111111111', 'José Martínez', 'Skin Fade · Barba a navaja', 'Silla #1', 'JM', 4.9, 142, 'barbershop'),
    ('bbbb2222-2222-4222-8222-222222222222', v_owner_id, null, 'aaaa2222-2222-4222-8222-222222222222', 'Luis Pérez', 'Low Taper · Corte clásico', 'Silla #2', 'LP', 4.8, 89, 'barbershop'),
    ('bbbb3333-3333-4333-8333-333333333333', v_free_barber_id, v_free_barber_id, 'aaaa3333-3333-4333-8333-333333333333', 'Carlos Reyes', 'Fade limpio · Cejas y línea', 'Estudio #1', 'CR', 4.9, 64, 'free')
  on conflict (id) do nothing;

  update public.profiles
  set trusted_barber_id = 'bbbb1111-1111-4111-8111-111111111111'
  where id = v_client_id and trusted_barber_id is null;

  insert into public.services (id, owner_id, shop_id, barber_id, name, category, duration_minutes, price_dop, preset_key, active)
  values
    ('cccc1111-1111-4111-8111-111111111111', v_owner_id, 'aaaa1111-1111-4111-8111-111111111111', 'bbbb1111-1111-4111-8111-111111111111', 'Skin Fade + Barba', 'Corte y Barba', 45, 750, 'mid-fade-barba', true),
    ('cccc2222-2222-4222-8222-222222222222', v_owner_id, 'aaaa1111-1111-4111-8111-111111111111', 'bbbb1111-1111-4111-8111-111111111111', 'Skin Fade', 'Corte', 35, 550, 'skin-fade', true),
    ('cccc3333-3333-4333-8333-333333333333', v_owner_id, 'aaaa2222-2222-4222-8222-222222222222', 'bbbb2222-2222-4222-8222-222222222222', 'Low Taper', 'Corte', 35, 500, 'low-taper', true),
    ('cccc4444-4444-4444-8444-444444444444', v_free_barber_id, 'aaaa3333-3333-4333-8333-333333333333', 'bbbb3333-3333-4333-8333-333333333333', 'Mid Fade + Barba', 'Corte y Barba', 45, 700, 'mid-fade-barba', true),
    ('cccc5555-5555-4555-8555-555555555555', v_free_barber_id, 'aaaa3333-3333-4333-8333-333333333333', 'bbbb3333-3333-4333-8333-333333333333', 'Corte Clásico', 'Corte', 30, 500, 'corte-clasico', true)
  on conflict (id) do nothing;
end;
$$;
