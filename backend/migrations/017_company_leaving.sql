-- Kauz – 017: leaving a company
-- Run the whole file in the SQL Editor (after 016). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same.
--
--   • 30 days after an account was blocked it is deleted, together with its private folder.
--   • Shared pages from there go to a colleague who could edit them. Groups keep all their pages.
--   • A group never disappears with an account, and nobody becomes its lead by accident.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 17 $$;

/** Hands the shared pages of somebody's private folder over to colleagues who could edit them. */
create function public.company_hand_over_(u uuid, c uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare p record; heir uuid; home uuid; n integer := 0;
begin
  for p in
    select pg.id from public.pages pg join public.workspaces w on w.id = pg.workspace_id
    where w.owner_id = u and w.kind = 'personal' and w.company_id = c and pg.trash_at is null
  loop
    -- Not to guests, the page would leave the company
    select pm.user_id, w.id into heir, home
    from public.page_members pm
    join public.company_members m on m.user_id = pm.user_id and m.company_id = c and m.blocked_at is null
    join public.workspaces w on w.owner_id = pm.user_id and w.kind = 'personal' and w.company_id = c
    where pm.page_id = p.id and pm.role = 'editor'
    order by pm.created_at, w.created_at limit 1;
    continue when heir is null;
    delete from public.shares where page_id = p.id;
    update public.pages set workspace_id = home, owner_id = heir,
      folder_id = (select f.id from public.folders f where f.workspace_id = home order by f.pos, f.created_at limit 1)
    where id = p.id;
    n := n + 1;
  end loop;
  return n;
end $$;

/** Teams and their pages survive when the account of their owner is deleted, the next person in the team takes over.
    In a company, only the administration makes somebody a lead: a group can be without one for a while. */
create or replace function public.account_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w record; heir uuid; prev text := current_setting('kauz.server', true);
begin
  perform set_config('kauz.server', '1', true);
  perform public.company_hand_over_(old.id, public.company_of_(old.id));
  -- First the pages, then the person they point to
  delete from public.workspaces where owner_id = old.id and kind = 'personal';
  for w in
    select id, owner_id, company_id from public.workspaces where kind = 'team' and (owner_id = old.id
      or id in (select workspace_id from public.workspace_members where user_id = old.id))
  loop
    if w.company_id is not null then
      select m.user_id into heir from public.workspace_members m join public.company_members c on c.user_id = m.user_id
       where m.workspace_id = w.id and m.user_id <> old.id and m.role = 'owner' and c.company_id = w.company_id and c.blocked_at is null
       order by m.created_at limit 1;
      update public.pages set owner_id = heir where workspace_id = w.id and owner_id = old.id;
      if w.owner_id = old.id then
        -- On paper it belongs to somebody of the company, that alone shows nobody its pages
        update public.workspaces set owner_id = coalesce(heir, (
          select c.user_id from public.company_members c where c.company_id = w.company_id and c.user_id <> old.id
          order by (c.blocked_at is null) desc, c.admin desc, c.created_at limit 1), owner_id) where id = w.id;
      end if;
      continue;
    end if;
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
  perform set_config('kauz.server', coalesce(prev, ''), true);
  return old;
end $$;

/** Deletes accounts that have been blocked for 30 days: in one company, or in all of them. */
create function public.company_sweep_(only_in uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare m record; n integer := 0; who text;
begin
  for m in
    select user_id, company_id from public.company_members
    where blocked_at <= now() - interval '30 days' and (only_in is null or company_id = only_in)
  loop
    begin
      perform set_config('kauz.server', '1', true);
      select coalesce(nullif(name, ''), email) into who from public.profiles where id = m.user_id;
      delete from auth.users where id = m.user_id;
      insert into public.company_log (company_id, action, detail) values (m.company_id, 'deleted', coalesce(who, ''));
      n := n + 1;
    exception when others then
      -- One account that can't be deleted doesn't keep the others
      raise warning 'Kauz: account % could not be deleted: %', m.user_id, sqlerrm;
    end;
  end loop;
  perform set_config('kauz.server', '', true);
  return n;
end $$;

/** The same for the own company, whenever the administration opens. Works without the schedule below, too. */
create function public.company_sweep() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  return public.company_sweep_(public.admin_company_());
end $$;

create or replace function public.company_block(person uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.admin_company_(); m public.company_members := public.company_person_(c, person);
begin
  perform 1 from public.companies where id = c for update;
  if on_ and person = auth.uid() then raise exception 'Dich selbst kannst du nicht sperren'; end if;
  if on_ and public.last_admin_(c, person) then raise exception 'Jemand muss in der Administration bleiben'; end if;
  update public.company_members set blocked_at = case when on_ then coalesce(blocked_at, now()) end where user_id = person;
  if on_ then
    -- Nobody else could switch these links off
    delete from public.shares s using public.workspaces w where w.id = s.workspace_id and w.kind = 'personal' and w.owner_id = person;
    delete from public.approved_sessions where user_id = person;
    delete from public.trusted_devices where user_id = person;
    delete from auth.sessions where user_id = person;
  end if;
  perform public.company_note_(c, case when on_ then 'blocked' else 'unblocked' end, null, person);
end $$;

/** Does the group have a lead who can sign in, apart from this person? */
create function public.other_lead_(ws uuid, person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m join public.company_members c on c.user_id = m.user_id and c.blocked_at is null
    where m.workspace_id = ws and m.role = 'owner' and m.user_id <> person
  )
$$;

create or replace function public.group_remove(ws uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws); r text;
begin
  select role into r from public.workspace_members where workspace_id = ws and user_id = person;
  if c is null or r = 'owner' or not public.is_owner(ws) then c := public.admin_company_(); end if;
  perform public.company_group_(c, ws);
  if r is null then return; end if;
  perform 1 from public.workspaces where id = ws for update;
  if r = 'owner' and not public.other_lead_(ws, person) then raise exception 'Die Gruppe braucht einen Minichef'; end if;
  delete from public.workspace_members where workspace_id = ws and user_id = person;
  perform public.company_note_(c, 'member_removed', ws, person);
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
    if not public.other_lead_(ws, person) then raise exception 'Die Gruppe braucht einen Minichef'; end if;
    update public.workspace_members set role = 'editor' where workspace_id = ws and user_id = person;
  end if;
  perform public.company_note_(c, case when on_ then 'lead_added' else 'lead_removed' end, ws, person);
end $$;

revoke all on function public.account_gone(), public.company_hand_over_(uuid, uuid), public.company_sweep_(uuid), public.company_sweep(),
  public.other_lead_(uuid, uuid) from public, anon, authenticated;
grant execute on function public.company_sweep() to authenticated;

-- Every night. Without pg_cron it happens when the administration opens
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('kauz-company-sweep', '17 3 * * *', 'select public.company_sweep_()');
exception when others then
  raise notice 'No schedule (%): accounts are deleted when the administration opens', sqlerrm;
end $$;

commit;
