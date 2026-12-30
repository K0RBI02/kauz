-- Kauz – 021: ChatGPT as a second agent
-- Run the whole file in the SQL Editor (after 020). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Then deploy backend/functions/mcp again.
--
--   • ChatGPT is a user of its own next to Claude, with the same rules. Each is added on its own to a group or a private page.
--   • The columns workspaces.agent and pages.agent say who is there: 1 = Claude, 2 = ChatGPT, 3 = both.
--   • In a company, one rule allows or switches off both.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 21 $$;

-- ── Who there is ──────────────────────────────────────────────────────────

create function public.agent_list_() returns table (id uuid, flag integer, name text)
language sql immutable set search_path = '' as $$
  values ('c1a0de00-0000-4000-8000-000000000001'::uuid, 1, 'Claude'),
         ('c1a0de00-0000-4000-8000-000000000002'::uuid, 2, 'ChatGPT')
$$;

do $$
declare c record;
begin
  insert into auth.users (id, email) values ('c1a0de00-0000-4000-8000-000000000002'::uuid, 'chatgpt@agent.invalid') on conflict (id) do nothing;
  -- No password and no way to sign in. Supabase can't list accounts where one of these texts is null
  for c in select column_name as name, udt_name as kind from information_schema.columns where table_schema = 'auth' and table_name = 'users' and is_generated = 'NEVER' loop
    if c.name in ('encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change',
                  'email_change_token_current', 'reauthentication_token', 'phone_change', 'phone_change_token') then
      execute format('update auth.users set %I = %L where id = ''c1a0de00-0000-4000-8000-000000000002''::uuid', c.name, '');
    elsif c.name in ('aud', 'role') then
      execute format('update auth.users set %I = %L where id = ''c1a0de00-0000-4000-8000-000000000002''::uuid', c.name, 'authenticated');
    elsif c.name = 'instance_id' then
      update auth.users set instance_id = '00000000-0000-0000-0000-000000000000' where id = 'c1a0de00-0000-4000-8000-000000000002'::uuid;
    elsif c.name in ('raw_app_meta_data', 'raw_user_meta_data') then
      execute format('update auth.users set %I = %L where id = ''c1a0de00-0000-4000-8000-000000000002''::uuid', c.name, '{}');
    elsif c.name = 'banned_until' then
      update auth.users set banned_until = '2999-01-01' where id = 'c1a0de00-0000-4000-8000-000000000002'::uuid;
    end if;
  end loop;
end $$;
insert into public.profiles (id, email, name) values ('c1a0de00-0000-4000-8000-000000000002', 'chatgpt@agent.invalid', 'ChatGPT')
on conflict (id) do update set name = excluded.name;

/** Which agent a connection belongs to. The function mcp has checked that the address is a known one. */
create function public.agent_of_(client text) returns uuid
language sql immutable set search_path = '' as $$
  select case when client like 'https://chatgpt.com/%' then 'c1a0de00-0000-4000-8000-000000000002' else 'c1a0de00-0000-4000-8000-000000000001' end::uuid
$$;

/** The agent that is calling, set by agent_person_ for this one call. */
create function public.agent_me_() returns uuid
language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('kauz.agent', true), ''), 'c1a0de00-0000-4000-8000-000000000001')::uuid
$$;
create function public.agent_bit_() returns integer
language sql stable set search_path = '' as $$ select l.flag from public.agent_list_() l where l.id = public.agent_me_() $$;

alter table public.agent_edits add column agent_id uuid not null default 'c1a0de00-0000-4000-8000-000000000001';
alter table public.agent_requests add column issuer text;

-- ── The rules, now for whoever is calling ─────────────────────────────────

create or replace function public.agent_may_(u uuid, pid text) returns text
language sql stable security definer set search_path = '' as $$
  select case when r.role in ('owner', 'editor') and r.ended_at is null then 'write' when r.role is not null then 'read' end
  from (
    select p.ended_at, coalesce(
      (select m.role from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = u),
      (select pm.role from public.page_members pm where pm.page_id = p.id and pm.user_id = u)) as role
    from public.pages p join public.workspaces w on w.id = p.workspace_id
    where p.id = pid and p.trash_at is null
      and case when w.kind = 'team' then w.agent & public.agent_bit_() <> 0 else p.agent & public.agent_bit_() <> 0 end
      and public.agents_allowed_(w.id)
  ) r
$$;

create or replace function public.agent_person_(tok text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.agent_links;
begin
  select * into l from public.agent_links where access_hash = public.sha_(tok) and access_until > now() for update;
  if l.id is null or exists (select 1 from public.company_members where user_id = l.user_id and blocked_at is not null) then
    raise exception 'Not connected' using errcode = 'KZ401';
  end if;
  if l.calls_at > now() - interval '1 minute' then
    if l.calls >= 120 then raise exception 'Too many calls, wait a minute' using errcode = 'KZ429'; end if;
    update public.agent_links set calls = calls + 1, last_at = now() where id = l.id;
  else
    update public.agent_links set calls = 1, calls_at = now(), last_at = now() where id = l.id;
  end if;
  perform set_config('kauz.agent', public.agent_of_(l.client)::text, true);
  return l.user_id;
end $$;

-- ── Connecting: the answer names who it comes from (RFC 9207) ─────────────

drop function public.agent_start(text, text, text, text);
create function public.agent_start(client text, redirect text, challenge text, state text, issuer text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  delete from public.agent_requests where expires_at < now() - interval '1 day';
  if (select count(*) from public.agent_requests where expires_at > now()) > 1000 then
    raise exception 'Too many requests' using errcode = 'KZ429';
  end if;
  insert into public.agent_requests (client, redirect, challenge, state, issuer)
  values (left(agent_start.client, 300), left(agent_start.redirect, 300), agent_start.challenge, left(agent_start.state, 2000), left(agent_start.issuer, 300)) returning id into r;
  return r;
end $$;

create or replace function public.agent_answer(req uuid, yes boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.agent_requests; c text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); l uuid; back text;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  select * into r from public.agent_requests where id = req and link_id is null and expires_at > now() for update;
  if r.id is null then raise exception 'Diese Anfrage gibt es nicht mehr. Starte das Verbinden noch einmal.'; end if;
  if yes then
    insert into public.agent_links (user_id, client) values (auth.uid(), r.client) returning id into l;
    update public.agent_requests set link_id = l, code_hash = public.sha_(c), expires_at = now() + interval '2 minutes' where id = r.id;
    back := 'code=' || c;
  else
    delete from public.agent_requests where id = r.id;
    back := 'error=access_denied';
  end if;
  return r.redirect || case when strpos(r.redirect, '?') > 0 then '&' else '?' end || back || coalesce('&state=' || r.state, '') || coalesce('&iss=' || r.issuer, '');
end $$;

-- ── Adding and seeing: called by the app ──────────────────────────────────

drop function public.agent_group(uuid, boolean);
create function public.agent_group(ws uuid, on_ boolean, who text default 'Claude') returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws); b integer := (select l.flag from public.agent_list_() l where l.name = who);
begin
  if b is null then raise exception 'Unbekannter Agent' using errcode = '22023'; end if;
  if not public.is_owner(ws) or not exists (select 1 from public.workspaces where id = ws and kind = 'team') then
    raise exception 'Das kann nur, wer die Gruppe leitet' using errcode = '42501';
  end if;
  if on_ and not public.agents_allowed_(ws) then raise exception 'In dieser Firma sind Agenten nicht erlaubt' using errcode = '42501'; end if;
  perform set_config('kauz.server', '1', true);
  update public.workspaces set agent = case when on_ then agent | b else agent & ~b end where id = ws and (agent & b <> 0) <> on_;
  if found and c is not null then perform public.company_note_(c, case when on_ then 'agent_added' else 'agent_removed' end, ws, null, who); end if;
  perform set_config('kauz.server', '', true);
end $$;

drop function public.agent_page(text, boolean);
create function public.agent_page(pid text, on_ boolean, who text default 'Claude') returns void
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces; b integer := (select l.flag from public.agent_list_() l where l.name = who);
begin
  if b is null then raise exception 'Unbekannter Agent' using errcode = '22023'; end if;
  select x.* into w from public.workspaces x join public.pages p on p.workspace_id = x.id where p.id = pid;
  if not public.page_owner(pid) or w.kind <> 'personal' then
    raise exception 'Das geht nur bei eigenen privaten Seiten' using errcode = '42501';
  end if;
  if on_ and not public.agents_allowed_(w.id) then raise exception 'In dieser Firma sind Agenten nicht erlaubt' using errcode = '42501'; end if;
  perform set_config('kauz.server', '1', true);
  update public.pages set agent = case when on_ then agent | b else agent & ~b end where id = pid and (agent & b <> 0) <> on_;
  perform set_config('kauz.server', '', true);
end $$;

create or replace function public.agents_off_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prev text := current_setting('kauz.server', true);
begin
  if old.agents and not new.agents then
    perform set_config('kauz.server', '1', true);
    update public.pages p set agent = 0 from public.workspaces w where w.id = p.workspace_id and w.company_id = new.id and p.agent <> 0;
    update public.workspaces set agent = 0 where company_id = new.id and agent <> 0;
    perform set_config('kauz.server', coalesce(prev, ''), true);
  end if;
  return null;
end $$;

drop function public.agent_history(text);
create function public.agent_history(pid text) returns table (id uuid, person text, summary text, undo text, undone_at timestamptz, created_at timestamptz, agent uuid)
language sql stable security definer set search_path = '' as $$
  select e.id, coalesce(nullif(p.name, ''), 'Jemand'), e.summary, case when public.can_write_page(pid) then e.undo end, e.undone_at, e.created_at, e.agent_id
  from public.agent_edits e left join public.profiles p on p.id = e.person_id
  where e.page_id = pid and public.can_read_page(pid) order by e.created_at desc limit 50
$$;

-- ── What an agent can do: called by the function mcp ─────────────────────

create or replace function public.agent_places(tok text) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return json_build_object(
    'person', (select name from public.profiles where id = u),
    'agent', (select l.name from public.agent_list_() l where l.id = public.agent_me_()),
    'places', coalesce((
      select json_agg(json_build_object('id', w.id, 'name', case when w.kind = 'personal' then 'Privat' else w.name end, 'private', w.kind = 'personal',
        'may_create', m.role in ('owner', 'editor'),
        'people', (select json_agg(json_build_object('id', x.user_id, 'name', x.name)) from public.workspace_members x where x.workspace_id = w.id),
        'agents', (select json_agg(json_build_object('id', l.id, 'name', l.name)) from public.agent_list_() l where l.id = public.agent_me_() or (w.kind = 'team' and w.agent & l.flag <> 0)),
        'folders', case when w.kind = 'team' then (select coalesce(json_agg(json_build_object('id', f.id, 'name', f.name) order by f.pos, f.created_at), '[]') from public.folders f where f.workspace_id = w.id) else '[]'::json end)
        order by w.kind, w.name)
      from public.workspaces w join public.workspace_members m on m.workspace_id = w.id and m.user_id = u
      where public.agents_allowed_(w.id) and (w.kind = 'personal' or w.agent & public.agent_bit_() <> 0)), '[]'));
end $$;

create or replace function public.agent_pages(tok text) returns table (id text, title text, kind text, place text, folder text, may text, updated_at timestamptz, size bigint)
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return query
  select p.id, p.title, p.kind, case when w.kind = 'personal' then 'Privat' else w.name end, coalesce(f.name, ''), public.agent_may_(u, p.id), p.updated_at,
         (select coalesce(sum(length(x.data)), 0) from public.page_updates x where x.page_id = p.id)
  from public.pages p join public.workspaces w on w.id = p.workspace_id left join public.folders f on f.id = p.folder_id
  where p.trash_at is null and (w.agent & public.agent_bit_() <> 0 or p.agent & public.agent_bit_() <> 0) and public.agent_may_(u, p.id) is not null
  order by p.updated_at desc limit 500;
end $$;

create or replace function public.agent_read(tok text, ids text[]) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return (select coalesce(json_agg(json_build_object(
    'id', p.id, 'title', p.title, 'kind', p.kind, 'may', public.agent_may_(u, p.id), 'ended', p.ended_at is not null, 'updated_at', p.updated_at,
    'updates', (select coalesce(json_agg(x.data order by x.created_at, x.id), '[]') from public.page_updates x where x.page_id = p.id),
    'people', (select coalesce(json_agg(json_build_object('id', q.id, 'name', q.name)), '[]') from (
        select m.user_id as id, m.name from public.workspace_members m where m.workspace_id = p.workspace_id
        union select pm.user_id, pm.name from public.page_members pm where pm.page_id = p.id
        union select l.id, l.name from public.agent_list_() l join public.workspaces w on w.id = p.workspace_id
              where l.id = public.agent_me_() or case when w.kind = 'team' then w.agent else p.agent end & l.flag <> 0) q),
    'comments', (select coalesce(json_agg(json_build_object('author', c.author_name, 'text', c.body, 'at', c.created_at) order by c.created_at), '[]')
        from public.comments c where c.page_id = p.id and c.resolved_at is null)
  )), '[]') from public.pages p where p.id = any (ids[1:200]) and public.agent_may_(u, p.id) is not null);
end $$;

create or replace function public.agent_tasks(tok text) returns table (id text, content text, page_id text, page text, for_claude boolean, by_name text, due date, may text)
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return query
  select t.id, t.text, t.page_id, p.title, t.assignee_id = public.agent_me_(), coalesce(b.name, ''), t.due, public.agent_may_(u, p.id)
  from public.tasks t join public.pages p on p.id = t.page_id left join public.profiles b on b.id = t.created_by
  where t.done = 0 and t.assignee_id in (u, public.agent_me_()) and public.agent_may_(u, p.id) is not null
  order by t.due nulls last, t.created_at limit 200;
end $$;

create or replace function public.agent_save_(u uuid, pid text, data text, undo text, tasks json, gone text[], summary text) returns void
language plpgsql security definer set search_path = '' as $$
declare ws uuid; me uuid := public.agent_me_(); t json; who uuid;
begin
  select workspace_id into ws from public.pages where id = pid;
  insert into public.page_updates (id, page_id, workspace_id, data, created_by) values (gen_random_uuid(), pid, ws, agent_save_.data, me);
  update public.pages set updated_at = now() where id = pid;
  insert into public.page_contributors (id, page_id, workspace_id, user_id) values (pid || ':' || me, pid, ws, me)
  on conflict (id) do update set last_at = now();
  for t in select * from json_array_elements(coalesce(tasks, '[]')) loop
    -- Only people and agents who can see the page
    select q.id into who from (
      select m.user_id as id from public.workspace_members m where m.workspace_id = ws
      union select pm.user_id from public.page_members pm where pm.page_id = pid union select me
      union select l.id from public.agent_list_() l join public.pages p on p.id = pid join public.workspaces w on w.id = p.workspace_id
            where case when w.kind = 'team' then w.agent else p.agent end & l.flag <> 0) q where q.id::text = t ->> 'assignee';
    insert into public.tasks as x (id, page_id, workspace_id, text, done, assignee_id, due, created_by)
    values (t ->> 'id', pid, ws, left(t ->> 'text', 2000), (t ->> 'done')::boolean::int, who, (t ->> 'due')::date, u)
    on conflict (id) do update set text = excluded.text, done = excluded.done, assignee_id = excluded.assignee_id, due = excluded.due, updated_at = now()
      where x.page_id = pid;
  end loop;
  delete from public.tasks where page_id = pid and id = any (gone);
  update public.agent_edits e set undo = null where e.page_id = pid and e.created_at < now() - interval '30 days';
  insert into public.agent_edits (page_id, person_id, summary, undo, agent_id) values (pid, u, left(coalesce(agent_save_.summary, ''), 200), agent_save_.undo, me);
end $$;

create or replace function public.agent_create(tok text, place uuid, folder text, kind text, title text, data text, tasks json, summary text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); w public.workspaces; pid text := public.id16_(); f text;
begin
  select x.* into w from public.workspaces x join public.workspace_members m on m.workspace_id = x.id and m.user_id = u and m.role in ('owner', 'editor')
   where x.id = place and (x.kind = 'personal' or x.agent & public.agent_bit_() <> 0) and public.agents_allowed_(x.id);
  if w.id is null then raise exception 'No page can be created there' using errcode = 'KZ403'; end if;
  if length(data) > 2000000 then raise exception 'This page is too big' using errcode = 'KZ403'; end if;
  f := coalesce((select x.id from public.folders x where x.id = folder and x.workspace_id = w.id),
                (select x.id from public.folders x where x.workspace_id = w.id order by x.pos, x.created_at limit 1));
  insert into public.pages (id, workspace_id, folder_id, kind, title, owner_id, created_by, agent)
  values (pid, w.id, f, case when agent_create.kind = 'proto' then 'proto' else 'doc' end, left(coalesce(nullif(trim(agent_create.title), ''), 'Neues Dokument'), 300), u, public.agent_me_(), case when w.kind = 'personal' then public.agent_bit_() else 0 end);
  perform public.agent_save_(u, pid, data, null, tasks, '{}', summary);
  return pid;
end $$;

-- ── Trash: each agent its own pages ──────────────────────────────────────

drop trigger agent_own_new on public.pages;
create trigger agent_own_new after insert on public.pages for each row
  when (new.created_by in ('c1a0de00-0000-4000-8000-000000000001', 'c1a0de00-0000-4000-8000-000000000002')) execute function public.agent_own_new_();

create or replace function public.agent_own_end_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'page_updates' then
    -- Another agent counts like a person
    if new.created_by is not distinct from (select p.created_by from public.pages p where p.id = new.page_id) then return null; end if;
  elsif auth.uid() is null then
    return null; -- An agent, through the functions for it
  end if;
  delete from public.agent_own where page_id = case when tg_table_name = 'pages' then to_jsonb(new) ->> 'id' else coalesce(to_jsonb(new), to_jsonb(old)) ->> 'page_id' end;
  return null;
end $$;

create or replace function public.agent_trash(tok text, pid text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); p public.pages;
begin
  -- Locked, so that nobody's change slips in between looking and moving
  select x.* into p from public.pages x where x.id = pid for update;
  if p.id is null or public.agent_may_(u, pid) is null then return null; end if;
  if public.agent_may_(u, pid) <> 'write' or p.owner_id is distinct from u or p.created_by is distinct from public.agent_me_() or not exists (select 1 from public.agent_own o where o.page_id = pid) then
    raise exception 'Only pages that you have created for this person and that nobody else has changed can go into the trash. The person can do it in Kauz.' using errcode = 'KZ403';
  end if;
  update public.pages set trash_at = now() where id = pid;
  insert into public.agent_edits (page_id, person_id, summary, agent_id) values (pid, u, 'In den Papierkorb gelegt', public.agent_me_());
  return p.title;
end $$;

-- ── Grants ────────────────────────────────────────────────────────────────

revoke all on function public.agent_list_(), public.agent_of_(text), public.agent_me_(), public.agent_bit_(), public.agent_start(text, text, text, text, text),
  public.agent_group(uuid, boolean, text), public.agent_page(text, boolean, text), public.agent_history(text) from public, anon, authenticated;
grant execute on function public.agent_start(text, text, text, text, text) to service_role;
grant execute on function public.agent_group(uuid, boolean, text), public.agent_page(text, boolean, text), public.agent_history(text) to authenticated;

commit;
