-- Kauz – 015: companies
-- Run the whole file in the SQL Editor (after 014). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Private accounts and older versions of the app keep working.
--
--   • An account belongs to at most one company, and then everything it has belongs to the company.
--     Nothing is shared or moved between a company and the outside.
--   • The administration sets up people, groups, system folders and rules. It sees names and numbers, no content.
--     It has to confirm with an authenticator app, not longer than 8 hours ago.
--   • Groups are teams of the company. Role 'owner' leads the group, 'editor' works in it.
--   • The tables of this file can't be reached through the API, only through the functions below.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 15 $$;
-- The sign-in screen asks before anybody has signed in
grant execute on function public.kauz_schema() to anon;

-- ── Tables ────────────────────────────────────────────────────────────────

create table public.companies (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) between 1 and 100),
  public_links  boolean not null default false,
  agents        boolean not null default false,
  created_at    timestamptz not null default now()
);

create table public.company_members (
  user_id     uuid primary key references auth.users on delete cascade,   -- one company per account
  company_id  uuid not null references public.companies on delete cascade,
  admin       boolean not null default false,
  external    boolean not null default false,
  blocked_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (not (admin and external))
);
create index on public.company_members (company_id);

create table public.company_invites (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies on delete cascade,
  email       text not null,
  external    boolean not null default false,
  groups      uuid[] not null default '{}',
  token_hash  text not null,
  invited_by  uuid references auth.users on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days'
);
create unique index on public.company_invites (company_id, lower(email));

create table public.company_log (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies on delete cascade,
  group_id    uuid,
  actor_id    uuid,
  person_id   uuid,
  action      text not null,
  detail      text not null default '',
  created_at  timestamptz not null default now()
);
create index on public.company_log (company_id, id);
create index on public.company_log (group_id, id);

alter table public.workspaces add column company_id uuid references public.companies on delete cascade;
create index on public.workspaces (company_id);
alter table public.folders add column system integer not null default 0;   -- 1 = set by the administration

alter table public.companies       enable row level security;
alter table public.company_members enable row level security;
alter table public.company_invites enable row level security;
alter table public.company_log     enable row level security;
revoke all on public.companies, public.company_members, public.company_invites, public.company_log from public, anon, authenticated;

-- ── Helpers ───────────────────────────────────────────────────────────────

create function public.company_of_(u uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.company_members where user_id = u
$$;

create function public.company_ws(ws uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.workspaces where id = ws
$$;

/** Blocked people have no approved session, whatever else is left of their sign-in. */
create or replace function public.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.approved_sessions
    where session_id = public.jwt_session() and user_id = auth.uid()
  ) and not exists (
    select 1 from public.company_members where user_id = auth.uid() and blocked_at is not null
  );
$$;

create function public.session_blocked_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.company_members where user_id = new.user_id and blocked_at is not null) then
    raise exception 'Dieses Konto ist gesperrt. Wende dich an die Administration deiner Firma.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger session_blocked before insert on public.approved_sessions
  for each row execute function public.session_blocked_();

/** Confirmed with an authenticator app within the last 8 hours. */
create function public.fresh_factor_() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' and exists (
    select 1 from jsonb_array_elements(
      case when jsonb_typeof(auth.jwt()::jsonb -> 'amr') = 'array' then auth.jwt()::jsonb -> 'amr' else '[]'::jsonb end) a
    where a ->> 'method' = 'totp' and (a ->> 'timestamp')::numeric > extract(epoch from now()) - 8 * 3600
  )
$$;

/** The company the caller administrates right now. Raises an exception for everybody else. */
create function public.admin_company_() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  select company_id into c from public.company_members where user_id = auth.uid() and admin and blocked_at is null;
  if c is null or not public.session_ok() then raise exception 'Nur für die Administration' using errcode = '42501'; end if;
  if not public.fresh_factor_() then
    raise exception 'Bitte mit der Authenticator-App bestätigen' using errcode = '42501', hint = 'second_factor';
  end if;
  return c;
end $$;

/** A group of company c, otherwise an exception. */
create function public.company_group_(c uuid, ws uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspaces where id = ws and company_id = c and kind = 'team') then
    raise exception 'Diese Gruppe gibt es nicht';
  end if;
end $$;

/** Somebody who works in company c, otherwise an exception. */
create function public.company_person_(c uuid, u uuid) returns public.company_members
language plpgsql stable security definer set search_path = '' as $$
declare m public.company_members;
begin
  select * into m from public.company_members where user_id = u and company_id = c;
  if m.user_id is null then raise exception 'Diese Person ist nicht in der Firma'; end if;
  return m;
end $$;

create function public.company_note_(c uuid, action text, grp uuid default null, person uuid default null, detail text default '') returns void
language sql security definer set search_path = '' as $$
  insert into public.company_log (company_id, group_id, actor_id, person_id, action, detail)
  values (c, grp, auth.uid(), person, action, coalesce(detail, ''))
$$;

create function public.id16_() returns text
language sql volatile set search_path = '' as $$ select substr(replace(gen_random_uuid()::text, '-', ''), 1, 16) $$;

/** Two people who share a group or a page. External people only see those. */
create function public.in_contact_(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members x join public.workspace_members y on y.workspace_id = x.workspace_id
    where x.user_id = a and y.user_id = b
  ) or exists (
    with seen as (
      select pm.page_id, pm.user_id from public.page_members pm
      union all select p.id, p.owner_id from public.pages p join public.page_members pm on pm.page_id = p.id
    )
    select 1 from seen x join seen y on y.page_id = x.page_id where x.user_id = a and y.user_id = b
  )
$$;

-- ── The border around a company ───────────────────────────────────────────

create function public.workspace_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare mine uuid := public.company_of_(new.owner_id);
begin
  if tg_op = 'UPDATE' then
    if not public.server_job_() then new.company_id := old.company_id; end if;
    return new;
  end if;
  if public.server_job_() then return new; end if;
  new.company_id := mine;
  if mine is not null and new.kind = 'team' then
    -- Repeating an upload of a group that is there already ends up in the update
    if exists (select 1 from public.workspaces where id = new.id) then return new; end if;
    raise exception 'Gruppen legt die Administration deiner Firma an' using errcode = '42501';
  end if;
  if mine is not null and exists (
    select 1 from public.workspaces where owner_id = new.owner_id and kind = 'personal' and id <> new.id
  ) then
    raise exception 'Den privaten Bereich gibt es nur einmal' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger workspace_company before insert or update on public.workspaces
  for each row execute function public.workspace_company_();

create function public.member_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.company_of_(new.user_id) is distinct from public.company_ws(new.workspace_id) then
    raise exception 'Firma und außerhalb sind getrennt' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger member_company before insert on public.workspace_members
  for each row execute function public.member_company_();

create function public.page_member_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ws uuid; mine uuid := auth.uid();
begin
  select workspace_id into ws from public.pages where id = new.page_id;
  if public.company_of_(new.user_id) is distinct from public.company_ws(ws) then
    raise exception 'Teilen geht nur innerhalb der Firma' using errcode = '42501';
  end if;
  if exists (select 1 from public.company_members where user_id = new.user_id and blocked_at is not null) then
    raise exception 'Dieses Konto ist gesperrt' using errcode = '42501';
  end if;
  if exists (select 1 from public.company_members where user_id = mine and external) and not public.in_contact_(mine, new.user_id) then
    raise exception 'Teilen geht nur innerhalb der Firma' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger page_member_company before insert on public.page_members
  for each row execute function public.page_member_company_();

create function public.invite_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.company_ws(new.workspace_id) is not null then
    raise exception '%', case tg_table_name when 'page_invites' then 'Teilen geht nur innerhalb der Firma'
      else 'Leute von außen lädt die Administration deiner Firma ein' end using errcode = '42501';
  end if;
  return new;
end $$;
create trigger invite_company before insert on public.workspace_invites
  for each row execute function public.invite_company_();
create trigger invite_company before insert on public.page_invites
  for each row execute function public.invite_company_();

-- ── Inside a company: groups, folders, public links ───────────────────────

-- Members and names of groups only change through the functions below
create policy company_ws_u on public.workspaces as restrictive for update
  using (company_id is null or kind = 'personal') with check (company_id is null or kind = 'personal');
create policy company_wm_u on public.workspace_members as restrictive for update
  using (public.company_ws(workspace_id) is null);
create policy company_wm_d on public.workspace_members as restrictive for delete
  using (public.company_ws(workspace_id) is null);

/** Groups: only who leads them. Private: exactly one folder. */
create function public.may_folder(ws uuid, fid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select w.company_id is null
      or (w.kind = 'team' and public.is_owner(ws))
      or (w.kind = 'personal' and not exists (select 1 from public.folders f where f.workspace_id = ws and f.id <> fid))
  from public.workspaces w where w.id = ws
$$;
create policy company_f_i on public.folders as restrictive for insert with check (public.may_folder(workspace_id, id));
create policy company_f_u on public.folders as restrictive for update using (public.may_folder(workspace_id, id));
create policy company_f_d on public.folders as restrictive for delete
  using (public.company_ws(workspace_id) is null or (system = 0 and public.may_folder(workspace_id, id)));

create function public.folder_system_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.server_job_() then new.system := case when tg_op = 'UPDATE' then old.system else 0 end; end if;
  return new;
end $$;
create trigger folder_system before insert or update on public.folders
  for each row execute function public.folder_system_();

create function public.may_link(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select w.company_id is null or (c.public_links and (w.kind = 'personal' or public.is_owner(ws)))
  from public.workspaces w left join public.companies c on c.id = w.company_id where w.id = ws
$$;
create policy company_s_i on public.shares as restrictive for insert with check (public.may_link(workspace_id));
create policy company_s_u on public.shares as restrictive for update using (public.may_link(workspace_id));

-- Moving a page from Private into a group takes its link along, there the rule of the group counts
create function public.page_moved_link_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id and new.workspace_id is not null
     and exists (select 1 from public.workspaces where id = new.workspace_id and company_id is not null and kind = 'team')
     and not coalesce(public.is_owner(new.workspace_id), false) then
    delete from public.shares where page_id = new.id;
  end if;
  return null;
end $$;
create trigger page_moved_link after update of workspace_id on public.pages
  for each row execute function public.page_moved_link_();

-- ── Trash of a group ──────────────────────────────────────────────────────

/** Deleting for good: whoever leads the group, everybody else once a page has been in the trash for 30 days. */
create function public.may_purge(ws uuid, trashed timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select w.company_id is null or w.kind = 'personal' or public.is_owner(ws) or coalesce(trashed <= now() - interval '30 days', false)
  from public.workspaces w where w.id = ws
$$;
create policy company_p_d on public.pages as restrictive for delete using (public.may_purge(workspace_id, trash_at));

/** The app deletes the content before the page. If the page has to stay, its content stays as well. */
create function public.may_purge_part(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.trash_at is null or public.may_purge(p.workspace_id, p.trash_at) from public.pages p where p.id = pid), true)
$$;
create policy company_pu_d on public.page_updates as restrictive for delete using (public.may_purge_part(page_id));
create policy company_t_d on public.tasks as restrictive for delete using (public.may_purge_part(page_id));
create policy company_c_d on public.comments as restrictive for delete using (public.may_purge_part(page_id));

create function public.page_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if public.server_job_() or public.company_ws(new.workspace_id) is null then return new; end if;
  if tg_op = 'UPDATE' and new.workspace_id is distinct from old.workspace_id then
    select kind into k from public.workspaces where id = old.workspace_id;
    if k = 'team' and not public.is_owner(old.workspace_id) then
      raise exception 'Seiten nimmt nur der Minichef aus der Gruppe heraus' using errcode = '42501';
    end if;
  end if;
  -- The 30 days count from when the server hears of it, not from what a device says
  if new.trash_at is not null then
    new.trash_at := case when tg_op = 'UPDATE' then coalesce(old.trash_at, now()) else now() end;
  end if;
  return new;
end $$;
create trigger page_company before insert or update on public.pages
  for each row execute function public.page_company_();

create or replace function public.leave_team(ws uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  if public.company_ws(ws) is not null then raise exception 'Aus einer Gruppe nimmt dich der Minichef oder die Administration heraus'; end if;
  select role into r from public.workspace_members where workspace_id = ws and user_id = auth.uid();
  if r is null then return; end if;
  if r = 'owner' and not exists (
    select 1 from public.workspace_members where workspace_id = ws and role = 'owner' and user_id <> auth.uid()
  ) then
    raise exception 'Du bist der einzige Verwalter. Mach zuerst jemand anderen zum Verwalter oder lösch das Team.';
  end if;
  delete from public.workspace_members where workspace_id = ws and user_id = auth.uid();
end $$;

-- delete_team() takes all pages into the private folder of the caller. In a company, group_delete() does it instead
create function public.team_delete_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.company_id is not null and old.kind = 'team' and coalesce(current_setting('kauz.company', true), '') <> '1'
     and auth.uid() is not null then
    raise exception 'Gruppen löscht die Administration deiner Firma' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger team_delete_company before delete on public.workspaces
  for each row execute function public.team_delete_company_();

-- ── Founding, inviting, joining ───────────────────────────────────────────

/** A new account: only its own private folder, nothing shared with others. */
create function public.fresh_account_() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.company_of_(auth.uid()) is null
    and not exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
                    where m.user_id = auth.uid() and (w.kind = 'team' or w.owner_id <> auth.uid()))
    and not exists (select 1 from public.workspaces w join public.workspace_members m on m.workspace_id = w.id
                    where w.owner_id = auth.uid() and m.user_id <> auth.uid())
    and not exists (select 1 from public.page_members where user_id = auth.uid())
    and not exists (select 1 from public.page_members pm join public.workspaces w on w.id = pm.workspace_id where w.owner_id = auth.uid())
$$;

create function public.enter_company_(c uuid, adm boolean, ext boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.fresh_account_() then
    raise exception 'Mit diesem Konto gibt es schon Teams oder geteilte Seiten. Nimm für die Firma eine andere E-Mail-Adresse.';
  end if;
  insert into public.company_members (user_id, company_id, admin, external) values (auth.uid(), c, adm, ext);
  perform set_config('kauz.server', '1', true);
  update public.workspaces set company_id = c where owner_id = auth.uid();
  perform set_config('kauz.server', '', true);
  delete from public.shares s using public.workspaces w where w.id = s.workspace_id and w.owner_id = auth.uid();
  delete from public.page_invites i using public.workspaces w where w.id = i.workspace_id and w.owner_id = auth.uid();
end $$;

/** Founds a company. Whoever does it is its first administrator. */
create function public.company_create(name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  insert into public.companies (name) values (trim(company_create.name)) returning id into c;
  perform public.enter_company_(c, true, false);
  perform public.company_note_(c, 'company_created', null, auth.uid(), trim(company_create.name));
  return c;
end $$;

/** Invites somebody. Returns the secret for the link, it can't be read again later. */
create function public.company_invite(mail text, external boolean default false, groups uuid[] default '{}') returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); g uuid;
begin
  mail := lower(trim(mail));
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Keine gültige E-Mail-Adresse'; end if;
  if exists (select 1 from public.company_members m join public.profiles p on p.id = m.user_id where m.company_id = c and lower(p.email) = mail) then
    raise exception 'Diese Person ist schon in der Firma';
  end if;
  foreach g in array coalesce(groups, '{}') loop perform public.company_group_(c, g); end loop;
  insert into public.company_invites (company_id, email, external, groups, token_hash, invited_by)
  values (c, mail, coalesce(company_invite.external, false), coalesce(company_invite.groups, '{}'), public.sha_(t), auth.uid())
  on conflict (company_id, lower(email)) do update
    set external = excluded.external, groups = excluded.groups, token_hash = excluded.token_hash,
        invited_by = excluded.invited_by, created_at = now(), expires_at = excluded.expires_at;
  perform public.company_note_(c, 'invited', null, null, mail);
  return t;
end $$;

create function public.company_invite_cancel(inv uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m text;
begin
  delete from public.company_invites where id = inv and company_id = c returning email into m;
  if m is not null then perform public.company_note_(c, 'invite_cancelled', null, null, m); end if;
end $$;

/** Who invites, to show it before joining. Needs the same as joining. */
create function public.company_invite_info(token text) returns table (name text, external boolean)
language sql stable security definer set search_path = '' as $$
  select c.name, i.external from public.company_invites i join public.companies c on c.id = i.company_id
  where i.token_hash = public.sha_(token) and lower(i.email) = lower(auth.email()) and i.expires_at > now() and public.session_ok()
$$;

/** Joins the company of an invitation. Needs the secret and the invited address. */
create function public.company_join(token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.company_invites; g uuid;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  select * into i from public.company_invites
   where token_hash = public.sha_(token) and lower(email) = lower(auth.email()) and expires_at > now();
  if i.id is null then raise exception 'Die Einladung gilt nicht (mehr) oder ist für eine andere E-Mail-Adresse'; end if;
  perform public.enter_company_(i.company_id, false, i.external);
  foreach g in array i.groups loop
    insert into public.workspace_members (id, workspace_id, user_id, role)
    select gen_random_uuid(), w.id, auth.uid(), 'editor' from public.workspaces w where w.id = g and w.company_id = i.company_id and w.kind = 'team'
    on conflict (workspace_id, user_id) do nothing;
  end loop;
  delete from public.company_invites where id = i.id;
  perform public.company_note_(i.company_id, 'joined', null, auth.uid());
  return i.company_id;
end $$;

-- ── What everybody in the company may ask ─────────────────────────────────

create function public.my_company() returns table (
  id uuid, name text, admin boolean, external boolean, public_links boolean, agents boolean, factor_ok boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, m.admin, m.external, c.public_links, c.agents, public.fresh_factor_()
  from public.company_members m join public.companies c on c.id = m.company_id
  where m.user_id = auth.uid() and public.session_ok()
$$;

/** Colleagues, for sharing. External people only get those they have to do with. */
create function public.company_people() returns table (user_id uuid, name text, email text, external boolean)
language sql stable security definer set search_path = '' as $$
  select o.user_id, p.name, p.email, o.external
  from public.company_members me
  join public.company_members o on o.company_id = me.company_id and o.blocked_at is null
  join public.profiles p on p.id = o.user_id
  where me.user_id = auth.uid() and public.session_ok()
    and (not me.external or o.user_id = me.user_id or public.in_contact_(me.user_id, o.user_id))
  order by p.name, p.email
$$;

/** What the administration changed about a group, for its members. */
create function public.group_log(ws uuid) returns table (action text, actor text, person text, detail text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.action, coalesce(a.name, ''), coalesce(p.name, ''), l.detail, l.created_at
  from public.company_log l left join public.profiles a on a.id = l.actor_id left join public.profiles p on p.id = l.person_id
  where l.group_id = ws and public.is_member(ws) order by l.id desc limit 100
$$;

-- ── Groups ────────────────────────────────────────────────────────────────

create function public.group_create(name text, leads uuid[], folders text[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); g uuid := gen_random_uuid(); u uuid; f text; n integer := 0; m public.company_members;
begin
  name := trim(name);
  if coalesce(name, '') = '' then raise exception 'Die Gruppe braucht einen Namen'; end if;
  if coalesce(array_length(leads, 1), 0) = 0 then raise exception 'Die Gruppe braucht einen Minichef'; end if;
  foreach u in array leads loop
    m := public.company_person_(c, u);
    if m.external or m.blocked_at is not null then raise exception 'Diese Person kann keine Gruppe leiten'; end if;
  end loop;
  perform set_config('kauz.server', '1', true);
  insert into public.workspaces (id, name, owner_id, kind, company_id) values (g, group_create.name, leads[1], 'team', c);
  insert into public.workspace_members (id, workspace_id, user_id, role)
  select gen_random_uuid(), g, x, 'owner' from (select distinct unnest(leads) x) l;
  foreach f in array coalesce(folders, '{}') loop
    continue when trim(f) = '';
    insert into public.folders (id, workspace_id, name, team, pos, owner_id, system) values (public.id16_(), g, trim(f), 1, n, leads[1], 1);
    n := n + 1;
  end loop;
  -- A group always has a folder to put pages in
  if n = 0 then insert into public.folders (id, workspace_id, name, team, pos, owner_id, system) values (public.id16_(), g, group_create.name, 1, 0, leads[1], 1); end if;
  perform set_config('kauz.server', '', true);
  perform public.company_note_(c, 'group_created', g, null, group_create.name);
  return g;
end $$;

create function public.group_rename(ws uuid, name text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_();
begin
  perform public.company_group_(c, ws);
  if coalesce(trim(name), '') = '' then raise exception 'Die Gruppe braucht einen Namen'; end if;
  update public.workspaces w set name = trim(group_rename.name) where w.id = ws;
  perform public.company_note_(c, 'group_renamed', ws, null, trim(name));
end $$;

/** Deletes a group. Its pages, if there are any, go to the group target, into a folder of their own. Returns their number. */
create function public.group_delete(ws uuid, target uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); n integer; f text := public.id16_(); nm text; heir uuid;
begin
  perform public.company_group_(c, ws);
  select name into nm from public.workspaces where id = ws;
  select count(*) into n from public.pages where workspace_id = ws;
  if n > 0 then
    if target is null or target = ws then raise exception 'In der Gruppe liegen noch % Seiten. Wähl eine Gruppe, die sie übernimmt.', n; end if;
    perform public.company_group_(c, target);
    select user_id into heir from public.workspace_members where workspace_id = target and role = 'owner' order by created_at limit 1;
    perform set_config('kauz.server', '1', true);
    insert into public.folders (id, workspace_id, name, team, pos, owner_id, system) values (f, target, 'Aus ' || nm, 1, 1000, heir, 0);
    update public.pages p set workspace_id = target, folder_id = f,
      owner_id = case when exists (select 1 from public.workspace_members m where m.workspace_id = target and m.user_id = p.owner_id) then p.owner_id else heir end
    where p.workspace_id = ws;
    perform set_config('kauz.server', '', true);
    delete from public.shares s using public.pages p where p.id = s.page_id and p.folder_id = f;
    perform public.company_note_(c, 'group_received', target, null, nm);
  end if;
  perform set_config('kauz.company', '1', true);
  delete from public.workspaces where id = ws;
  perform set_config('kauz.company', '', true);
  perform public.company_note_(c, 'group_deleted', ws, null, nm);
  return n;
end $$;

/** Adds somebody from the company: whoever leads the group, external people only the administration. */
create function public.group_add(ws uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws); m public.company_members; lead boolean := public.is_owner(ws);
begin
  if c is null or not lead then c := public.admin_company_(); end if;
  perform public.company_group_(c, ws);
  m := public.company_person_(c, person);
  if m.blocked_at is not null then raise exception 'Dieses Konto ist gesperrt'; end if;
  if m.external and lead then c := public.admin_company_(); end if;
  insert into public.workspace_members (id, workspace_id, user_id, role) values (gen_random_uuid(), ws, person, 'editor')
  on conflict (workspace_id, user_id) do nothing;
  if found then
    -- As a member they don't need single pages of the group any more
    delete from public.page_members where workspace_id = ws and user_id = person;
    perform public.company_note_(c, 'member_added', ws, person);
  end if;
end $$;

/** Removes somebody. Whoever leads the group can't remove others who lead it. */
create function public.group_remove(ws uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws); r text;
begin
  select role into r from public.workspace_members where workspace_id = ws and user_id = person;
  if c is null or r = 'owner' or not public.is_owner(ws) then c := public.admin_company_(); end if;
  perform public.company_group_(c, ws);
  if r is null then return; end if;
  perform 1 from public.workspaces where id = ws for update;
  if r = 'owner' and not exists (select 1 from public.workspace_members where workspace_id = ws and role = 'owner' and user_id <> person) then
    raise exception 'Die Gruppe braucht einen Minichef';
  end if;
  delete from public.workspace_members where workspace_id = ws and user_id = person;
  perform public.company_note_(c, 'member_removed', ws, person);
end $$;

create function public.group_lead(ws uuid, person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members;
begin
  perform public.company_group_(c, ws);
  m := public.company_person_(c, person);
  perform 1 from public.workspaces where id = ws for update;
  if on_ then
    if m.external or m.blocked_at is not null then raise exception 'Diese Person kann keine Gruppe leiten'; end if;
    insert into public.workspace_members (id, workspace_id, user_id, role) values (gen_random_uuid(), ws, person, 'owner')
    on conflict (workspace_id, user_id) do update set role = 'owner';
  else
    if not exists (select 1 from public.workspace_members where workspace_id = ws and role = 'owner' and user_id <> person) then
      raise exception 'Die Gruppe braucht einen Minichef';
    end if;
    update public.workspace_members set role = 'editor' where workspace_id = ws and user_id = person;
  end if;
  perform public.company_note_(c, case when on_ then 'lead_added' else 'lead_removed' end, ws, person);
end $$;

-- ── Folders of groups ─────────────────────────────────────────────────────

create function public.system_folder_add(ws uuid, name text) returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); f text := public.id16_();
begin
  perform public.company_group_(c, ws);
  if coalesce(trim(name), '') = '' then raise exception 'Der Ordner braucht einen Namen'; end if;
  perform set_config('kauz.server', '1', true);
  insert into public.folders (id, workspace_id, name, team, pos, owner_id, system)
  select f, ws, trim(system_folder_add.name), 1, coalesce(max(x.pos), -1) + 1, (select owner_id from public.workspaces where id = ws), 1
  from public.folders x where x.workspace_id = ws;
  perform set_config('kauz.server', '', true);
  perform public.company_note_(c, 'folder_added', ws, null, trim(name));
  return f;
end $$;

create function public.group_folder_rename(fid text, name text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); ws uuid;
begin
  select workspace_id into ws from public.folders where id = fid;
  perform public.company_group_(c, ws);
  if coalesce(trim(name), '') = '' then raise exception 'Der Ordner braucht einen Namen'; end if;
  update public.folders f set name = trim(group_folder_rename.name) where f.id = fid;
  perform public.company_note_(c, 'folder_renamed', ws, null, trim(name));
end $$;

/** Deletes a folder of a group. Its pages go to the trash of the group. Returns their number. */
create function public.group_folder_delete(fid text) returns integer
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); ws uuid; nm text; other text; n integer;
begin
  select workspace_id, name into ws, nm from public.folders where id = fid;
  perform public.company_group_(c, ws);
  select id into other from public.folders where workspace_id = ws and id <> fid order by pos, created_at limit 1;
  if other is null then raise exception 'Die Gruppe braucht mindestens einen Ordner'; end if;
  perform set_config('kauz.server', '1', true);
  select count(*) into n from public.pages where folder_id = fid and trash_at is null;
  update public.pages set folder_id = other, trash_at = coalesce(trash_at, now()) where folder_id = fid;
  perform set_config('kauz.server', '', true);
  delete from public.folders where id = fid;
  perform public.company_note_(c, 'folder_deleted', ws, null, nm);
  return n;
end $$;

-- ── People and rules ──────────────────────────────────────────────────────

create function public.last_admin_(c uuid, u uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_members where user_id = u and company_id = c and admin and blocked_at is null)
    and not exists (select 1 from public.company_members where company_id = c and admin and blocked_at is null and user_id <> u)
$$;

create function public.company_admin_set(person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members := public.company_person_(c, person);
begin
  perform 1 from public.companies where id = c for update;
  if on_ and (m.external or m.blocked_at is not null) then raise exception 'Diese Person kann nicht in die Administration'; end if;
  if not on_ and public.last_admin_(c, person) then raise exception 'Jemand muss in der Administration bleiben'; end if;
  update public.company_members set admin = on_ where user_id = person;
  perform public.company_note_(c, case when on_ then 'admin_added' else 'admin_removed' end, null, person);
end $$;

/** Blocks an account: signed out everywhere at once, can't come back until it is unblocked. */
create function public.company_block(person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members := public.company_person_(c, person);
begin
  perform 1 from public.companies where id = c for update;
  if on_ and person = auth.uid() then raise exception 'Dich selbst kannst du nicht sperren'; end if;
  if on_ and public.last_admin_(c, person) then raise exception 'Jemand muss in der Administration bleiben'; end if;
  update public.company_members set blocked_at = case when on_ then coalesce(blocked_at, now()) end where user_id = person;
  if on_ then
    delete from public.approved_sessions where user_id = person;
    delete from public.trusted_devices where user_id = person;
    delete from auth.sessions where user_id = person;
  end if;
  perform public.company_note_(c, case when on_ then 'blocked' else 'unblocked' end, null, person);
end $$;

create function public.company_set(name text default null, public_links boolean default null, agents boolean default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_();
begin
  update public.companies x set name = coalesce(nullif(trim(company_set.name), ''), x.name),
    public_links = coalesce(company_set.public_links, x.public_links), agents = coalesce(company_set.agents, x.agents) where x.id = c;
  if company_set.public_links = false then
    delete from public.shares s using public.workspaces w where w.id = s.workspace_id and w.company_id = c;
  end if;
  perform public.company_note_(c, 'rules_changed', null, null,
    concat_ws(', ', 'name=' || nullif(trim(company_set.name), ''), 'public_links=' || company_set.public_links, 'agents=' || company_set.agents));
end $$;

/** Everything the administration sees: names and numbers, never titles or content. */
create function public.company_overview() returns json
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.admin_company_();
begin
  return json_build_object(
    'company', (select json_build_object('id', x.id, 'name', x.name, 'public_links', x.public_links, 'agents', x.agents) from public.companies x where x.id = c),
    'people', (select coalesce(json_agg(json_build_object('id', m.user_id, 'name', p.name, 'email', p.email, 'admin', m.admin,
        'external', m.external, 'blocked_at', m.blocked_at) order by p.name, p.email), '[]')
      from public.company_members m join public.profiles p on p.id = m.user_id where m.company_id = c),
    'invites', (select coalesce(json_agg(json_build_object('id', i.id, 'email', i.email, 'external', i.external, 'groups', i.groups,
        'expires_at', i.expires_at) order by i.created_at), '[]') from public.company_invites i where i.company_id = c),
    'groups', (select coalesce(json_agg(json_build_object('id', w.id, 'name', w.name,
        'members', (select coalesce(json_agg(json_build_object('id', m.user_id, 'lead', m.role = 'owner')), '[]') from public.workspace_members m where m.workspace_id = w.id),
        'folders', (select coalesce(json_agg(json_build_object('id', f.id, 'name', f.name, 'system', f.system = 1,
            'pages', (select count(*) from public.pages p where p.folder_id = f.id and p.trash_at is null)) order by f.pos, f.created_at), '[]')
          from public.folders f where f.workspace_id = w.id)) order by w.name), '[]')
      from public.workspaces w where w.company_id = c and w.kind = 'team'),
    'log', (select coalesce(json_agg(l), '[]') from (
        select l.action, l.group_id, l.actor_id, l.person_id, l.detail, l.created_at from public.company_log l
        where l.company_id = c order by l.id desc limit 200) l)
  );
end $$;

-- ── Grants ────────────────────────────────────────────────────────────────

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname as nm from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'company_of_', 'session_blocked_', 'fresh_factor_', 'admin_company_', 'company_group_', 'company_person_', 'company_note_', 'id16_',
      'in_contact_', 'workspace_company_', 'member_company_', 'page_member_company_', 'invite_company_', 'folder_system_', 'page_moved_link_',
      'page_company_', 'team_delete_company_', 'fresh_account_', 'enter_company_', 'last_admin_',
      'company_ws', 'may_folder', 'may_link', 'may_purge', 'may_purge_part', 'company_create', 'company_invite', 'company_invite_cancel', 'company_invite_info', 'company_join', 'my_company',
      'company_people', 'group_log', 'group_create', 'group_rename', 'group_delete', 'group_add', 'group_remove', 'group_lead',
      'system_folder_add', 'group_folder_rename', 'group_folder_delete', 'company_admin_set', 'company_block', 'company_set', 'company_overview')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    -- Names with _ at the end are only for the functions in this file
    if f.nm !~ '_$' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

commit;
