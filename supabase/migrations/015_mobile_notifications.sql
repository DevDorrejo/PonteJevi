create table public.mobile_push_installations (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  credential_hash text not null,
  fcm_token text not null unique,
  chat_enabled boolean not null default true,
  bookings_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
create index on public.mobile_push_installations(user_id);

create table public.mobile_push_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  appointment_id uuid not null,
  message_id uuid,
  kind text not null check (kind in ('chat', 'booking', 'rescheduled', 'cancelled', 'called', 'call_ended')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  next_attempt_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  unique (event_key, recipient_id)
);
create index on public.mobile_push_events(next_attempt_at) where processed_at is null;

create table public.mobile_push_deliveries (
  event_id uuid not null references public.mobile_push_events(id) on delete cascade,
  installation_id uuid not null references public.mobile_push_installations(id) on delete cascade,
  primary key (event_id, installation_id)
);

alter table public.mobile_push_installations enable row level security;
alter table public.mobile_push_events enable row level security;
alter table public.mobile_push_deliveries enable row level security;
revoke all on public.mobile_push_installations, public.mobile_push_events, public.mobile_push_deliveries
  from public, anon, authenticated;
grant select, insert, update, delete on public.mobile_push_installations, public.mobile_push_events, public.mobile_push_deliveries
  to service_role;

create or replace function public.register_mobile_push(
  p_id uuid, p_user_id uuid, p_hash text, p_token text, p_chat boolean, p_bookings boolean
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = p_user_id and account_status = 'active') then
    raise exception 'Cuenta inactiva' using errcode = '42501';
  end if;
  delete from public.mobile_push_installations where fcm_token = p_token and id <> p_id;
  insert into public.mobile_push_installations(id, user_id, credential_hash, fcm_token, chat_enabled, bookings_enabled)
  values (p_id, p_user_id, p_hash, p_token, p_chat, p_bookings)
  on conflict (id) do update set credential_hash = excluded.credential_hash,
    fcm_token = excluded.fcm_token, chat_enabled = excluded.chat_enabled,
    bookings_enabled = excluded.bookings_enabled, updated_at = now()
  where mobile_push_installations.user_id = excluded.user_id
    and mobile_push_installations.credential_hash = excluded.credential_hash;
  if not found then raise exception 'Instalación inválida' using errcode = '42501'; end if;
end
$$;

create or replace function private.capture_mobile_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  booking public.appointments;
  provider public.barbers;
  event_type text;
  event_id text;
  message uuid;
  actor uuid := auth.uid();
begin
  if not exists (select 1 from public.app_config where id = 1 and feature_flags @> '{"mobile_push":true}') then
    return new;
  end if;

  if tg_table_name = 'appointment_messages' then
    select * into booking from public.appointments where id = new.appointment_id;
    message := new.id;
    actor := new.sender_id;
    event_type := 'chat';
    event_id := new.id::text;
  elsif tg_op = 'DELETE' then
    booking := old;
    event_type := 'cancelled';
    event_id := 'deleted:' || old.id;
  else
    booking := new;
    if tg_op = 'INSERT' then event_type := 'booking';
    elsif new.status = 'called' and (new.status, new.called_at) is distinct from (old.status, old.called_at) then
      event_type := 'called';
    elsif new.status = 'cancelled' and new.status is distinct from old.status then
      event_type := 'cancelled';
    elsif old.status = 'called' and new.status <> 'called' then
      event_type := 'call_ended';
    elsif (new.scheduled_at, new.barber_id, new.shop_id) is distinct from (old.scheduled_at, old.barber_id, old.shop_id)
      or (new.status = 'confirmed' and old.status = 'pending') then
      event_type := 'rescheduled';
    end if;
    event_id := booking.id || ':' || event_type || ':' || booking.updated_at;
  end if;

  if event_type is null then return new; end if;
  select * into provider from public.barbers where id = booking.barber_id;
  insert into public.mobile_push_events(event_key, recipient_id, appointment_id, message_id, kind, expires_at)
  select event_id, candidate.id, booking.id, message, event_type,
    now() + case when event_type = 'called' then interval '5 minutes' else interval '24 hours' end
  from unnest(array[booking.client_id, provider.owner_id, provider.profile_id]) as candidate(id)
  where candidate.id is not null and candidate.id is distinct from actor
    and (event_type not in ('called', 'call_ended') or candidate.id = booking.client_id)
  on conflict (event_key, recipient_id) do nothing;
  return new;
end
$$;

revoke all on function private.capture_mobile_push() from public, anon, authenticated;
create trigger mobile_push_appointment after insert or update or delete on public.appointments
  for each row execute function private.capture_mobile_push();
create trigger mobile_push_message after insert on public.appointment_messages
  for each row execute function private.capture_mobile_push();

create or replace function public.claim_mobile_push_events(p_limit integer)
returns setof public.mobile_push_events
language sql
security invoker
set search_path = ''
as $$
  with due as (
    select id from public.mobile_push_events
    where processed_at is null and expires_at > now() and next_attempt_at <= now()
      and exists (select 1 from public.app_config where id = 1 and feature_flags @> '{"mobile_push":true}')
    order by created_at
    limit greatest(0, least(p_limit, 50))
    for update skip locked
  )
  update public.mobile_push_events e
    set next_attempt_at = now() + interval '2 minutes', attempts = attempts + 1
    from due where e.id = due.id
    returning e.*;
$$;

revoke all on function public.claim_mobile_push_events(integer) from public, anon, authenticated;
revoke all on function public.register_mobile_push(uuid, uuid, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_mobile_push_events(integer) to service_role;
grant execute on function public.register_mobile_push(uuid, uuid, text, text, boolean, boolean) to service_role;
