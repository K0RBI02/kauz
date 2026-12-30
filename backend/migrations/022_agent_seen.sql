-- Kauz – 022: tick off what an agent has changed
-- Run the whole file in the SQL Editor (after 021). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml and the functions stay the same.
--
--   • Everybody ticks off the changes of agents for themselves.
--   • Whoever takes part in a page finds changes made for somebody else in the inbox.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 22 $$;

create table public.agent_seen (
  edit_id  uuid not null references public.agent_edits on delete cascade,
  user_id  uuid not null references auth.users on delete cascade,
  primary key (edit_id, user_id)
);
create index on public.agent_seen (user_id);
create index on public.agent_edits (created_at);
alter table public.agent_seen enable row level security;
revoke all on public.agent_seen from public, anon, authenticated;

drop function public.agent_history(text);
create function public.agent_history(pid text) returns table (id uuid, person text, summary text, undo text, undone_at timestamptz, created_at timestamptz, agent uuid, seen boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, coalesce(nullif(p.name, ''), 'Jemand'), e.summary, case when public.can_write_page(pid) then e.undo end, e.undone_at, e.created_at, e.agent_id,
    exists (select 1 from public.agent_seen s where s.edit_id = e.id and s.user_id = auth.uid())
  from public.agent_edits e left join public.profiles p on p.id = e.person_id
  where e.page_id = pid and public.can_read_page(pid) order by e.created_at desc limit 50
$$;

/** Ticks off changes, for the person who asks only. */
create function public.agent_tick(edits uuid[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.agent_seen (edit_id, user_id)
  select e.id, auth.uid() from public.agent_edits e where e.id = any (edits[1:500]) and public.can_read_page(e.page_id)
  on conflict do nothing
$$;

/** Changes for somebody else on pages the person takes part in, that they have not ticked off. One row per page and agent. */
create function public.agent_news() returns table (page_id text, kind text, title text, agent uuid, person text, edits uuid[], at timestamptz)
language sql stable security definer set search_path = '' as $$
  with mine as materialized (
    select p.id, p.kind, p.title from public.pages p
    where p.trash_at is null and (
      p.owner_id = auth.uid()
      or exists (select 1 from public.page_contributors c where c.page_id = p.id and c.user_id = auth.uid())
      or exists (select 1 from public.page_members m where m.page_id = p.id and m.user_id = auth.uid()))
      and exists (select 1 from public.agent_edits e where e.page_id = p.id and e.created_at > now() - interval '30 days')
  )
  select m.id, m.kind, m.title, e.agent_id, string_agg(distinct coalesce(nullif(f.name, ''), 'Jemand'), ', '), array_agg(e.id order by e.created_at desc), max(e.created_at)
  from mine m join public.agent_edits e on e.page_id = m.id left join public.profiles f on f.id = e.person_id
  where e.created_at > now() - interval '30 days' and e.undo is not null and e.undone_at is null
    and e.person_id is distinct from auth.uid()
    and not exists (select 1 from public.agent_seen s where s.edit_id = e.id and s.user_id = auth.uid())
    and public.can_read_page(m.id)
  group by m.id, m.kind, m.title, e.agent_id order by max(e.created_at) desc limit 50
$$;

revoke all on function public.agent_history(text), public.agent_tick(uuid[]), public.agent_news() from public, anon, authenticated;
grant execute on function public.agent_history(text), public.agent_tick(uuid[]), public.agent_news() to authenticated;

commit;
