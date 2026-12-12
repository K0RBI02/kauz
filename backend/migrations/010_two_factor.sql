-- Kauz – 010: Zwei-Faktor-Anmeldung wie bei großen Anbietern
-- Im SQL Editor komplett ausführen (nach 009). Danach backend/sync-config.yaml neu deployen
-- (auth_reqs bekommt die Spalte num).
--
-- • Bestätigen auf einem anderen Gerät mit Zahlenabgleich: Das neue Gerät zeigt eine Zahl,
--   auf dem angemeldeten Gerät tippt man dieselbe an. Falsche Zahl = Anfrage abgelehnt.
-- • Authenticator-App (TOTP über Supabase Auth): eine damit bestätigte Sitzung (aal2) ist freigegeben.
-- • Wiederherstellungscodes: 10 Einmal-Codes für den Notfall ohne Gerät.
-- • Diesem Gerät vertrauen: 30 Tage keine Abfrage auf diesem Gerät, auch nach Ab- und Anmelden.

begin;

alter table public.auth_reqs add column if not exists num smallint;
alter table public.auth_reqs add column if not exists rtries smallint not null default 0;
grant select (num) on public.auth_reqs to authenticated;

create table if not exists public.trusted_devices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  token_hash  text not null unique,
  device      text not null default '',
  created_at  timestamptz not null default now(),
  last_used   timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists trusted_devices_user on public.trusted_devices (user_id);
alter table public.trusted_devices enable row level security;

create table if not exists public.recovery_codes (
  user_id    uuid not null references auth.users on delete cascade,
  code_hash  text not null,
  used_at    timestamptz,
  primary key (user_id, code_hash)
);
alter table public.recovery_codes enable row level security;

create or replace function public.sha_(t text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

/** Intern: Sitzung freigeben und offene Anfragen dazu schließen. */
create or replace function public.approve_session_(s uuid, u uuid, dev text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.approved_sessions (session_id, user_id, device) values (s, u, coalesce(dev, ''))
  on conflict (session_id) do update set seen_at = now();
  update public.auth_reqs set status = 'ok', code_hash = null
   where session_id = s and user_id = u and status in ('pending', 'shown', 'locked');
  perform public.gate_refresh(s, u);
end $$;
revoke all on function public.approve_session_(uuid, uuid, text) from public, anon, authenticated;

/**
 * Nach jedem Login. 'ok' = freigegeben, 'code' = Bestätigung nötig.
 * trust = Token von „Diesem Gerät vertrauen“ (oder null).
 */
create or replace function public.session_open(device text, trust text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); u uuid := auth.uid(); m integer; t uuid;
begin
  if s is null or u is null then raise exception 'nicht angemeldet'; end if;
  delete from public.approved_sessions a
  where a.user_id = u and not exists (select 1 from auth.sessions x where x.id = a.session_id);
  delete from public.trusted_devices where user_id = u and expires_at < now();

  if exists (select 1 from public.approved_sessions where session_id = s) then
    update public.approved_sessions set seen_at = now(), device = coalesce(nullif(session_open.device, ''), approved_sessions.device) where session_id = s;
    perform public.gate_refresh(s, u);
    return 'ok';
  end if;

  select coalesce(p.mfa, 0) into m from public.profiles p where p.id = u;
  -- ohne zweiten Faktor, mit Authenticator-App bestätigt (aal2) oder vertrauenswürdiges Gerät
  if coalesce(m, 0) = 0 or coalesce(auth.jwt() ->> 'aal', '') = 'aal2' then
    perform public.approve_session_(s, u, session_open.device);
    return 'ok';
  end if;
  if nullif(trust, '') is not null then
    update public.trusted_devices set last_used = now(), device = coalesce(nullif(session_open.device, ''), trusted_devices.device)
     where user_id = u and token_hash = public.sha_(trust) and expires_at > now()
    returning id into t;
    if t is not null then
      perform public.approve_session_(s, u, session_open.device);
      return 'ok';
    end if;
  end if;

  if not exists (select 1 from public.auth_reqs where session_id = s and status in ('pending', 'shown', 'locked')) then
    insert into public.auth_reqs (user_id, session_id, device, num)
    values (u, s, coalesce(session_open.device, ''), 10 + floor(random() * 90)::int);
  end if;
  return 'code';
end $$;

create or replace function public.session_open(device text) returns text
language sql security definer set search_path = '' as $$ select public.session_open(device, null) $$;

/** Für den Bestätigungs-Bildschirm: Stand und Zahl der eigenen Anfrage. */
create or replace function public.my_request() returns json
language plpgsql stable security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); r public.auth_reqs;
begin
  if s is null or auth.uid() is null then return json_build_object('status', 'missing'); end if;
  if exists (select 1 from public.approved_sessions where session_id = s) then return json_build_object('status', 'ok'); end if;
  select * into r from public.auth_reqs where session_id = s and user_id = auth.uid() order by created_at desc limit 1;
  if r.id is null then return json_build_object('status', 'missing'); end if;
  return json_build_object('status', r.status, 'num', r.num, 'created_at', r.created_at);
end $$;

/** Neue Anfrage (nach Ablehnung). */
create or replace function public.renew_request(device text) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session();
begin
  if s is null or auth.uid() is null then raise exception 'nicht angemeldet'; end if;
  update public.auth_reqs set status = 'rejected', code_hash = null
   where session_id = s and user_id = auth.uid() and status in ('pending', 'shown', 'locked');
  insert into public.auth_reqs (user_id, session_id, device, num)
  values (auth.uid(), s, coalesce(renew_request.device, ''), 10 + floor(random() * 90)::int);
end $$;

/** Auf einem angemeldeten Gerät bestätigen: pick = angetippte Zahl. Falsche Zahl lehnt die Anfrage ab. */
create or replace function public.approve_request(req uuid, pick integer) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.auth_reqs;
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  select * into r from public.auth_reqs where id = req and user_id = auth.uid() and status in ('pending', 'shown', 'locked') for update;
  if r.id is null then return 'missing'; end if;
  if r.num is not null and r.num <> pick then
    update public.auth_reqs set status = 'rejected', code_hash = null where id = r.id;
    return 'wrong';
  end if;
  perform public.approve_session_(r.session_id, r.user_id, r.device);
  return 'ok';
end $$;

/** Mit Wiederherstellungscode anmelden. 'ok', 'wrong', 'locked' (5 Fehlversuche), 'missing'. */
create or replace function public.use_recovery_code(code text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); u uuid := auth.uid(); r public.auth_reqs; h text;
begin
  if s is null or u is null then return 'missing'; end if;
  select * into r from public.auth_reqs where session_id = s and user_id = u order by created_at desc limit 1 for update;
  if r.id is null then return 'missing'; end if;
  if r.rtries >= 5 then return 'locked'; end if;
  h := public.sha_(regexp_replace(lower(code), '[^0-9a-f]', '', 'g'));
  update public.recovery_codes set used_at = now() where user_id = u and code_hash = h and used_at is null;
  if not found then
    update public.auth_reqs set rtries = rtries + 1 where id = r.id;
    return 'wrong';
  end if;
  perform public.approve_session_(s, u, r.device);
  return 'ok';
end $$;

/** 10 neue Wiederherstellungscodes (die alten verfallen). Nur hier einmal im Klartext. */
create or replace function public.new_recovery_codes() returns setof text
language plpgsql security definer set search_path = '' as $$
declare i int; c text;
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  delete from public.recovery_codes where user_id = auth.uid();
  for i in 1..10 loop
    c := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    insert into public.recovery_codes (user_id, code_hash) values (auth.uid(), public.sha_(c));
    return next substr(c, 1, 5) || '-' || substr(c, 6, 5);
  end loop;
end $$;

create or replace function public.recovery_left() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.recovery_codes where user_id = auth.uid() and used_at is null and public.session_ok()
$$;

/** „Diesem Gerät vertrauen“: Token für 30 Tage. Nur aus einer freigegebenen Sitzung. */
create or replace function public.trust_device(device text) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  insert into public.trusted_devices (user_id, token_hash, device, expires_at)
  values (auth.uid(), public.sha_(t), coalesce(trust_device.device, ''), now() + interval '30 days');
  return t;
end $$;

create or replace function public.list_trusted() returns table (id uuid, device text, created_at timestamptz, last_used timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.id, t.device, t.created_at, t.last_used, t.expires_at from public.trusted_devices t
  where t.user_id = auth.uid() and t.expires_at > now() and public.session_ok()
  order by t.last_used desc
$$;

/** Vertrauen entziehen: ein Gerät (id) oder alle (id = null). */
create or replace function public.untrust(id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  delete from public.trusted_devices t where t.user_id = auth.uid() and (untrust.id is null or t.id = untrust.id);
end $$;

/** Anmeldung testen, jetzt mit Zahl. */
create or replace function public.test_auth(device text) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session();
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.auth_reqs set status = 'rejected', code_hash = null
   where session_id = s and user_id = auth.uid() and status in ('pending', 'shown', 'locked');
  insert into public.auth_reqs (user_id, session_id, device, num)
  values (auth.uid(), s, coalesce(nullif(test_auth.device, ''), 'Test'), 10 + floor(random() * 90)::int);
end $$;

revoke all on function public.session_open(text, text), public.my_request(), public.renew_request(text),
  public.approve_request(uuid, integer), public.use_recovery_code(text), public.new_recovery_codes(),
  public.recovery_left(), public.trust_device(text), public.list_trusted(), public.untrust(uuid) from public, anon;
grant execute on function public.session_open(text, text), public.my_request(), public.renew_request(text),
  public.approve_request(uuid, integer), public.use_recovery_code(text), public.new_recovery_codes(),
  public.recovery_left(), public.trust_device(text), public.list_trusted(), public.untrust(uuid) to authenticated;

commit;
