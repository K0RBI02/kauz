-- Fude – 007: Team verlassen, Team löschen, Zwei-Faktor-Anmeldung testen
-- Im SQL Editor komplett ausführen (nach 006).

begin;

/** Team verlassen. Der letzte Verwalter kann nicht gehen (erst jemand anderen zum Verwalter machen oder Team löschen). */
create or replace function public.leave_team(ws uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  if not public.session_ok() then raise exception 'Nicht angemeldet'; end if;
  select role into r from public.workspace_members where workspace_id = ws and user_id = auth.uid();
  if r is null then return; end if;
  if r = 'owner' and not exists (
    select 1 from public.workspace_members where workspace_id = ws and role = 'owner' and user_id <> auth.uid()
  ) then
    raise exception 'Du bist der einzige Verwalter. Mach zuerst jemand anderen zum Verwalter oder lösch das Team.';
  end if;
  delete from public.workspace_members where workspace_id = ws and user_id = auth.uid();
end $$;

/**
 * Team löschen (nur Verwalter). Nichts geht verloren: alle Seiten des Teams wandern samt Inhalt
 * in deinen persönlichen Bereich, in den Ordner „Aus <Team>“. Gibt die Zahl der Seiten zurück.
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
    alter table public.pages disable trigger page_move_guard;
    update public.pages set workspace_id = mine, folder_id = f where workspace_id = ws;
    alter table public.pages enable trigger page_move_guard;
    update public.page_updates set workspace_id = mine where workspace_id = ws;
    update public.tasks set workspace_id = mine where workspace_id = ws;
    update public.comments set workspace_id = mine where workspace_id = ws;
    update public.shares set workspace_id = mine where workspace_id = ws;
    update public.page_members set workspace_id = mine where workspace_id = ws;
    update public.page_invites set workspace_id = mine where workspace_id = ws;
  end if;
  delete from public.workspaces where id = ws;
  return n;
end $$;

/**
 * Zwei-Faktor-Anmeldung testen: schickt von diesem (schon freigegebenen) Gerät eine Anfrage ans Handy.
 * Der Code von dort wird hier mit verify_code() geprüft. An der Freigabe ändert sich nichts.
 */
create or replace function public.test_auth(device text) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid := public.jwt_session();
begin
  if not public.session_ok() then raise exception 'Session nicht freigegeben'; end if;
  update public.auth_reqs set status = 'rejected', code_hash = null
   where session_id = s and user_id = auth.uid() and status in ('pending', 'shown', 'locked');
  insert into public.auth_reqs (user_id, session_id, device) values (auth.uid(), s, coalesce(nullif(test_auth.device, ''), 'Test'));
end $$;

revoke all on function public.leave_team(uuid), public.delete_team(uuid), public.test_auth(text) from public, anon;
grant execute on function public.leave_team(uuid), public.delete_team(uuid), public.test_auth(text) to authenticated;

commit;
