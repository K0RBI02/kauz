-- Kauz – 016: external people are guests of a company
-- Run the whole file in the SQL Editor (after 015). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same.
--
--   • External people keep their own account and can be guests of several companies. What is theirs stays theirs.
--   • An account becomes a company account only as long as it is empty.
--   • Pages of a company stay in the company.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 16 $$;

create table public.company_guests (
  company_id  uuid not null references public.companies on delete cascade,
  user_id     uuid not null references auth.users on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index on public.company_guests (user_id);
alter table public.company_guests enable row level security;
revoke all on public.company_guests from public, anon, authenticated;

create function public.is_guest_(u uuid, c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_guests where user_id = u and company_id = c)
$$;

-- ── The border ────────────────────────────────────────────────────────────

create or replace function public.member_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(new.workspace_id);
begin
  if public.company_of_(new.user_id) is distinct from c
     and not (public.is_guest_(new.user_id, c) and exists (select 1 from public.workspaces where id = new.workspace_id and kind = 'team')) then
    raise exception 'Firma und außerhalb sind getrennt' using errcode = '42501';
  end if;
  return new;
end $$;

drop function public.in_contact_(uuid, uuid);
/** Two people who share a group or a page of company c. Guests only see those. */
create function public.in_contact_(a uuid, b uuid, c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members x join public.workspace_members y on y.workspace_id = x.workspace_id
    join public.workspaces w on w.id = x.workspace_id
    where x.user_id = a and y.user_id = b and w.company_id = c
  ) or exists (
    with seen as (
      select pm.page_id, pm.user_id from public.page_members pm
      union all select p.id, p.owner_id from public.pages p join public.page_members pm on pm.page_id = p.id
    )
    select 1 from seen x join seen y on y.page_id = x.page_id
    join public.pages p on p.id = x.page_id join public.workspaces w on w.id = p.workspace_id
    where x.user_id = a and y.user_id = b and w.company_id = c
  )
$$;

create or replace function public.page_member_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid; mine uuid := auth.uid();
begin
  select public.company_ws(workspace_id) into c from public.pages where id = new.page_id;
  if public.company_of_(new.user_id) is distinct from c and not public.is_guest_(new.user_id, c) then
    raise exception 'Teilen geht nur innerhalb der Firma' using errcode = '42501';
  end if;
  if c is not null and exists (select 1 from public.company_members where user_id = new.user_id and company_id = c and blocked_at is not null) then
    raise exception 'Dieses Konto ist gesperrt' using errcode = '42501';
  end if;
  if public.is_guest_(mine, c) and not public.in_contact_(mine, new.user_id, c) then
    raise exception 'Teilen geht nur innerhalb der Firma' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.page_company_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare was uuid; k text;
begin
  if public.server_job_() then return new; end if;
  if tg_op = 'UPDATE' and new.workspace_id is distinct from old.workspace_id then
    select company_id, kind into was, k from public.workspaces where id = old.workspace_id;
    if was is not null and was is distinct from public.company_ws(new.workspace_id) then
      raise exception 'Seiten der Firma bleiben in der Firma' using errcode = '42501';
    end if;
    if was is not null and k = 'team' and not public.is_owner(old.workspace_id) then
      raise exception 'Seiten nimmt nur der Minichef aus der Gruppe heraus' using errcode = '42501';
    end if;
  end if;
  if public.company_ws(new.workspace_id) is null then return new; end if;
  -- The 30 days count from when the server hears of it, not from what a device says
  if new.trash_at is not null then
    new.trash_at := case when tg_op = 'UPDATE' then coalesce(old.trash_at, now()) else now() end;
  end if;
  return new;
end $$;

/** A guest hands a page of their own over to the company: whoever had it before from outside loses it. */
create function public.page_company_moved_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is distinct from old.workspace_id
     and public.company_ws(new.workspace_id) is distinct from public.company_ws(old.workspace_id) then
    delete from public.page_members where page_id = new.id;
    delete from public.page_invites where page_id = new.id;
    delete from public.shares where page_id = new.id;
  end if;
  return null;
end $$;
create trigger page_company_moved after update of workspace_id on public.pages
  for each row execute function public.page_company_moved_();

-- ── External people so far become guests ──────────────────────────────────

insert into public.company_guests (company_id, user_id) select company_id, user_id from public.company_members where external;
do $$
begin
  perform set_config('kauz.server', '1', true);
  delete from public.page_members pm using public.workspaces w, public.company_members m
    where w.id = pm.workspace_id and w.kind = 'personal' and w.owner_id = m.user_id and m.external;
  update public.workspaces w set company_id = null from public.company_members m where m.user_id = w.owner_id and m.external and w.kind = 'personal';
  perform set_config('kauz.server', '', true);
end $$;
delete from public.company_members where external;
alter table public.company_members drop column external;   -- takes its check along

-- ── Joining ───────────────────────────────────────────────────────────────

create or replace function public.fresh_account_() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.company_of_(auth.uid()) is null
    and not exists (select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
                    where m.user_id = auth.uid() and (w.kind = 'team' or w.owner_id <> auth.uid()))
    and not exists (select 1 from public.pages p join public.workspaces w on w.id = p.workspace_id where w.owner_id = auth.uid())
    and not exists (select 1 from public.page_members where user_id = auth.uid())
$$;

drop function public.enter_company_(uuid, boolean, boolean);
create function public.enter_company_(c uuid, adm boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.fresh_account_() then
    raise exception 'Mit diesem Konto gibt es schon Seiten oder Teams. Nimm für die Firma ein neues Konto mit einer anderen E-Mail-Adresse.';
  end if;
  insert into public.company_members (user_id, company_id, admin) values (auth.uid(), c, adm);
  perform set_config('kauz.server', '1', true);
  update public.workspaces set company_id = c where owner_id = auth.uid();
  -- Private has one folder in a company. All of them are empty here
  delete from public.folders f using public.workspaces w where w.id = f.workspace_id and w.owner_id = auth.uid()
    and f.id <> (select x.id from public.folders x where x.workspace_id = w.id order by x.pos, x.created_at limit 1);
  perform set_config('kauz.server', '', true);
end $$;

create or replace function public.company_create(name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  insert into public.companies (name) values (trim(company_create.name)) returning id into c;
  perform public.enter_company_(c, true);
  perform public.company_note_(c, 'company_created', null, auth.uid(), trim(company_create.name));
  return c;
end $$;

create or replace function public.company_invite(mail text, external boolean default false, groups uuid[] default '{}') returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); g uuid;
begin
  mail := lower(trim(mail));
  if mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Keine gültige E-Mail-Adresse'; end if;
  if exists (select 1 from public.profiles p where lower(p.email) = mail and (public.company_of_(p.id) = c or public.is_guest_(p.id, c))) then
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

create or replace function public.company_join(token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.company_invites; g uuid;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  select * into i from public.company_invites
   where token_hash = public.sha_(token) and lower(email) = lower(auth.email()) and expires_at > now();
  if i.id is null then raise exception 'Die Einladung gilt nicht (mehr) oder ist für eine andere E-Mail-Adresse'; end if;
  if i.external then
    if public.company_of_(auth.uid()) = i.company_id then raise exception 'Du bist schon in dieser Firma'; end if;
    insert into public.company_guests (company_id, user_id) values (i.company_id, auth.uid()) on conflict do nothing;
  else
    perform public.enter_company_(i.company_id, false);
  end if;
  foreach g in array i.groups loop
    insert into public.workspace_members (id, workspace_id, user_id, role)
    select gen_random_uuid(), w.id, auth.uid(), 'editor' from public.workspaces w where w.id = g and w.company_id = i.company_id and w.kind = 'team'
    on conflict (workspace_id, user_id) do nothing;
  end loop;
  delete from public.company_invites where id = i.id;
  perform public.company_note_(i.company_id, 'joined', null, auth.uid());
  return i.company_id;
end $$;

/** Guests leave a group by themselves, it is their own account. */
create or replace function public.leave_team(ws uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r text; c uuid := public.company_ws(ws);
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  if c is not null and not public.is_guest_(auth.uid(), c) then
    raise exception 'Aus einer Gruppe nimmt dich der Minichef oder die Administration heraus';
  end if;
  select role into r from public.workspace_members where workspace_id = ws and user_id = auth.uid();
  if r is null then return; end if;
  if r = 'owner' and not exists (
    select 1 from public.workspace_members where workspace_id = ws and role = 'owner' and user_id <> auth.uid()
  ) then
    raise exception 'Du bist der einzige Verwalter. Mach zuerst jemand anderen zum Verwalter oder lösch das Team.';
  end if;
  delete from public.workspace_members where workspace_id = ws and user_id = auth.uid();
  if c is not null then perform public.company_note_(c, 'member_removed', ws, auth.uid()); end if;
end $$;

-- ── Asking ────────────────────────────────────────────────────────────────

drop function public.my_company();
/** The company this account belongs to. Being a guest somewhere doesn't count. */
create function public.my_company() returns table (id uuid, name text, admin boolean, public_links boolean, agents boolean, factor_ok boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, m.admin, c.public_links, c.agents, public.fresh_factor_()
  from public.company_members m join public.companies c on c.id = m.company_id
  where m.user_id = auth.uid() and public.session_ok()
$$;

create or replace function public.company_people() returns table (user_id uuid, name text, email text, external boolean)
language sql stable security definer set search_path = '' as $$
  with everybody as (
    select m.company_id, m.user_id, false as external from public.company_members m where m.blocked_at is null
    union all select g.company_id, g.user_id, true from public.company_guests g
  )
  select o.user_id, p.name, p.email, bool_and(o.external)
  from everybody me join everybody o on o.company_id = me.company_id join public.profiles p on p.id = o.user_id
  where me.user_id = auth.uid() and public.session_ok()
    and (not me.external or o.user_id = me.user_id or public.in_contact_(me.user_id, o.user_id, me.company_id))
  group by o.user_id, p.name, p.email
  order by p.name, p.email
$$;

-- ── Administration ────────────────────────────────────────────────────────

create or replace function public.group_create(name text, leads uuid[], folders text[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); g uuid := gen_random_uuid(); u uuid; f text; n integer := 0; m public.company_members;
begin
  name := trim(name);
  if coalesce(name, '') = '' then raise exception 'Die Gruppe braucht einen Namen'; end if;
  if coalesce(array_length(leads, 1), 0) = 0 then raise exception 'Die Gruppe braucht einen Minichef'; end if;
  foreach u in array leads loop
    m := public.company_person_(c, u);
    if m.blocked_at is not null then raise exception 'Diese Person kann keine Gruppe leiten'; end if;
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

create or replace function public.group_add(ws uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws); m public.company_members; guest boolean := public.is_guest_(person, public.company_ws(ws));
begin
  -- Guests only by the administration
  if c is null or guest or not public.is_owner(ws) then c := public.admin_company_(); end if;
  perform public.company_group_(c, ws);
  if not guest then
    m := public.company_person_(c, person);
    if m.blocked_at is not null then raise exception 'Dieses Konto ist gesperrt'; end if;
  end if;
  insert into public.workspace_members (id, workspace_id, user_id, role) values (gen_random_uuid(), ws, person, 'editor')
  on conflict (workspace_id, user_id) do nothing;
  if found then
    -- As a member they don't need single pages of the group any more
    delete from public.page_members where workspace_id = ws and user_id = person;
    perform public.company_note_(c, 'member_added', ws, person);
  end if;
end $$;

create or replace function public.group_lead(ws uuid, person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members;
begin
  perform public.company_group_(c, ws);
  m := public.company_person_(c, person);
  perform 1 from public.workspaces where id = ws for update;
  if on_ then
    if m.blocked_at is not null then raise exception 'Diese Person kann keine Gruppe leiten'; end if;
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

create or replace function public.company_admin_set(person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members := public.company_person_(c, person);
begin
  perform 1 from public.companies where id = c for update;
  if on_ and m.blocked_at is not null then raise exception 'Diese Person kann nicht in die Administration'; end if;
  if not on_ and public.last_admin_(c, person) then raise exception 'Jemand muss in der Administration bleiben'; end if;
  update public.company_members set admin = on_ where user_id = person;
  perform public.company_note_(c, case when on_ then 'admin_added' else 'admin_removed' end, null, person);
end $$;

/** Ends being a guest: no group and no page of this company any more. The account itself stays untouched. */
create function public.company_guest_remove(person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_();
begin
  if not public.is_guest_(person, c) then raise exception 'Diese Person ist nicht in der Firma'; end if;
  delete from public.workspace_members m using public.workspaces w where w.id = m.workspace_id and w.company_id = c and m.user_id = person;
  delete from public.page_members pm using public.pages p, public.workspaces w
    where p.id = pm.page_id and w.id = p.workspace_id and w.company_id = c and pm.user_id = person;
  delete from public.company_guests where company_id = c and user_id = person;
  perform public.company_note_(c, 'guest_removed', null, person, (select coalesce(nullif(name, ''), email) from public.profiles where id = person));
end $$;

create or replace function public.company_overview() returns json
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.admin_company_();
begin
  return json_build_object(
    'company', (select json_build_object('id', x.id, 'name', x.name, 'public_links', x.public_links, 'agents', x.agents) from public.companies x where x.id = c),
    'people', (select coalesce(json_agg(json_build_object('id', m.user_id, 'name', p.name, 'email', p.email, 'admin', m.admin,
        'external', m.external, 'blocked_at', m.blocked_at) order by m.external, p.name, p.email), '[]')
      from (select user_id, admin, false as external, blocked_at from public.company_members where company_id = c
            union all select user_id, false, true, null from public.company_guests where company_id = c) m
      join public.profiles p on p.id = m.user_id),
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
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('is_guest_', 'in_contact_', 'page_company_moved_', 'enter_company_', 'my_company', 'company_guest_remove')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nm !~ '_$' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

commit;
