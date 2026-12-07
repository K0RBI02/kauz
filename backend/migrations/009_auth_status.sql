-- Fude – 009: Anmeldebildschirm merkt, wenn die Anfrage abgelehnt wurde
-- Im SQL Editor komplett ausführen (nach 008).

begin;

/**
 * Stand der eigenen Anmelde-Anfrage (für den Code-Bildschirm, der noch nicht freigegeben ist):
 * 'ok' (freigegeben), 'pending', 'shown' (Code wird gerade angezeigt), 'rejected', 'locked', 'missing'.
 */
create or replace function public.auth_status() returns text
language plpgsql stable security definer set search_path = '' as $$
declare s uuid := public.jwt_session(); st text;
begin
  if s is null or auth.uid() is null then return 'missing'; end if;
  if exists (select 1 from public.approved_sessions where session_id = s) then return 'ok'; end if;
  select status into st from public.auth_reqs where session_id = s and user_id = auth.uid() order by created_at desc limit 1;
  return coalesce(st, 'missing');
end $$;

revoke all on function public.auth_status() from public, anon;
grant execute on function public.auth_status() to authenticated;

commit;
