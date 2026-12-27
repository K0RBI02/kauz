-- Kauz – Migration Phase 1 → Phase 2: Team, Rollen, Teil-Links, Kommentare, zweiter Faktor
-- Im SQL Editor komplett ausführen (nach 001_phase1.sql). Läuft in einer Transaktion.
--
-- Grundidee
--   • Jede Person hat einen privaten Workspace („personal“). Teams sind eigene Workspaces („team“).
--     Ein Workspace ist die Grenze fürs Teilen: Wer Mitglied ist, sieht alles darin.
--   • Rollen: owner (verwaltet Mitglieder), editor (schreibt), viewer (liest, kommentiert).
--   • Jede Anmeldung (Supabase-Session) muss freigegeben sein. Ohne zweiten Faktor passiert
--     das automatisch, mit zweitem Faktor erst nach dem Code aus der Kauz-App am Handy.
--     Nicht freigegebene Sessions sehen nichts: weder über die Datenbank (RLS) noch über
--     den Sync (Tabelle session_gate, siehe backend/sync-config.yaml).
--
-- Danach: backend/sync-config.yaml neu deployen und die Edge Function `share` anlegen
-- (backend/functions/share/index.ts, siehe docs/DEVELOPMENT.md).

begin;

-- ── Profile ────────────────────────────────────────────────────────────────

create table public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  name        text not null default '',
  email       text not null default '',
  mfa         integer not null default 0,     -- 1 = zweiter Faktor aus der Kauz-App
  created_at  timestamptz not null default now()
);

insert into public.profiles (id, email, name)
select id, coalesce(email, ''), split_part(coalesce(email, ''), '@', 1) from auth.users
on conflict do nothing;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, coalesce(new.email, ''), split_part(coalesce(new.email, ''), '@', 1))
  on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Workspaces: Art, Mitglieder mit Namen ──────────────────────────────────

alter table public.workspaces add column kind text not null default 'personal' check (kind in ('personal', 'team'));

-- Name und E-Mail stehen direkt an der Mitgliedschaft, damit sie mitgesynct werden.
alter table public.workspace_members add column name text not null default '';
alter table public.workspace_members add column email text not null default '';

update public.workspace_members m set name = p.name, email = p.email from public.profiles p where p.id = m.user_id;

create function public.member_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select p.name, p.email into new.name, new.email from public.profiles p where p.id = new.user_id;
  new.name := coalesce(new.name, '');
  new.email := coalesce(new.email, '');
  return new;
end $$;

create trigger member_fill before insert on public.workspace_members
  for each row execute function public.member_fill();

create function public.profile_propagate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.workspace_members set name = new.name, email = new.email where user_id = new.id;
  return new;
end $$;

create trigger profile_propagate after update of name, email on public.profiles
  for each row execute function public.profile_propagate();

-- ── Freigegebene Sessions ──────────────────────────────────────────────────

create table public.approved_sessions (
  session_id  uuid primary key,
  user_id     uuid not null references auth.users on delete cascade,
  device      text not null default '',
  created_at  timestamptz not null default now(),
  seen_at     timestamptz not null default now()
);

-- Welche Workspaces eine freigegebene Session syncen darf. Wird von Triggern gepflegt.
create table public.session_gate (
  session_id    uuid not null references public.approved_sessions on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  user_id       uuid not null references auth.users on delete cascade,
  primary key (session_id, workspace_id)
);
create index on public.session_gate (workspace_id);

create function public.jwt_session() returns uuid
language sql stable as $$ select nullif(auth.jwt() ->> 'session_id', '')::uuid $$;

create function public.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.approved_sessions
    where session_id = public.jwt_session() and user_id = auth.uid()
  );
$$;

create function public.gate_refresh(s uuid, u uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.session_gate where session_id = s;
  insert into public.session_gate (session_id, workspace_id, user_id)
  select s, workspace_id, u from public.workspace_members where user_id = u
  on conflict do nothing;
$$;

-- Mitgliedschaft dazu/weg → alle freigegebenen Sessions der Person anpassen
create function public.gate_on_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.session_gate (session_id, workspace_id, user_id)
    select a.session_id, new.workspace_id, new.user_id from public.approved_sessions a where a.user_id = new.user_id
    on conflict do nothing;
    return new;
  end if;
  delete from public.session_gate where workspace_id = old.workspace_id and user_id = old.user_id;
  return old;
end $$;

create trigger gate_on_member after insert or delete on public.workspace_members
  for each row execute function public.gate_on_member();

-- ── Rechte-Funktionen (alle verlangen eine freigegebene Session) ───────────

create or replace function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.session_ok() and exists (
    select 1 from public.workspace_members where workspace_id = ws and user_id = auth.uid()
  );
$$;

create function public.can_write(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.session_ok() and exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid() and role in ('owner', 'editor')
  );
$$;

create function public.is_owner(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.session_ok() and exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid() and role = 'owner'
  );
$$;

-- Inhalte: lesen = Mitglied, schreiben = owner/editor
drop policy folders_all on public.folders;
drop policy pages_all on public.pages;
drop policy pu_all on public.page_updates;
drop policy tasks_all on public.tasks;

create policy folders_r on public.folders for select using (public.is_member(workspace_id));
create policy folders_w on public.folders for all using (public.can_write(workspace_id)) with check (public.can_write(workspace_id));
create policy pages_r on public.pages for select using (public.is_member(workspace_id));
create policy pages_w on public.pages for all using (public.can_write(workspace_id)) with check (public.can_write(workspace_id));
create policy pu_r on public.page_updates for select using (public.is_member(workspace_id));
create policy pu_w on public.page_updates for all using (public.can_write(workspace_id)) with check (public.can_write(workspace_id));
create policy tasks_r on public.tasks for select using (public.is_member(workspace_id));
create policy tasks_w on public.tasks for all using (public.can_write(workspace_id)) with check (public.can_write(workspace_id));

-- Workspaces und Mitglieder: Verwaltung nur durch owner; austreten darf jede*r selbst
drop policy ws_update on public.workspaces;
create policy ws_update on public.workspaces for update using (public.is_owner(id)) with check (public.is_owner(id));
drop policy wm_update on public.workspace_members;
drop policy wm_delete on public.workspace_members;
create policy wm_update on public.workspace_members for update using (public.is_owner(workspace_id));
create policy wm_delete on public.workspace_members for delete
  using (public.is_owner(workspace_id) or (user_id = auth.uid() and role <> 'owner'));

-- ── Profile: RLS ───────────────────────────────────────────────────────────

alter table public.profiles enable row level security;
grant select, update (name) on public.profiles to authenticated;
create policy profiles_r on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  )
);
create policy profiles_u on public.profiles for update using (id = auth.uid() and public.session_ok()) with check (id = auth.uid());

-- ── Einladungen (per E-Mail; angenommen wird beim nächsten Login) ──────────

create table public.workspace_invites (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces on delete cascade,
  email         text not null,
  role          text not null default 'editor' check (role in ('editor', 'viewer')),
  invited_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);
create unique index on public.workspace_invites (workspace_id, lower(email));

alter table public.workspace_invites enable row level security;
grant select, insert, delete on public.workspace_invites to authenticated;
create policy inv_r on public.workspace_invites for select using (public.is_member(workspace_id));
create policy inv_w on public.workspace_invites for insert with check (public.is_owner(workspace_id) and role in ('editor', 'viewer'));
create policy inv_d on public.workspace_invites for delete using (public.is_owner(workspace_id));

create function public.accept_invites() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.session_ok() then return 0; end if;
  insert into public.workspace_members (id, workspace_id, user_id, role)
  select gen_random_uuid(), i.workspace_id, auth.uid(), i.role
  from public.workspace_invites i where lower(i.email) = lower(auth.email())
  on conflict (workspace_id, user_id) do nothing;
  get diagnostics n = row_count;
  delete from public.workspace_invites where lower(email) = lower(auth.email());
  return n;
end $$;

-- ── Teil-Links ─────────────────────────────────────────────────────────────
-- Eine Teil-ID wird nie wiederverwendet: Jede je vergebene ID steht in used_share_ids.

create table public.used_share_ids (
  id          text primary key,
  created_at  timestamptz not null default now()
);

create table public.shares (
  id            text primary key check (id ~ '^[a-z0-9]{16}$'),
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  role          text not null default 'read' check (role in ('read', 'comment', 'edit')),
  exp           timestamptz,                -- null = unbegrenzt; sonst gültig bis zu diesem Zeitpunkt (0:00)
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);
create index on public.shares (page_id);
create index on public.shares (workspace_id);

create function public.share_reserve() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.used_share_ids (id) values (new.id);   -- schlägt bei Wiederverwendung fehl
  return new;
end $$;
create trigger share_reserve before insert on public.shares
  for each row execute function public.share_reserve();

alter table public.shares enable row level security;
grant select, insert, update, delete on public.shares to authenticated;
create policy shares_r on public.shares for select using (public.is_member(workspace_id));
create policy shares_w on public.shares for all using (public.can_write(workspace_id)) with check (public.can_write(workspace_id));
-- Teil-ID nachträglich ändern ist verboten (nur Rolle/Ablauf): neue ID = neue Zeile
create function public.share_freeze() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.page_id <> old.page_id then raise exception 'Teil-ID ist fest verdrahtet'; end if;
  return new;
end $$;
create trigger share_freeze before update on public.shares for each row execute function public.share_freeze();

-- ── Kommentare ─────────────────────────────────────────────────────────────

create table public.comments (
  id            text primary key check (id ~ '^[a-z0-9]{16}$'),
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  anchor        text,                        -- ID von Absatz/Zeile, null = ganze Seite
  body          text not null default '',
  author_id     uuid references auth.users on delete set null,
  author_name   text not null default '',
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);
create index on public.comments (page_id);
create index on public.comments (workspace_id);

alter table public.comments enable row level security;
grant select, insert, update, delete on public.comments to authenticated;
create policy com_r on public.comments for select using (public.is_member(workspace_id));
create policy com_i on public.comments for insert with check (public.is_member(workspace_id) and author_id = auth.uid());
create policy com_u on public.comments for update using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy com_d on public.comments for delete using (author_id = auth.uid() or public.is_owner(workspace_id));

-- ── Zweiter Faktor: Anfrage am Rechner, Code aus der Kauz-App am Handy ─────

create table public.auth_reqs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  session_id  uuid not null,
  device      text not null default '',
  status      text not null default 'pending' check (status in ('pending', 'shown', 'rejected', 'ok', 'locked')),
  code_hash   text,
  code_exp    timestamptz,
  tries       integer not null default 0,
  created_at  timestamptz not null default now()
);
create index on public.auth_reqs (user_id);

-- Den Code-Hash sieht nie ein Client (auch nicht über den Sync, siehe sync-config.yaml).
alter table public.auth_reqs enable row level security;
grant select (id, user_id, device, status, code_exp, tries, created_at) on public.auth_reqs to authenticated;
create policy ar_r on public.auth_reqs for select using (user_id = auth.uid());

/** Nach jedem Login aufrufen. 'ok' = freigegeben, 'code' = Code vom Handy nötig. */
create function public.session_open(device text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); u uuid := auth.uid(); m integer;
begin
  if s is null or u is null then raise exception 'nicht angemeldet'; end if;
  -- abgelaufene Sessions aufräumen
  delete from public.approved_sessions a
  where a.user_id = u and not exists (select 1 from auth.sessions x where x.id = a.session_id);

  if exists (select 1 from public.approved_sessions where session_id = s) then
    update public.approved_sessions set seen_at = now(), device = coalesce(nullif(session_open.device, ''), approved_sessions.device) where session_id = s;
    perform public.gate_refresh(s, u);
    return 'ok';
  end if;

  select coalesce(p.mfa, 0) into m from public.profiles p where p.id = u;
  if coalesce(m, 0) = 0 then
    insert into public.approved_sessions (session_id, user_id, device) values (s, u, coalesce(session_open.device, ''));
    perform public.gate_refresh(s, u);
    return 'ok';
  end if;

  if not exists (select 1 from public.auth_reqs where session_id = s and status in ('pending', 'shown', 'locked')) then
    insert into public.auth_reqs (user_id, session_id, device) values (u, s, coalesce(session_open.device, ''));
  end if;
  return 'code';
end $$;

/** Am Handy (freigegebene Session): Code erzeugen. Gilt 30 Sekunden, zählt Fehlversuche neu. */
create function public.issue_code(req uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  c := lpad((floor(random() * 1000000))::int::text, 6, '0');
  update public.auth_reqs
     set code_hash = encode(sha256(convert_to(c, 'UTF8')), 'hex'),
         code_exp = now() + interval '30 seconds', tries = 0, status = 'shown'
   where id = req and user_id = auth.uid() and status in ('pending', 'shown', 'locked');
  if not found then raise exception 'Anfrage nicht gefunden'; end if;
  return c;
end $$;

create function public.reject_request(req uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.auth_reqs set status = 'rejected', code_hash = null
   where id = req and user_id = auth.uid() and status in ('pending', 'shown', 'locked');
end $$;

/** Am Rechner: Code prüfen. 'ok', 'wrong', 'locked' (2 Fehlversuche → neuer Code nötig), 'expired', 'rejected'. */
create function public.verify_code(code text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); r public.auth_reqs;
begin
  select * into r from public.auth_reqs where session_id = s and user_id = auth.uid()
  order by created_at desc limit 1 for update;
  if r.id is null then return 'missing'; end if;
  if r.status = 'rejected' then return 'rejected'; end if;
  if r.status = 'locked' or r.code_hash is null then return 'locked'; end if;
  if r.code_exp < now() then return 'expired'; end if;
  if r.code_hash = encode(sha256(convert_to(code, 'UTF8')), 'hex') then
    update public.auth_reqs set status = 'ok', code_hash = null where id = r.id;
    insert into public.approved_sessions (session_id, user_id, device) values (s, r.user_id, r.device)
    on conflict (session_id) do nothing;
    perform public.gate_refresh(s, r.user_id);
    return 'ok';
  end if;
  if r.tries + 1 >= 2 then
    update public.auth_reqs set tries = r.tries + 1, status = 'locked', code_hash = null where id = r.id;
    return 'locked';
  end if;
  update public.auth_reqs set tries = r.tries + 1 where id = r.id;
  return 'wrong';
end $$;

/** Zweiten Faktor ein-/ausschalten (nur aus einer freigegebenen Session). */
create function public.set_mfa(enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.profiles set mfa = case when enabled then 1 else 0 end where id = auth.uid();
end $$;

/** Geräte = freigegebene Sessions. */
create function public.list_devices() returns table (session_id uuid, device text, created_at timestamptz, seen_at timestamptz, current boolean)
language sql stable security definer set search_path = '' as $$
  select a.session_id, a.device, a.created_at, a.seen_at, a.session_id = public.jwt_session()
  from public.approved_sessions a
  where a.user_id = auth.uid() and public.session_ok()
  order by a.seen_at desc;
$$;

/** Ein Gerät abmelden: Freigabe weg und Supabase-Session beenden. */
create function public.revoke_device(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  delete from public.approved_sessions where session_id = sid and user_id = auth.uid();
  delete from auth.sessions where id = sid and user_id = auth.uid();
end $$;

revoke all on function public.issue_code(uuid), public.reject_request(uuid), public.verify_code(text),
  public.set_mfa(boolean), public.session_open(text), public.accept_invites(), public.list_devices(),
  public.revoke_device(uuid) from public, anon;
grant execute on function public.issue_code(uuid), public.reject_request(uuid), public.verify_code(text),
  public.set_mfa(boolean), public.session_open(text), public.accept_invites(), public.list_devices(),
  public.revoke_device(uuid) to authenticated;

-- ── Bestehende Sessions freigeben (sonst sperrt die Migration alle aus) ────

insert into public.approved_sessions (session_id, user_id, device)
select id, user_id, 'vor dem Update angemeldet' from auth.sessions
on conflict do nothing;
insert into public.session_gate (session_id, workspace_id, user_id)
select a.session_id, m.workspace_id, a.user_id
from public.approved_sessions a join public.workspace_members m on m.user_id = a.user_id
on conflict do nothing;

-- ── Interne Tabellen sperren ───────────────────────────────────────────────
-- Nur die Funktionen oben (security definer) dürfen hier lesen und schreiben.
-- RLS ohne Policy = für anon/authenticated kein Zugriff über die API.
alter table public.approved_sessions enable row level security;
alter table public.session_gate      enable row level security;
alter table public.used_share_ids    enable row level security;
revoke all on public.approved_sessions, public.session_gate, public.used_share_ids from anon, authenticated;

-- ── PowerSync ──────────────────────────────────────────────────────────────

grant select on public.profiles, public.session_gate, public.shares, public.comments, public.auth_reqs,
  public.approved_sessions to powersync_role;
alter publication powersync add table public.profiles, public.session_gate, public.shares, public.comments,
  public.auth_reqs, public.approved_sessions;

commit;
