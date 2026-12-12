-- Kauz – 011: Geräte unter Einstellungen → Geräte als vertrauenswürdig markieren
-- Im SQL Editor komplett ausführen (nach 010).
--
-- Ein vertrauenswürdiges Gerät fragt 30 Tage nicht nach dem zweiten Faktor, auch nach Ab- und
-- Anmelden. Markieren geht jetzt auch für andere Geräte: Das Gerät holt sich sein Vertrauen beim
-- nächsten Start selbst ab. Wer ein Gerät abmeldet, nimmt ihm auch das Vertrauen.

begin;

alter table public.trusted_devices add column if not exists session_id uuid;
alter table public.approved_sessions add column if not exists trust_wanted boolean not null default false;

/** Token für dieses Gerät (30 Tage), mit der Sitzung verknüpft. */
create or replace function public.trust_device(device text) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.approved_sessions set trust_wanted = true where session_id = public.jwt_session();
  insert into public.trusted_devices (user_id, token_hash, device, expires_at, session_id)
  values (auth.uid(), public.sha_(t), coalesce(trust_device.device, ''), now() + interval '30 days', public.jwt_session());
  return t;
end $$;

/** Welche meiner angemeldeten Geräte vertrauenswürdig sind (oder es beim nächsten Start werden). */
create or replace function public.trusted_sessions() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.session_id from public.approved_sessions a
  where a.user_id = auth.uid() and public.session_ok()
    and (a.trust_wanted or exists (
      select 1 from public.trusted_devices t where t.session_id = a.session_id and t.expires_at > now()))
$$;

/** Ein angemeldetes Gerät als vertrauenswürdig markieren (on) oder das Vertrauen entziehen. */
create or replace function public.set_trust(sid uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.approved_sessions set trust_wanted = on_ where session_id = sid and user_id = auth.uid();
  if not found then raise exception 'Gerät nicht gefunden'; end if;
  if not on_ then delete from public.trusted_devices where session_id = sid and user_id = auth.uid(); end if;
end $$;

/** Beim Start, wenn das Gerät kein Token hat: Ist es markiert, gibt es jetzt eins (sonst null). */
create or replace function public.claim_trust(device text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session();
begin
  if not public.session_ok() then return null; end if;
  if not exists (select 1 from public.approved_sessions where session_id = s and trust_wanted) then return null; end if;
  return public.trust_device(device);
end $$;

/** Vertrauen entziehen über die Liste der vertrauten Geräte: ein Token (id) oder alle (null). */
create or replace function public.untrust(id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.approved_sessions a set trust_wanted = false
   where a.user_id = auth.uid()
     and (untrust.id is null or a.session_id = (select t.session_id from public.trusted_devices t where t.id = untrust.id));
  delete from public.trusted_devices t where t.user_id = auth.uid() and (untrust.id is null or t.id = untrust.id);
end $$;

/** Gerät abmelden nimmt ihm auch das Vertrauen. */
create or replace function public.revoke_device(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  delete from public.trusted_devices where session_id = sid and user_id = auth.uid();
  delete from public.approved_sessions where session_id = sid and user_id = auth.uid();
  delete from auth.sessions where id = sid and user_id = auth.uid();
end $$;

revoke all on function public.trusted_sessions(), public.set_trust(uuid, boolean), public.claim_trust(text) from public, anon;
grant execute on function public.trusted_sessions(), public.set_trust(uuid, boolean), public.claim_trust(text) to authenticated;

commit;
