-- Kauz – 008: Team-Einladungen erst nach Zusage
-- Im SQL Editor komplett ausführen (nach 007).
--
-- Bisher wurde man beim Anmelden automatisch Mitglied. Jetzt landet die Einladung im Eingang
-- der eingeladenen Person, die sie annimmt oder ablehnt. Freigaben einzelner Seiten gelten weiter sofort.

begin;

/** Beim Anmelden: nur noch Freigaben einzelner Seiten annehmen. Team-Einladungen warten auf Zusage. */
create or replace function public.accept_invites() returns integer
language plpgsql security definer set search_path = '' as $$
declare k integer;
begin
  if not public.session_ok() then return 0; end if;
  insert into public.page_members (page_id, workspace_id, user_id, role, added_by)
  select i.page_id, p.workspace_id, auth.uid(), i.role, i.invited_by
  from public.page_invites i join public.pages p on p.id = i.page_id
  where lower(i.email) = lower(auth.email())
    and not exists (select 1 from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = auth.uid())
  on conflict (page_id, user_id) do nothing;
  get diagnostics k = row_count;
  delete from public.page_invites where lower(email) = lower(auth.email());
  return k;
end $$;

/** Offene Team-Einladungen an mich (für den Eingang). */
create or replace function public.my_team_invites()
returns table (id uuid, workspace_id uuid, team text, role text, inviter text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.workspace_id, w.name, i.role, coalesce(nullif(p.name, ''), p.email, ''), i.created_at
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  where lower(i.email) = lower(auth.email()) and public.session_ok()
    and not exists (select 1 from public.workspace_members m where m.workspace_id = i.workspace_id and m.user_id = auth.uid())
  order by i.created_at
$$;

/** Einladung annehmen (yes = true) oder ablehnen. Gibt beim Annehmen die Team-ID zurück. */
create or replace function public.answer_team_invite(inv uuid, yes boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.workspace_invites;
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  select * into i from public.workspace_invites where id = inv and lower(email) = lower(auth.email());
  if i.id is null then raise exception 'Die Einladung gibt es nicht mehr'; end if;
  if yes then
    insert into public.workspace_members (id, workspace_id, user_id, role)
    values (gen_random_uuid(), i.workspace_id, auth.uid(), i.role)
    on conflict (workspace_id, user_id) do nothing;
  end if;
  delete from public.workspace_invites where id = inv;
  return case when yes then i.workspace_id end;
end $$;

revoke all on function public.my_team_invites(), public.answer_team_invite(uuid, boolean) from public, anon;
grant execute on function public.my_team_invites(), public.answer_team_invite(uuid, boolean) to authenticated;

commit;
