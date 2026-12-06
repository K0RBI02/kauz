-- Fude – 005: Teilen nur durch den Eigentümer, Recht „kann lesen“, Name des Eigentümers für Geteilte
-- Im SQL Editor komplett ausführen (nach 004). Danach backend/sync-config.yaml neu deployen.

begin;

-- ── „kann lesen“ als drittes Recht für einzeln geteilte Seiten ─────────────
alter table public.page_members drop constraint if exists page_members_role_check;
alter table public.page_members add constraint page_members_role_check check (role in ('editor', 'viewer', 'reader'));
alter table public.page_invites drop constraint if exists page_invites_role_check;
alter table public.page_invites add constraint page_invites_role_check check (role in ('editor', 'viewer', 'reader'));

create or replace function public.page_owner(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.session_ok() and exists (select 1 from public.pages where id = pid and owner_id = auth.uid());
$$;
create or replace function public.can_comment_page(pid text) returns boolean
language sql stable security definer set search_path = '' as $$ select public.page_role(pid) in ('owner', 'editor', 'viewer') $$;

-- Kommentieren: nicht mit „kann lesen“
drop policy if exists com_i_shared on public.comments;
create policy com_i_shared on public.comments for insert with check (public.can_comment_page(page_id) and author_id = auth.uid());
drop policy if exists com_u_shared on public.comments;
create policy com_u_shared on public.comments for update using (public.can_comment_page(page_id)) with check (public.can_comment_page(page_id));

-- Freigaben verwalten: nur der Eigentümer der Seite (sich selbst entfernen darf jeder)
drop policy if exists pm_w on public.page_members;
drop policy if exists pm_u on public.page_members;
drop policy if exists pm_d on public.page_members;
create policy pm_w on public.page_members for insert with check (public.page_owner(page_id) and role in ('editor', 'viewer', 'reader'));
create policy pm_u on public.page_members for update using (public.page_owner(page_id)) with check (public.page_owner(page_id) and role in ('editor', 'viewer', 'reader'));
create policy pm_d on public.page_members for delete using (public.page_owner(page_id) or user_id = auth.uid());
drop policy if exists pi_r on public.page_invites;
drop policy if exists pi_d on public.page_invites;
create policy pi_r on public.page_invites for select using (public.page_owner(page_id));
create policy pi_d on public.page_invites for delete using (public.page_owner(page_id));

create or replace function public.share_page(pid text, mail text, r text default 'editor') returns text
language plpgsql security definer set search_path = '' as $$
declare ws uuid; u uuid;
begin
  if not public.page_owner(pid) then raise exception 'Nur der Eigentümer kann teilen'; end if;
  if r not in ('editor', 'viewer', 'reader') then raise exception 'Unbekannte Rolle'; end if;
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

-- In ein Team verschieben: nur der Eigentümer (und Schreibrecht in beiden Bereichen)
create or replace function public.move_page(pid text, ws uuid, fid text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare old_ws uuid; f text;
begin
  select workspace_id into old_ws from public.pages where id = pid;
  if old_ws is null then raise exception 'Seite nicht gefunden'; end if;
  if not public.page_owner(pid) then raise exception 'Nur der Eigentümer kann die Seite verschieben'; end if;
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
  delete from public.page_members pm where pm.page_id = pid
    and exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = pm.user_id);
  update public.page_members set workspace_id = ws where page_id = pid;
  return f;
end $$;

revoke all on function public.page_owner(text), public.can_comment_page(text) from public, anon;
grant execute on function public.page_owner(text), public.can_comment_page(text) to authenticated;

-- ── Name des Eigentümers für Personen, mit denen eine Seite geteilt ist ────
-- page_gate merkt sich den Eigentümer; der Sync schickt dann dessen Mitgliedszeilen (Name, E-Mail) mit.
alter table public.page_gate add column if not exists owner_id uuid references auth.users on delete cascade;
update public.page_gate g set owner_id = p.owner_id from public.pages p where p.id = g.page_id and g.owner_id is null;

create or replace function public.gate_refresh(s uuid, u uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.session_gate where session_id = s;
  insert into public.session_gate (session_id, workspace_id, user_id)
  select s, workspace_id, u from public.workspace_members where user_id = u
  on conflict do nothing;
  delete from public.page_gate where session_id = s;
  insert into public.page_gate (session_id, page_id, user_id, owner_id)
  select s, m.page_id, u, p.owner_id from public.page_members m join public.pages p on p.id = m.page_id where m.user_id = u
  on conflict do nothing;
$$;

create or replace function public.gate_on_page_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.page_gate (session_id, page_id, user_id, owner_id)
    select a.session_id, new.page_id, new.user_id, (select owner_id from public.pages where id = new.page_id)
    from public.approved_sessions a where a.user_id = new.user_id
    on conflict do nothing;
    return new;
  end if;
  delete from public.page_gate where page_id = old.page_id and user_id = old.user_id;
  return old;
end $$;

-- ── Doppelte persönliche Bereiche zusammenführen (zweiter „Privat“-Ordner) ──
-- Je Person bleibt der älteste persönliche Bereich; Seiten aus jüngeren wandern in dessen ersten Ordner.
alter table public.pages disable trigger page_move_guard;
do $$
declare d record; keep uuid; f text;
begin
  for d in
    select w.id, w.owner_id from public.workspaces w
    where coalesce(w.kind, 'personal') = 'personal'
      and exists (
        select 1 from public.workspaces o
        where o.owner_id = w.owner_id and coalesce(o.kind, 'personal') = 'personal'
          and (o.created_at, o.id::text) < (w.created_at, w.id::text)
      )
  loop
    select o.id into keep from public.workspaces o
    where o.owner_id = d.owner_id and coalesce(o.kind, 'personal') = 'personal'
    order by o.created_at, o.id::text limit 1;
    select id into f from public.folders where workspace_id = keep order by pos, created_at limit 1;
    if f is null then
      f := substr(md5(random()::text || clock_timestamp()::text), 1, 16);
      insert into public.folders (id, workspace_id, name, team, pos, owner_id, created_at) values (f, keep, 'Privat', 0, 0, d.owner_id, now());
    end if;
    update public.pages set workspace_id = keep, folder_id = f where workspace_id = d.id;
    update public.page_updates set workspace_id = keep where workspace_id = d.id;
    update public.tasks set workspace_id = keep where workspace_id = d.id;
    update public.comments set workspace_id = keep where workspace_id = d.id;
    update public.shares set workspace_id = keep where workspace_id = d.id;
    update public.page_members set workspace_id = keep where workspace_id = d.id;
    update public.page_invites set workspace_id = keep where workspace_id = d.id;
    delete from public.workspaces where id = d.id;
  end loop;
end $$;
-- Doppelte „Privat“-Ordner im selben persönlichen Bereich: Seiten in den ältesten, die anderen löschen
do $$
declare d record; keep text;
begin
  for d in
    select f.id, f.workspace_id from public.folders f join public.workspaces w on w.id = f.workspace_id
    where coalesce(w.kind, 'personal') = 'personal' and f.name = 'Privat'
      and exists (
        select 1 from public.folders o where o.workspace_id = f.workspace_id and o.name = 'Privat'
          and (o.created_at, o.id) < (f.created_at, f.id)
      )
  loop
    select o.id into keep from public.folders o where o.workspace_id = d.workspace_id and o.name = 'Privat' order by o.created_at, o.id limit 1;
    update public.pages set folder_id = keep where folder_id = d.id;
    delete from public.folders where id = d.id;
  end loop;
end $$;
alter table public.pages enable trigger page_move_guard;

commit;
