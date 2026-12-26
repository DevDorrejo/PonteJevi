-- Use the same idempotent write for the app and Android notification replies.
create or replace function public.send_appointment_message(
  p_id uuid,
  p_appointment_id uuid,
  p_body text,
  p_sender_id uuid default null
)
returns public.appointment_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender uuid := coalesce(auth.uid(), case when auth.role() = 'service_role' then p_sender_id end);
  sender_profile public.profiles;
  result public.appointment_messages;
begin
  select * into sender_profile from public.profiles where id = sender;
  if not found or sender_profile.account_status <> 'active' or not exists (
    select 1 from public.appointments a
    join public.barbers b on b.id = a.barber_id
    where a.id = p_appointment_id
      and (a.client_id = sender or b.owner_id = sender or b.profile_id = sender)
  ) then
    raise exception 'No puedes enviar mensajes para este turno' using errcode = '42501';
  end if;

  insert into public.appointment_messages (
    id, appointment_id, sender_id, sender_name, sender_role, body, read_by_client, read_by_barber
  ) values (
    p_id, p_appointment_id, sender, sender_profile.full_name, sender_profile.role,
    btrim(p_body), sender_profile.role = 'client', sender_profile.role <> 'client'
  ) on conflict (id) do nothing;

  select * into result from public.appointment_messages
  where id = p_id and appointment_id = p_appointment_id and sender_id = sender
    and body = btrim(p_body);
  if not found then
    raise exception 'Identificador de mensaje en uso' using errcode = '23505';
  end if;
  return result;
end
$$;

revoke all on function public.send_appointment_message(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.send_appointment_message(uuid, uuid, text, uuid) to authenticated, service_role;

create or replace function public.read_appointment_messages(p_appointment_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.appointment_messages m
  set read_by_client = m.read_by_client or (a.client_id is not distinct from (select auth.uid())),
      read_by_barber = m.read_by_barber or
        ((b.owner_id = (select auth.uid())) or (b.profile_id is not distinct from (select auth.uid())))
  from public.appointments a
  join public.barbers b on b.id = a.barber_id
  where a.id = p_appointment_id and m.appointment_id = a.id
    and (a.client_id = (select auth.uid()) and not m.read_by_client
      or ((b.owner_id = (select auth.uid()) or b.profile_id = (select auth.uid())) and not m.read_by_barber));
$$;

revoke all on function public.read_appointment_messages(uuid) from public, anon;
grant execute on function public.read_appointment_messages(uuid) to authenticated;
