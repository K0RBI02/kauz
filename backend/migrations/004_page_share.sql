-- Kauz – 004: Einzelne Seiten mit Personen teilen, Seiten in ein Team verschieben
-- Im SQL Editor komplett ausführen (nach 003). Danach backend/sync-config.yaml neu deployen.
--
-- Bisher galt nur: Wer im Arbeitsbereich (Team) ist, sieht alles darin. Jetzt kann man eine
-- einzelne Seite zusätzlich mit Personen teilen (per E-Mail oder Name aus dem Team):
--   • page_members: wer welche Seite sieht (editor = bearbeiten, viewer = lesen + kommentieren)
--   • page_invites: E-Mail ohne Konto, wird bei der nächsten Anmeldung zu page_members
--   • page_gate:    welche Seiten eine freigegebene Session syncen darf (wie session_gate)
--   • move_page():  Seite samt Inhalt in ein anderes Team (Standardordner) verschieben

begin;

-- ── Tabellen ──────────────────────────────────────────────────────────────

create table public.page_members (
  id            uuid primary key default gen_random_uuid(),
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  user_id       uuid not null references auth.users on delete cascade,
  role          text not null default 'editor' check (role in ('editor', 'viewer')),
  name          text not null default '',
  email         text not null default '',
  added_by      uuid references auth.users on delete set null,
  created_at    timestamptz not null default now(),
  unique (page_id, user_id)
);
create index on public.page_members (user_id);
create index on public.page_members (workspace_id);

-- Name und E-Mail kommen aus dem Profil (gleiche Funktion wie bei workspace_members)
create trigger page_member_fill before insert on public.page_members
  for each row execute function public.member_fill();

create or replace function public.profile_propagate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.workspace_members set name = new.name, email = new.email where user_id = new.id;
  update public.page_members set name = new.name, email = new.email where user_id = new.id;
  return new;
end $$;

create table public.page_invites (
  id            uuid primary key default gen_random_uuid(),
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  email         text not null,
  role          text not null default 'editor' check (role in ('editor', 'viewer')),
  invited_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);
create unique index on public.page_invites (page_id, lower(email));

create table public.page_gate (
  session_id  uuid not null references public.approved_sessions on delete cascade,
  page_id     text not null references public.pages on delete cascade,
  user_id     uuid not null references auth.users on delete cascade,
  primary key (session_id, page_id)
);
create index on public.page_gate (page_id);

-- page_gate wie session_gate pflegen
create or replace function public.gate_refresh(s uuid, u uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.session_gate where session_id = s;
  insert into public.session_gate (session_id, workspace_id, user_id)
  select s, workspace_id, u from public.workspace_members where user_id = u
  on conflict do nothing;
  delete from public.page_gate where session_id = s;
  insert into public.page_gate (session_id, page_id, user_id)
  select s, page_id, u from public.page_members where user_id = u
  on conflict do nothing;
$$;

create function public.gate_on_page_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.page_gate (session_id, page_id, user_id)
    select a.session_id, new.page_id, new.user_id from public.approved_sessions a where a.user_id = new.user_id
    on conflict do nothing;
    return new;
  end if;
  delete from public.page_gate where page_id = old.page_id and user_id = old.user_id;
  return old;
end $$;
create trigger gate_on_page_member after insert or delete on public.page_members
  for each row execute function public.gate_on_page_member();

-- bestehende freigegebene Sessions sofort nachziehen
insert into public.page_gate (session_id, page_id, user_id)
select a.session_id, m.page_id, m.user_id from public.approved_sessions a join public.page_members m on m.user_id = a.user_id
on conflict do nothing;

-- Nicht über die API erreichbar (nur Sync und Funktionen)
alter table public.page_gate enable row level security;
revoke all on public.page_gate from anon, authenticated;

-- ── Rechte auf Seitenebene ────────────────────────────────────────────────

/** Rolle der angemeldeten Person für eine Seite: über das Team oder über die Freigabe der Seite. */
create function public.page_role(pid text) returns text
language sql stable security definer set search_path = '' as $$
  select case when not public.session_ok() then null else coalesce(
    (select m.role from public.pages p join public.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = auth.uid() where p.id = pid),
    (select pm.role from public.page_members pm where pm.page_id = pid and pm.user_id = auth.uid())
  ) end;
$$;
create function public.can_read_page(pid text) returns boolean
language sql stable security definer set search_path = '' as $$ select public.page_role(pid) is not null $$;
create function public.can_write_page(pid text) returns boolean
language sql stable security definer set search_path = '' as $$ select public.page_role(pid) in ('owner', 'editor') $$;

-- Zusätzliche Regeln (werden mit den bestehenden ODER-verknüpft)
create policy pages_r_shared on public.pages for select using (public.can_read_page(id));
create policy pages_u_shared on public.pages for update using (public.can_write_page(id)) with check (public.can_write_page(id));
create policy pu_r_shared on public.page_updates for select using (public.can_read_page(page_id));
create policy pu_i_shared on public.page_updates for insert with check (
  public.can_write_page(page_id) and workspace_id = (select p.workspace_id from public.pages p where p.id = page_id)
);
create policy tasks_r_shared on public.tasks for select using (public.can_read_page(page_id));
create policy tasks_w_shared on public.tasks for all using (public.can_write_page(page_id)) with check (
  public.can_write_page(page_id) and workspace_id = (select p.workspace_id from public.pages p where p.id = page_id)
);
create policy com_r_shared on public.comments for select using (public.can_read_page(page_id));
create policy com_i_shared on public.comments for insert with check (public.can_read_page(page_id) and author_id = auth.uid());
create policy com_u_shared on public.comments for update using (public.can_read_page(page_id)) with check (public.can_read_page(page_id));

-- Eine Seite wechselt den Arbeitsbereich nur über move_page() oder mit Schreibrecht in beiden
create function public.page_move_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id <> old.workspace_id and not (public.can_write(old.workspace_id) and public.can_write(new.workspace_id)) then
    raise exception 'Seite darf nicht in diesen Bereich verschoben werden';
  end if;
  return new;
end $$;
create trigger page_move_guard before update of workspace_id on public.pages
  for each row execute function public.page_move_guard();

alter table public.page_members enable row level security;
grant select, insert, update, delete on public.page_members to authenticated;
create policy pm_r on public.page_members for select using (public.is_member(workspace_id) or public.can_read_page(page_id));
create policy pm_w on public.page_members for insert with check (public.can_write_page(page_id) and role in ('editor', 'viewer'));
create policy pm_u on public.page_members for update using (public.can_write_page(page_id)) with check (public.can_write_page(page_id) and role in ('editor', 'viewer'));
create policy pm_d on public.page_members for delete using (public.can_write_page(page_id) or user_id = auth.uid());

alter table public.page_invites enable row level security;
grant select, delete on public.page_invites to authenticated;
create policy pi_r on public.page_invites for select using (public.can_write_page(page_id));
create policy pi_d on public.page_invites for delete using (public.can_write_page(page_id));

-- ── Funktionen ────────────────────────────────────────────────────────────

/**
 * Seite mit einer Person teilen (E-Mail). 'added' = hat ein Konto und sieht die Seite sofort,
 * 'invited' = noch kein Konto, sieht sie nach der Anmeldung, 'member' = ist schon im Team der Seite,
 * 'self' = das bist du.
 */
create function public.share_page(pid text, mail text, r text default 'editor') returns text
language plpgsql security definer set search_path = '' as $$
declare ws uuid; u uuid;
begin
  if not public.can_write_page(pid) then raise exception 'Keine Berechtigung'; end if;
  if r not in ('editor', 'viewer') then raise exception 'Unbekannte Rolle'; end if;
  mail := lower(trim(mail));
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Keine gültige E-Mail-Adresse'; end if;
  select workspace_id into ws from public.pages where id = pid;
  select id into u from public.profiles where lower(email) = mail limit 1;
  if u = auth.uid() then return 'self'; end if;
  if u is not null then
    if exists (select 1 from public.workspace_members where workspace_id = ws and user_id = u) then return 'member'; end if;
    insert into public.page_members (page_id, workspace_id, user_id, role, added_by)
    values (pid, ws, u, r, auth.uid())
    on conflict (page_id, user_id) do update set role = excluded.role;
    return 'added';
  end if;
  insert into public.page_invites (page_id, workspace_id, email, role, invited_by)
  values (pid, ws, mail, r, auth.uid())
  on conflict (page_id, lower(email)) do update set role = excluded.role;
  return 'invited';
end $$;

/** Einladungen (Team und einzelne Seiten) beim Anmelden annehmen. */
create or replace function public.accept_invites() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; k integer;
begin
  if not public.session_ok() then return 0; end if;
  insert into public.workspace_members (id, workspace_id, user_id, role)
  select gen_random_uuid(), i.workspace_id, auth.uid(), i.role
  from public.workspace_invites i where lower(i.email) = lower(auth.email())
  on conflict (workspace_id, user_id) do nothing;
  get diagnostics n = row_count;
  delete from public.workspace_invites where lower(email) = lower(auth.email());

  insert into public.page_members (page_id, workspace_id, user_id, role, added_by)
  select i.page_id, p.workspace_id, auth.uid(), i.role, i.invited_by
  from public.page_invites i join public.pages p on p.id = i.page_id
  where lower(i.email) = lower(auth.email())
    and not exists (select 1 from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = auth.uid())
  on conflict (page_id, user_id) do nothing;
  get diagnostics k = row_count;
  delete from public.page_invites where lower(email) = lower(auth.email());
  return n + k;
end $$;

/**
 * Seite samt Inhalt (Änderungen, Aufgaben, Kommentare, Links, Freigaben) in einen anderen
 * Arbeitsbereich verschieben, in dessen Ordner fid (oder den ersten Ordner dort).
 */
create function public.move_page(pid text, ws uuid, fid text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare old_ws uuid; f text;
begin
  select workspace_id into old_ws from public.pages where id = pid;
  if old_ws is null then raise exception 'Seite nicht gefunden'; end if;
  if not (public.can_write(old_ws) and public.can_write(ws)) then raise exception 'Keine Berechtigung'; end if;
  f := coalesce(
    (select id from public.folders where id = fid and workspace_id = ws),
    (select id from public.folders where workspace_id = ws order by pos, created_at limit 1)
  );
  update public.pages set workspace_id = ws, folder_id = f, updated_at = now() where id = pid;
  update public.page_updates set workspace_id = ws where page_id = pid;
  update public.tasks set workspace_id = ws where page_id = pid;
  update public.comments set workspace_id = ws where page_id = pid;
  update public.shares set workspace_id = ws where page_id = pid;
  update public.page_invites set workspace_id = ws where page_id = pid;
  -- Wer jetzt sowieso im Team ist, braucht keine Einzelfreigabe mehr
  delete from public.page_members pm where pm.page_id = pid
    and exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = pm.user_id);
  update public.page_members set workspace_id = ws where page_id = pid;
  return f;
end $$;

revoke all on function public.share_page(text, text, text), public.move_page(text, uuid, text), public.accept_invites(),
  public.page_role(text), public.can_read_page(text), public.can_write_page(text) from public, anon;
grant execute on function public.share_page(text, text, text), public.move_page(text, uuid, text), public.accept_invites(),
  public.page_role(text), public.can_read_page(text), public.can_write_page(text) to authenticated;

-- ── Live-Zusammenarbeit: auch für geteilte Seiten ─────────────────────────

drop policy if exists fude_page_listen on realtime.messages;
create policy fude_page_listen on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and exists (select 1 from public.pages p where 'page:' || p.id = realtime.topic() and public.can_read_page(p.id))
  );

drop policy if exists fude_page_send on realtime.messages;
create policy fude_page_send on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and exists (
      select 1 from public.pages p
      where 'page:' || p.id = realtime.topic()
        and (public.can_write_page(p.id) or (public.can_read_page(p.id) and realtime.messages.event in ('a', 'hello')))
    )
  );

-- ── Für PowerSync sichtbar machen ─────────────────────────────────────────

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'powersync' and not puballtables) then
    alter publication powersync add table public.page_members, public.page_gate;
  end if;
end $$;

commit;

-- Falls PowerSync „permission denied“ meldet (Rolle aus dem PowerSync-Dashboard eintragen):
--   grant select on public.page_members, public.page_gate to <powersync-rolle>;
