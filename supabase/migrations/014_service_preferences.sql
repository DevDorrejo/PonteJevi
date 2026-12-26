alter table public.profiles
  add column if not exists preferred_service_categories text[]
    check (cardinality(preferred_service_categories) <= 20);
