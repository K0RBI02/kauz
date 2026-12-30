-- Kauz – 020: Claude may put its own pages into the trash
-- Run the whole file in the SQL Editor (after 019). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Then deploy backend/functions/mcp again.
--
--   • Only pages Claude has created for the person using it, and only as long as nobody else has done anything on them:
--     written, renamed, moved, commented, ticked off, shared or taken back out of the trash.
--   • Only into the trash. There is still no function to delete a page for good.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 20 $$;

/** Pages only Claude has worked on. A page leaves this list for good as soon as a person changes something. */
create table public.agent_own (
  page_id text primary key references public.pages on delete cascade
);
alter table public.agent_own enable row level security;
revoke all on public.agent_own from public, anon, authenticated;

create function public.agent_own_new_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.agent_own values (new.id) on conflict do nothing;
  return null;
end $$;
create trigger agent_own_new after insert on public.pages for each row
  when (new.created_by = 'c1a0de00-0000-4000-8000-000000000001') execute function public.agent_own_new_();

create function public.agent_own_end_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'page_updates' then
    if new.created_by is not distinct from public.agent_id() then return null; end if;
  elsif auth.uid() is null then
    return null; -- Claude itself, through the functions for it
  end if;
  delete from public.agent_own where page_id = case when tg_table_name = 'pages' then to_jsonb(new) ->> 'id' else coalesce(to_jsonb(new), to_jsonb(old)) ->> 'page_id' end;
  return null;
end $$;
create trigger agent_own_end after insert on public.page_updates for each row execute function public.agent_own_end_();
create trigger agent_own_end after update on public.pages for each row
  when ((old.title, old.kind, old.folder_id, old.workspace_id, old.owner_id, old.deadline, old.deadline_done, old.ended_at, old.trash_at, old.created_at)
    is distinct from (new.title, new.kind, new.folder_id, new.workspace_id, new.owner_id, new.deadline, new.deadline_done, new.ended_at, new.trash_at, new.created_at))
  execute function public.agent_own_end_();
create trigger agent_own_end after update on public.tasks for each row
  when ((old.text, old.done, old.assignee_id, old.due) is distinct from (new.text, new.done, new.assignee_id, new.due))
  execute function public.agent_own_end_();
create trigger agent_own_end after insert on public.comments for each row execute function public.agent_own_end_();
create trigger agent_own_end after insert on public.shares for each row execute function public.agent_own_end_();
create trigger agent_own_end after insert on public.page_members for each row execute function public.agent_own_end_();
create trigger agent_own_end after insert on public.page_invites for each row execute function public.agent_own_end_();

-- Pages from before. A new title or a finished task can be told from the time of the last change by Claude
insert into public.agent_own
select p.id from public.pages p
where p.created_by = public.agent_id() and p.trash_at is null and p.ended_at is null and p.deadline is null
  and p.updated_at <= (select max(e.created_at) from public.agent_edits e where e.page_id = p.id)
  and not exists (select 1 from public.agent_edits e where e.page_id = p.id and e.undone_at is not null)
  and not exists (select 1 from public.page_updates x where x.page_id = p.id and x.created_by is distinct from public.agent_id())
  and not exists (select 1 from public.page_contributors c where c.page_id = p.id and c.user_id <> public.agent_id())
  and not exists (select 1 from public.tasks t where t.page_id = p.id and t.updated_at > (select max(e.created_at) from public.agent_edits e where e.page_id = p.id))
  and not exists (select 1 from public.comments c where c.page_id = p.id)
  and not exists (select 1 from public.shares s where s.page_id = p.id)
  and not exists (select 1 from public.page_members m where m.page_id = p.id)
  and not exists (select 1 from public.page_invites i where i.page_id = p.id);

create function public.agent_trash(tok text, pid text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); p public.pages;
begin
  -- Locked, so that nobody's change slips in between looking and moving
  select x.* into p from public.pages x where x.id = pid for update;
  if p.id is null or public.agent_may_(u, pid) is null then return null; end if;
  if public.agent_may_(u, pid) <> 'write' or p.owner_id is distinct from u or not exists (select 1 from public.agent_own o where o.page_id = pid) then
    raise exception 'Only pages that Claude has created for this person and that nobody else has changed can go into the trash. The person can do it in Kauz.' using errcode = 'KZ403';
  end if;
  update public.pages set trash_at = now() where id = pid;
  insert into public.agent_edits (page_id, person_id, summary) values (pid, u, 'In den Papierkorb gelegt');
  return p.title;
end $$;

revoke all on function public.agent_own_new_(), public.agent_own_end_(), public.agent_trash(text, text) from public, anon, authenticated;
grant execute on function public.agent_trash(text, text) to service_role;

commit;
