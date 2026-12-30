-- Kauz – 019: Claude as a user, connected through MCP
-- Run the whole file in the SQL Editor (after 018). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Then deploy backend/functions/mcp (see docs/DEVELOPMENT.md).
--
--   • Claude is one account nobody can sign in to. It is in a group if the lead has added it, or in single private pages.
--   • Everybody connects their own Claude. The key only works for the functions in this file that check it (agent_person_),
--     not for the API, sync or the account.
--   • Claude reaches a page only if it was added there AND the person using it may open the page. It writes only where
--     that person may write. There is no function to share, invite, manage, move or delete.
--   • In a company, the administration allows agents first.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 19 $$;

create function public.agent_id() returns uuid
language sql immutable set search_path = '' as $$ select 'c1a0de00-0000-4000-8000-000000000001'::uuid $$;

-- ── The account ───────────────────────────────────────────────────────────

do $$
declare c record;
begin
  insert into auth.users (id, email) values (public.agent_id(), 'claude@agent.invalid') on conflict (id) do nothing;
  -- No password and no way to sign in. Supabase can't list accounts where one of these texts is null
  for c in select column_name as name, udt_name as kind from information_schema.columns where table_schema = 'auth' and table_name = 'users' and is_generated = 'NEVER' loop
    if c.name in ('encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change',
                  'email_change_token_current', 'reauthentication_token', 'phone_change', 'phone_change_token') then
      execute format('update auth.users set %I = %L where id = public.agent_id()', c.name, '');
    elsif c.name in ('aud', 'role') then
      execute format('update auth.users set %I = %L where id = public.agent_id()', c.name, 'authenticated');
    elsif c.name = 'instance_id' then
      update auth.users set instance_id = '00000000-0000-0000-0000-000000000000' where id = public.agent_id();
    elsif c.name in ('raw_app_meta_data', 'raw_user_meta_data') then
      execute format('update auth.users set %I = %L where id = public.agent_id()', c.name, '{}');
    elsif c.name = 'banned_until' then
      update auth.users set banned_until = '2999-01-01' where id = public.agent_id();
    end if;
  end loop;
end $$;
insert into public.profiles (id, email, name) values (public.agent_id(), 'claude@agent.invalid', 'Claude')
on conflict (id) do update set name = excluded.name;

-- ── Where it is, who connected it, what it did ────────────────────────────

alter table public.workspaces add column agent integer not null default 0; -- 1 = Claude is in this group
alter table public.pages add column agent integer not null default 0;      -- 1 = Claude is in this private page

/** Only the functions below add or remove Claude. */
create function public.agent_guard_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.server_job_() then new.agent := case when tg_op = 'UPDATE' then old.agent else 0 end; end if;
  return new;
end $$;
create trigger agent_guard before insert or update on public.workspaces for each row execute function public.agent_guard_();
create trigger agent_guard before insert or update on public.pages for each row execute function public.agent_guard_();

/** Somebody wants to connect. Waits until the person agrees in Kauz. */
create table public.agent_requests (
  id          uuid primary key default gen_random_uuid(),
  client      text not null,
  redirect    text not null,
  challenge   text not null,
  state       text,
  link_id     uuid,
  code_hash   text unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes'
);

/** A connected Claude. The keys are only stored as hashes. */
create table public.agent_links (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users on delete cascade,
  client        text not null,
  access_hash   text unique,
  access_until  timestamptz,
  refresh_hash  text unique,
  old_hash      text,             -- the refresh key before the current one
  renewed_at    timestamptz,
  created_at    timestamptz not null default now(),
  last_at       timestamptz not null default now(),
  calls         integer not null default 0,
  calls_at      timestamptz not null default now()
);
create index on public.agent_links (user_id);
create index on public.agent_links (old_hash);

/** What Claude changed, for whom, and how to take it back. */
create table public.agent_edits (
  id          uuid primary key default gen_random_uuid(),
  page_id     text not null references public.pages on delete cascade,
  person_id   uuid references auth.users on delete set null,
  summary     text not null default '',
  undo        text,               -- Yjs update that reverses the change
  undone_at   timestamptz,
  created_at  timestamptz not null default now()
);
create index on public.agent_edits (page_id, created_at);

alter table public.agent_requests enable row level security;
alter table public.agent_links enable row level security;
alter table public.agent_edits enable row level security;
revoke all on public.agent_requests, public.agent_links, public.agent_edits from public, anon, authenticated;

-- ── The rules ─────────────────────────────────────────────────────────────

/** May agents be used in this workspace at all? */
create function public.agents_allowed_(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select w.company_id is null or coalesce((select c.agents from public.companies c where c.id = w.company_id), false)
  from public.workspaces w where w.id = ws
$$;

/** What Claude may do with a page for a person: 'write', 'read' or null. */
create function public.agent_may_(u uuid, pid text) returns text
language sql stable security definer set search_path = '' as $$
  select case when r.role in ('owner', 'editor') and r.ended_at is null then 'write' when r.role is not null then 'read' end
  from (
    select p.ended_at, coalesce(
      (select m.role from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = u),
      (select pm.role from public.page_members pm where pm.page_id = p.id and pm.user_id = u)) as role
    from public.pages p join public.workspaces w on w.id = p.workspace_id
    where p.id = pid and p.trash_at is null
      and case when w.kind = 'team' then w.agent = 1 else p.agent = 1 end
      and public.agents_allowed_(w.id)
  ) r
$$;

/** Whose Claude is calling? Every function for Claude starts here. */
create function public.agent_person_(tok text) returns uuid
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
  return l.user_id;
end $$;

-- ── Connecting: called by the function mcp ────────────────────────────────

create function public.agent_start(client text, redirect text, challenge text, state text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  delete from public.agent_requests where expires_at < now() - interval '1 day';
  if (select count(*) from public.agent_requests where expires_at > now()) > 1000 then
    raise exception 'Too many requests' using errcode = 'KZ429';
  end if;
  insert into public.agent_requests (client, redirect, challenge, state)
  values (left(agent_start.client, 300), left(agent_start.redirect, 300), agent_start.challenge, left(agent_start.state, 2000)) returning id into r;
  return r;
end $$;

create function public.agent_keys_(link uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare a text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
        r text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  update public.agent_links set access_hash = public.sha_(a), access_until = now() + interval '1 hour',
         old_hash = refresh_hash, refresh_hash = public.sha_(r), renewed_at = now(), last_at = now() where id = link;
  return json_build_object('access_token', a, 'refresh_token', r, 'token_type', 'Bearer', 'expires_in', 3600);
end $$;

/** The code from the redirect becomes keys, once. `challenge` is worked out from the secret of the caller. */
create function public.agent_exchange(code text, client text, redirect text, challenge text) returns json
language plpgsql security definer set search_path = '' as $$
declare r public.agent_requests;
begin
  select * into r from public.agent_requests q where q.code_hash = public.sha_(code) for update;
  if r.id is null then return null; end if;
  if exists (select 1 from public.agent_links where id = r.link_id and refresh_hash is not null) then
    -- Used a second time: somebody else has it as well
    delete from public.agent_links where id = r.link_id;
    return null;
  end if;
  if r.expires_at < now() or r.client <> agent_exchange.client or r.redirect <> agent_exchange.redirect or r.challenge <> agent_exchange.challenge
     or not exists (select 1 from public.agent_links where id = r.link_id) then
    return null;
  end if;
  return public.agent_keys_(r.link_id);
end $$;

create function public.agent_refresh(token text, client text) returns json
language plpgsql security definer set search_path = '' as $$
declare l public.agent_links; h text := public.sha_(token);
begin
  select * into l from public.agent_links k where (k.refresh_hash = h or k.old_hash = h) and k.client = agent_refresh.client for update;
  if l.id is null then return null; end if;
  -- An answer can get lost on the way, so the previous key still counts for a minute. Later, somebody else has it as well
  if l.last_at < now() - interval '90 days' or (l.refresh_hash <> h and l.renewed_at < now() - interval '1 minute') then
    delete from public.agent_links where id = l.id;
    return null;
  end if;
  return public.agent_keys_(l.id);
end $$;

create function public.agent_revoke(token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.agent_links where public.sha_(token) in (access_hash, refresh_hash)
$$;

-- ── Connecting: called by the app ─────────────────────────────────────────

create function public.agent_request(req uuid) returns table (client text, redirect text)
language sql stable security definer set search_path = '' as $$
  select r.client, r.redirect from public.agent_requests r
  where r.id = req and r.link_id is null and r.expires_at > now() and public.session_ok()
$$;

/** Agrees or declines. Returns the address to go back to. */
create function public.agent_answer(req uuid, yes boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.agent_requests; c text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); l uuid; back text;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  select * into r from public.agent_requests where id = req and link_id is null and expires_at > now() for update;
  if r.id is null then raise exception 'Diese Anfrage gibt es nicht mehr. Starte das Verbinden in Claude noch einmal.'; end if;
  if yes then
    insert into public.agent_links (user_id, client) values (auth.uid(), r.client) returning id into l;
    update public.agent_requests set link_id = l, code_hash = public.sha_(c), expires_at = now() + interval '2 minutes' where id = r.id;
    back := 'code=' || c;
  else
    delete from public.agent_requests where id = r.id;
    back := 'error=access_denied';
  end if;
  return r.redirect || case when strpos(r.redirect, '?') > 0 then '&' else '?' end || back || coalesce('&state=' || r.state, '');
end $$;

create function public.agent_links() returns table (id uuid, client text, created_at timestamptz, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id, l.client, l.created_at, l.last_at from public.agent_links l
  where l.user_id = auth.uid() and l.refresh_hash is not null and public.session_ok() order by l.created_at
$$;

create function public.agent_unlink(link uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.agent_links where id = link and user_id = auth.uid() and public.session_ok()
$$;

-- ── Adding Claude: the lead of a group, or the owner of a private page ────

create function public.agent_group(ws uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.company_ws(ws);
begin
  if not public.is_owner(ws) or not exists (select 1 from public.workspaces where id = ws and kind = 'team') then
    raise exception 'Das kann nur, wer die Gruppe leitet' using errcode = '42501';
  end if;
  if on_ and not public.agents_allowed_(ws) then raise exception 'In dieser Firma ist Claude nicht erlaubt' using errcode = '42501'; end if;
  perform set_config('kauz.server', '1', true);
  update public.workspaces set agent = on_::int where id = ws and agent <> on_::int;
  if found and c is not null then perform public.company_note_(c, case when on_ then 'agent_added' else 'agent_removed' end, ws); end if;
  perform set_config('kauz.server', '', true);
end $$;

create function public.agent_page(pid text, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces;
begin
  select x.* into w from public.workspaces x join public.pages p on p.workspace_id = x.id where p.id = pid;
  if not public.page_owner(pid) or w.kind <> 'personal' then
    raise exception 'Das geht nur bei eigenen privaten Seiten' using errcode = '42501';
  end if;
  if on_ and not public.agents_allowed_(w.id) then raise exception 'In dieser Firma ist Claude nicht erlaubt' using errcode = '42501'; end if;
  perform set_config('kauz.server', '1', true);
  update public.pages set agent = on_::int where id = pid and agent <> on_::int;
  perform set_config('kauz.server', '', true);
end $$;

/** Switched off for a company: Claude leaves everywhere, so nobody finds it back in later without having added it. */
create function public.agents_off_() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prev text := current_setting('kauz.server', true);
begin
  if old.agents and not new.agents then
    perform set_config('kauz.server', '1', true);
    update public.pages p set agent = 0 from public.workspaces w where w.id = p.workspace_id and w.company_id = new.id and p.agent = 1;
    update public.workspaces set agent = 0 where company_id = new.id and agent = 1;
    perform set_config('kauz.server', coalesce(prev, ''), true);
  end if;
  return null;
end $$;
create trigger agents_off after update of agents on public.companies for each row execute function public.agents_off_();

/** What Claude did on a page. How to take it back only for people who may write there. */
create function public.agent_history(pid text) returns table (id uuid, person text, summary text, undo text, undone_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, coalesce(nullif(p.name, ''), 'Jemand'), e.summary, case when public.can_write_page(pid) then e.undo end, e.undone_at, e.created_at
  from public.agent_edits e left join public.profiles p on p.id = e.person_id
  where e.page_id = pid and public.can_read_page(pid) order by e.created_at desc limit 50
$$;

create function public.agent_undone(edit uuid) returns void
language sql security definer set search_path = '' as $$
  update public.agent_edits set undone_at = now(), undo = null where id = edit and public.can_write_page(page_id)
$$;

-- ── What Claude can do: called by the function mcp ────────────────────────

create function public.agent_places(tok text) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return json_build_object(
    'person', (select name from public.profiles where id = u),
    'places', coalesce((
      select json_agg(json_build_object('id', w.id, 'name', case when w.kind = 'personal' then 'Privat' else w.name end, 'private', w.kind = 'personal',
        'may_create', m.role in ('owner', 'editor'),
        'people', (select json_agg(json_build_object('id', x.user_id, 'name', x.name)) from public.workspace_members x where x.workspace_id = w.id),
        'folders', case when w.kind = 'team' then (select coalesce(json_agg(json_build_object('id', f.id, 'name', f.name) order by f.pos, f.created_at), '[]') from public.folders f where f.workspace_id = w.id) else '[]'::json end)
        order by w.kind, w.name)
      from public.workspaces w join public.workspace_members m on m.workspace_id = w.id and m.user_id = u
      where public.agents_allowed_(w.id) and (w.kind = 'personal' or w.agent = 1)), '[]'));
end $$;

/** Pages Claude can open for this person, newest first. */
create function public.agent_pages(tok text) returns table (id text, title text, kind text, place text, folder text, may text, updated_at timestamptz, size bigint)
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return query
  select p.id, p.title, p.kind, case when w.kind = 'personal' then 'Privat' else w.name end, coalesce(f.name, ''), public.agent_may_(u, p.id), p.updated_at,
         (select coalesce(sum(length(x.data)), 0) from public.page_updates x where x.page_id = p.id)
  from public.pages p join public.workspaces w on w.id = p.workspace_id left join public.folders f on f.id = p.folder_id
  where p.trash_at is null and (w.agent = 1 or p.agent = 1) and public.agent_may_(u, p.id) is not null
  order by p.updated_at desc limit 500;
end $$;

/** Content of pages. Pages Claude can't open for this person are left out, as if they didn't exist. */
create function public.agent_read(tok text, ids text[]) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return (select coalesce(json_agg(json_build_object(
    'id', p.id, 'title', p.title, 'kind', p.kind, 'may', public.agent_may_(u, p.id), 'ended', p.ended_at is not null, 'updated_at', p.updated_at,
    'updates', (select coalesce(json_agg(x.data order by x.created_at, x.id), '[]') from public.page_updates x where x.page_id = p.id),
    'people', (select coalesce(json_agg(json_build_object('id', q.id, 'name', q.name)), '[]') from (
        select m.user_id as id, m.name from public.workspace_members m where m.workspace_id = p.workspace_id
        union select pm.user_id, pm.name from public.page_members pm where pm.page_id = p.id
        union select public.agent_id(), 'Claude') q),
    'comments', (select coalesce(json_agg(json_build_object('author', c.author_name, 'text', c.body, 'at', c.created_at) order by c.created_at), '[]')
        from public.comments c where c.page_id = p.id and c.resolved_at is null)
  )), '[]') from public.pages p where p.id = any (ids[1:200]) and public.agent_may_(u, p.id) is not null);
end $$;

/** Open tasks for Claude and for the person, on pages Claude can open. */
create function public.agent_tasks(tok text) returns table (id text, content text, page_id text, page text, for_claude boolean, by_name text, due date, may text)
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return query
  select t.id, t.text, t.page_id, p.title, t.assignee_id = public.agent_id(), coalesce(b.name, ''), t.due, public.agent_may_(u, p.id)
  from public.tasks t join public.pages p on p.id = t.page_id left join public.profiles b on b.id = t.created_by
  where t.done = 0 and t.assignee_id in (u, public.agent_id()) and public.agent_may_(u, p.id) is not null
  order by t.due nulls last, t.created_at limit 200;
end $$;

/** Saves a change with everything that belongs to it. `tasks`: only those that changed, `gone`: only those that were removed. */
create function public.agent_save_(u uuid, pid text, data text, undo text, tasks json, gone text[], summary text) returns void
language plpgsql security definer set search_path = '' as $$
declare ws uuid; me uuid := public.agent_id(); t json; who uuid;
begin
  select workspace_id into ws from public.pages where id = pid;
  insert into public.page_updates (id, page_id, workspace_id, data, created_by) values (gen_random_uuid(), pid, ws, agent_save_.data, me);
  update public.pages set updated_at = now() where id = pid;
  insert into public.page_contributors (id, page_id, workspace_id, user_id) values (pid || ':' || me, pid, ws, me)
  on conflict (id) do update set last_at = now();
  for t in select * from json_array_elements(coalesce(tasks, '[]')) loop
    -- Only people who can see the page, or Claude
    select q.id into who from (
      select m.user_id as id from public.workspace_members m where m.workspace_id = ws
      union select pm.user_id from public.page_members pm where pm.page_id = pid union select me) q where q.id::text = t ->> 'assignee';
    insert into public.tasks as x (id, page_id, workspace_id, text, done, assignee_id, due, created_by)
    values (t ->> 'id', pid, ws, left(t ->> 'text', 2000), (t ->> 'done')::boolean::int, who, (t ->> 'due')::date, u)
    on conflict (id) do update set text = excluded.text, done = excluded.done, assignee_id = excluded.assignee_id, due = excluded.due, updated_at = now()
      where x.page_id = pid;
  end loop;
  delete from public.tasks where page_id = pid and id = any (gone);
  update public.agent_edits e set undo = null where e.page_id = pid and e.created_at < now() - interval '30 days';
  insert into public.agent_edits (page_id, person_id, summary, undo) values (pid, u, left(coalesce(agent_save_.summary, ''), 200), agent_save_.undo);
end $$;

create function public.agent_write(tok text, pid text, data text, undo text, tasks json, gone text[], summary text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  if public.agent_may_(u, pid) is distinct from 'write' then raise exception 'This page can not be changed' using errcode = 'KZ403'; end if;
  if length(data) > 2000000 then raise exception 'This change is too big' using errcode = 'KZ403'; end if;
  perform public.agent_save_(u, pid, data, undo, tasks, gone, summary);
end $$;

/** New page. It belongs to the person. In their private folder, Claude is in this page only. */
create function public.agent_create(tok text, place uuid, folder text, kind text, title text, data text, tasks json, summary text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); w public.workspaces; pid text := public.id16_(); f text;
begin
  select x.* into w from public.workspaces x join public.workspace_members m on m.workspace_id = x.id and m.user_id = u and m.role in ('owner', 'editor')
   where x.id = place and (x.kind = 'personal' or x.agent = 1) and public.agents_allowed_(x.id);
  if w.id is null then raise exception 'No page can be created there' using errcode = 'KZ403'; end if;
  if length(data) > 2000000 then raise exception 'This page is too big' using errcode = 'KZ403'; end if;
  f := coalesce((select x.id from public.folders x where x.id = folder and x.workspace_id = w.id),
                (select x.id from public.folders x where x.workspace_id = w.id order by x.pos, x.created_at limit 1));
  insert into public.pages (id, workspace_id, folder_id, kind, title, owner_id, created_by, agent)
  values (pid, w.id, f, case when agent_create.kind = 'proto' then 'proto' else 'doc' end, left(coalesce(nullif(trim(agent_create.title), ''), 'Neues Dokument'), 300), u, public.agent_id(), (w.kind = 'personal')::int);
  perform public.agent_save_(u, pid, data, null, tasks, '{}', summary);
  return pid;
end $$;

-- ── Grants ────────────────────────────────────────────────────────────────

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'agent\_%' or p.proname like 'agents\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.name in ('agent_request', 'agent_answer', 'agent_links', 'agent_unlink', 'agent_group', 'agent_page', 'agent_history', 'agent_undone') then
      execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.name in ('agent_start', 'agent_exchange', 'agent_refresh', 'agent_revoke', 'agent_places', 'agent_pages', 'agent_read', 'agent_tasks', 'agent_write', 'agent_create') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

commit;
