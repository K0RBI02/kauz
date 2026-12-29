-- Kauz – 018: the lead of a group has the rights of the owner on every page of the group
-- Run the whole file in the SQL Editor (after 017). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 18 $$;

/** Shares and moves a page: whoever it belongs to, in a group of a company also its lead. */
create or replace function public.page_owner(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.pages p join public.workspaces w on w.id = p.workspace_id
    where p.id = pid and (
      (p.owner_id = auth.uid() and public.can_write(p.workspace_id))
      or (w.company_id is not null and w.kind = 'team' and public.is_owner(w.id))
    )
  )
$$;

/** A page of a company belongs to somebody who is where it is. Runs after page_guard, by its name. */
create function public.page_new_owner_() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.server_job_() and new.workspace_id is distinct from old.workspace_id
     and public.company_ws(old.workspace_id) is not null
     and not exists (select 1 from public.workspace_members where workspace_id = new.workspace_id and user_id = new.owner_id) then
    new.owner_id := auth.uid();
  end if;
  return new;
end $$;
create trigger page_new_owner before update on public.pages
  for each row execute function public.page_new_owner_();
revoke all on function public.page_new_owner_() from public, anon, authenticated;

commit;
