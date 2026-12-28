-- Kauz – 014: rules for pages, teams and devices in one place
-- Run the whole file in the SQL Editor (after 013). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Older versions of the app keep working.
--
--   • Everything that belongs to a page (text, tasks, links, comments, shares) is always in the workspace of
--     that page. If the page moves, everything moves along, even changes a device uploads later.
--   • The server decides who owns a page. Whoever leaves a team hands over their pages there.
--   • Everything needs an approved session (second factor), creating and deleting included.
--   • "Trust this device" belongs to the current session of the device.
--   • Trash: whether it empties itself is a setting of the workspace, not of every single device.
--   • Grants for page_contributors (012), in case the project doesn't give them by itself.

begin;

-- ── Helpers ───────────────────────────────────────────────────────────────

/** Lets the app know which migration the server has. */
create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 14 $$;

/** Switch for the functions in this file, only for the current transaction. Can't be set through the API. */
create or replace function public.server_job_() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is null or coalesce(current_setting('kauz.server', true), '') = '1'
$$;

/** Workspace without any other members: just created or personal. */
create or replace function public.only_me_in(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.session_ok() and not exists (
    select 1 from public.workspace_members where workspace_id = ws and user_id <> auth.uid()
  )
$$;

/** Owner of the page, as long as they may write in its workspace. */
create or replace function public.page_owner(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.pages p
    where p.id = pid and p.owner_id = auth.uid() and public.can_write(p.workspace_id)
  )
$$;

-- ── Existing data ─────────────────────────────────────────────────────────

update public.page_updates x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;
update public.tasks x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;
update public.comments x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;
update public.page_members x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;
update public.page_invites x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;
update public.page_contributors x set workspace_id = p.workspace_id from public.pages p where p.id = x.page_id and x.workspace_id <> p.workspace_id;

-- Public links that don't match the workspace of their page
do $$
declare n integer;
begin
  delete from public.shares s using public.pages p where p.id = s.page_id and s.workspace_id <> p.workspace_id;
  get diagnostics n = row_count;
  if n > 0 then raise notice 'Kauz 014: % öffentliche(r) Link(s) abgeschaltet, bitte bei Bedarf neu anlegen', n; end if;
end $$;

-- Pages and teams whose owner has left go to the first manager
update public.pages p set owner_id = o.user_id
from (select distinct on (workspace_id) workspace_id, user_id from public.workspace_members where role = 'owner' order by workspace_id, created_at) o
where o.workspace_id = p.workspace_id
  and not exists (select 1 from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = p.owner_id);

update public.workspaces w set owner_id = o.user_id
from (select distinct on (workspace_id) workspace_id, user_id from public.workspace_members where role = 'owner' order by workspace_id, created_at) o
where o.workspace_id = w.id and w.kind = 'team'
  and not exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = w.owner_id and m.role = 'owner');

update public.page_gate g set owner_id = p.owner_id from public.pages p where p.id = g.page_id and g.owner_id is distinct from p.owner_id;

-- ── Everything on a page follows the page ─────────────────────────────────

create or replace function public.page_child_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  -- A row never changes its page
  if tg_op = 'UPDATE' then new.page_id := old.page_id; end if;
  select p.workspace_id into ws from public.pages p where p.id = new.page_id;
  if ws is not null then new.workspace_id := ws; end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['page_updates', 'tasks', 'shares', 'comments', 'page_members', 'page_invites', 'page_contributors'] loop
    execute format('drop trigger if exists page_child_guard on public.%I', t);
    execute format('create trigger page_child_guard before insert or update on public.%I for each row execute function public.page_child_guard()', t);
  end loop;
end $$;

create or replace function public.page_update_author() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.server_job_() then new.created_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists page_update_author on public.page_updates;
create trigger page_update_author before insert on public.page_updates
  for each row execute function public.page_update_author();

-- Merging many small updates into one also works on pages shared with single people, but only for the own ones
drop policy if exists pu_d_shared on public.page_updates;
create policy pu_d_shared on public.page_updates for delete
  using (created_by = auth.uid() and public.can_write_page(page_id));

-- ── Pages: owner, moving, trash ───────────────────────────────────────────

create or replace function public.page_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.server_job_() then return new; end if;

  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.created_by := auth.uid();
  else
    new.owner_id := old.owner_id;
    new.created_by := old.created_by;
    new.kind := old.kind;
    -- Someone who was only given this one page neither files it elsewhere nor throws it away
    if not public.can_write(old.workspace_id) then
      new.folder_id := old.folder_id;
      new.trash_at := old.trash_at;
    end if;
    if new.workspace_id is distinct from old.workspace_id
       and not (public.page_owner(old.id) and public.can_write(new.workspace_id)) then
      raise exception 'Nur wem die Seite gehört, kann sie in einen anderen Bereich verschieben' using errcode = '42501';
    end if;
  end if;

  -- Page and folder are in the same workspace, otherwise take the first folder there
  if new.folder_id is not null
     and not exists (select 1 from public.folders where id = new.folder_id and workspace_id = new.workspace_id) then
    new.folder_id := (select id from public.folders where workspace_id = new.workspace_id order by pos, created_at limit 1);
  end if;
  return new;
end $$;

drop trigger if exists page_move_guard on public.pages;
drop function if exists public.page_move_guard();
drop trigger if exists page_guard on public.pages;
create trigger page_guard before insert or update on public.pages
  for each row execute function public.page_guard();

create or replace function public.page_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    update public.page_updates set workspace_id = new.workspace_id where page_id = new.id;
    update public.tasks set workspace_id = new.workspace_id where page_id = new.id;
    update public.comments set workspace_id = new.workspace_id where page_id = new.id;
    update public.shares set workspace_id = new.workspace_id where page_id = new.id;
    update public.page_invites set workspace_id = new.workspace_id where page_id = new.id;
    update public.page_contributors set workspace_id = new.workspace_id where page_id = new.id;
    -- Members of the new workspace don't need a share of their own any more
    delete from public.page_members pm where pm.page_id = new.id
      and exists (select 1 from public.workspace_members m where m.workspace_id = new.workspace_id and m.user_id = pm.user_id);
    update public.page_members set workspace_id = new.workspace_id where page_id = new.id;
  end if;
  if new.owner_id is distinct from old.owner_id then
    update public.page_gate set owner_id = new.owner_id where page_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists page_moved on public.pages;
create trigger page_moved after update of workspace_id, owner_id on public.pages
  for each row execute function public.page_moved();

/** Moves a page to another workspace, into folder fid or the first one there. */
create or replace function public.move_page(pid text, ws uuid, fid text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare f text;
begin
  if not exists (select 1 from public.pages where id = pid) then raise exception 'Seite nicht gefunden'; end if;
  if not public.page_owner(pid) then raise exception 'Nur der Eigentümer kann die Seite verschieben'; end if;
  if not public.can_write(ws) then raise exception 'Keine Berechtigung'; end if;
  f := coalesce(
    (select id from public.folders where id = fid and workspace_id = ws),
    (select id from public.folders where workspace_id = ws order by pos, created_at limit 1)
  );
  update public.pages set workspace_id = ws, folder_id = f, updated_at = now() where id = pid;
  return f;
end $$;

create or replace function public.folder_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.workspace_id := old.workspace_id;
  return new;
end $$;
drop trigger if exists folder_guard on public.folders;
create trigger folder_guard before update on public.folders
  for each row execute function public.folder_guard();

-- ── Workspaces and members ────────────────────────────────────────────────

alter table public.workspaces add column if not exists auto_trash integer not null default 1; -- 1 = empty the trash after 30 days

drop policy if exists ws_select on public.workspaces;
create policy ws_select on public.workspaces for select
  using (public.is_member(id) or (owner_id = auth.uid() and public.only_me_in(id)));

drop policy if exists ws_insert on public.workspaces;
create policy ws_insert on public.workspaces for insert
  with check (owner_id = auth.uid() and public.only_me_in(id));

drop policy if exists ws_update on public.workspaces;
create policy ws_update on public.workspaces for update
  using (public.is_owner(id) or (owner_id = auth.uid() and public.only_me_in(id)))
  with check (public.is_owner(id) or (owner_id = auth.uid() and public.only_me_in(id)));

-- Workspaces are only deleted by delete_team(), which keeps their pages
drop policy if exists ws_delete on public.workspaces;

drop policy if exists wm_select on public.workspace_members;
create policy wm_select on public.workspace_members for select
  using (public.is_member(workspace_id) or (user_id = auth.uid() and public.session_ok()));

-- People add themselves only while creating a workspace, otherwise by invitation
drop policy if exists wm_insert on public.workspace_members;
create policy wm_insert on public.workspace_members for insert
  with check (
    user_id = auth.uid() and role = 'owner' and public.only_me_in(workspace_id)
    and exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid())
  );

create or replace function public.workspace_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.server_job_() then
    new.owner_id := old.owner_id;
    new.kind := old.kind;
  end if;
  return new;
end $$;
drop trigger if exists workspace_guard on public.workspaces;
create trigger workspace_guard before update on public.workspaces
  for each row execute function public.workspace_guard();

create or replace function public.member_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.workspace_id := old.workspace_id;
  new.user_id := old.user_id;
  return new;
end $$;
drop trigger if exists member_guard on public.workspace_members;
create trigger member_guard before update on public.workspace_members
  for each row execute function public.member_guard();

/** Whoever leaves a team hands over their pages there to a manager. */
create or replace function public.member_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
declare heir uuid; prev text := current_setting('kauz.server', true);
begin
  -- The whole workspace is being deleted
  if not exists (select 1 from public.workspaces where id = old.workspace_id) then return old; end if;
  select m.user_id into heir from public.workspace_members m
   where m.workspace_id = old.workspace_id and m.role = 'owner' and m.user_id <> old.user_id
   order by (m.user_id = auth.uid()) desc nulls last, m.created_at limit 1;
  if heir is null then return old; end if;
  perform set_config('kauz.server', '1', true);
  update public.pages set owner_id = heir where workspace_id = old.workspace_id and owner_id = old.user_id;
  update public.workspaces set owner_id = heir where id = old.workspace_id and owner_id = old.user_id and kind = 'team';
  perform set_config('kauz.server', coalesce(prev, ''), true);
  return old;
end $$;
drop trigger if exists member_gone on public.workspace_members;
create trigger member_gone after delete on public.workspace_members
  for each row execute function public.member_gone();

/** Teams and their pages survive when the account of their owner is deleted, the next person in the team takes over. */
create or replace function public.account_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w record; heir uuid;
begin
  for w in
    select id, owner_id from public.workspaces where kind = 'team' and (owner_id = old.id
      or id in (select workspace_id from public.workspace_members where user_id = old.id))
  loop
    select m.user_id into heir from public.workspace_members m
     where m.workspace_id = w.id and m.user_id <> old.id
     order by (m.role = 'owner') desc, (m.role = 'editor') desc, m.created_at limit 1;
    continue when heir is null;
    if not exists (select 1 from public.workspace_members where workspace_id = w.id and role = 'owner' and user_id <> old.id) then
      update public.workspace_members set role = 'owner' where workspace_id = w.id and user_id = heir;
    end if;
    if w.owner_id = old.id then update public.workspaces set owner_id = heir where id = w.id; end if;
    update public.pages set owner_id = heir where workspace_id = w.id and owner_id = old.id;
  end loop;
  return old;
end $$;
do $$
begin
  create or replace trigger kauz_account_gone before delete on auth.users for each row execute function public.account_gone();
exception when insufficient_privilege then
  raise notice 'Kauz 014: Auf auth.users darf dieses Projekt keinen Trigger anlegen. Vor dem Löschen eines Kontos die Teams von Hand übergeben.';
end $$;

/**
 * Deletes a team (managers only). Its pages move to the personal workspace of the caller, into the folder
 * "Aus <team>", and belong to them. Returns the number of pages.
 */
create or replace function public.delete_team(ws uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare mine uuid; f text; n integer; nm text;
begin
  if not public.is_owner(ws) then raise exception 'Nur Verwalter können das Team löschen'; end if;
  select name into nm from public.workspaces where id = ws and kind = 'team';
  if nm is null then raise exception 'Kein Team'; end if;
  select w.id into mine from public.workspaces w
   where w.owner_id = auth.uid() and coalesce(w.kind, 'personal') = 'personal'
   order by w.created_at limit 1;
  if mine is null then raise exception 'Kein persönlicher Bereich gefunden'; end if;
  select count(*) into n from public.pages where workspace_id = ws;
  if n > 0 then
    f := substr(md5(random()::text || clock_timestamp()::text), 1, 16);
    insert into public.folders (id, workspace_id, name, team, pos, owner_id, created_at)
    values (f, mine, 'Aus ' || nm, 0, 1000, auth.uid(), now());
    perform set_config('kauz.server', '1', true);
    update public.pages set workspace_id = mine, folder_id = f, owner_id = auth.uid() where workspace_id = ws;
    perform set_config('kauz.server', '', true);
  end if;
  delete from public.workspaces where id = ws;
  return n;
end $$;

-- ── Comments, shares, profiles, links ─────────────────────────────────────

drop policy if exists com_d on public.comments;
create policy com_d on public.comments for delete
  using (public.can_read_page(page_id) and (author_id = auth.uid() or public.is_owner(workspace_id)));

drop policy if exists pm_d on public.page_members;
create policy pm_d on public.page_members for delete
  using (public.page_owner(page_id) or (user_id = auth.uid() and public.session_ok()));

drop policy if exists profiles_r on public.profiles;
create policy profiles_r on public.profiles for select using (
  id = auth.uid() or (public.session_ok() and exists (
    select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = profiles.id
  ))
);

/** A share ID is used only once. Uploading the same link again after an interruption is fine. */
create or replace function public.share_reserve() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.shares where id = new.id and page_id = new.page_id) then return new; end if;
  insert into public.used_share_ids (id) values (new.id);   -- fails if it was used before
  return new;
end $$;

-- ── Devices: trust belongs to the current session ─────────────────────────

create or replace function public.session_open(device text, trust text) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); u uuid := auth.uid(); m integer; t uuid;
begin
  if s is null or u is null then raise exception 'nicht angemeldet'; end if;
  delete from public.approved_sessions a
  where a.user_id = u and not exists (select 1 from auth.sessions x where x.id = a.session_id);
  delete from public.trusted_devices where user_id = u and expires_at < now();

  -- From now on the trust token belongs to this session
  if nullif(trust, '') is not null then
    update public.trusted_devices
       set last_used = now(), session_id = s, device = coalesce(nullif(session_open.device, ''), trusted_devices.device)
     where user_id = u and token_hash = public.sha_(trust) and expires_at > now()
    returning id into t;
  end if;

  if exists (select 1 from public.approved_sessions where session_id = s) then
    update public.approved_sessions set seen_at = now(), device = coalesce(nullif(session_open.device, ''), approved_sessions.device) where session_id = s;
    perform public.gate_refresh(s, u);
    return 'ok';
  end if;

  select coalesce(p.mfa, 0) into m from public.profiles p where p.id = u;
  -- No second factor, confirmed with an authenticator app (aal2) or a trusted device
  if coalesce(m, 0) = 0 or coalesce(auth.jwt() ->> 'aal', '') = 'aal2' or t is not null then
    perform public.approve_session_(s, u, session_open.device);
    return 'ok';
  end if;

  if not exists (select 1 from public.auth_reqs where session_id = s and status in ('pending', 'shown', 'locked')) then
    insert into public.auth_reqs (user_id, session_id, device, num)
    values (u, s, coalesce(session_open.device, ''), 10 + floor(random() * 90)::int);
  end if;
  return 'code';
end $$;

-- Trust that belongs to no session any more. These devices ask for the second factor once at the next sign-in.
delete from public.trusted_devices t
 where t.session_id is null or not exists (select 1 from public.approved_sessions a where a.session_id = t.session_id);

-- ── Grants ────────────────────────────────────────────────────────────────

revoke all on function public.server_job_(),
  public.page_child_guard(), public.page_update_author(), public.page_guard(), public.page_moved(), public.folder_guard(),
  public.workspace_guard(), public.member_guard(), public.member_gone(), public.account_gone() from public, anon, authenticated;
revoke all on function public.kauz_schema(), public.only_me_in(uuid), public.page_owner(text),
  public.move_page(text, uuid, text), public.delete_team(uuid), public.session_open(text, text) from public, anon;
grant execute on function public.kauz_schema(), public.only_me_in(uuid), public.page_owner(text),
  public.move_page(text, uuid, text), public.delete_team(uuid), public.session_open(text, text) to authenticated;

grant select, insert, update, delete on public.page_contributors to authenticated;
drop policy if exists pc_d on public.page_contributors;
create policy pc_d on public.page_contributors for delete to authenticated
  using (user_id = auth.uid() and public.session_ok());

-- PowerSync reads with a role of its own. Whoever may read page_updates needs these tables as well
do $$
declare r record;
begin
  for r in
    select rolname from pg_roles
    where rolreplication and not rolsuper and rolname <> current_user and has_table_privilege(oid, 'public.page_updates', 'select')
  loop
    begin
      execute format('grant select on public.page_contributors, public.page_members, public.page_gate, public.session_gate to %I', r.rolname);
    exception when others then
      raise notice 'Kauz 014: Rechte für % bitte von Hand vergeben: %', r.rolname, sqlerrm;
    end;
  end loop;
end $$;

commit;
