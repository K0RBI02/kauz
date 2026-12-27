-- Kauz – Migration 013: Kommentare schützen
--
-- Bisher durfte jeder, der eine Seite kommentieren kann, jeden Kommentar ändern – auch Text und
-- Autor von Kommentaren anderer. Erledigt/Wieder offen (resolved_at) soll weiterhin jeder setzen
-- können; Text, Verankerung und Autor ändern darf nur, wer den Kommentar geschrieben hat, und den
-- Autor niemand. RLS kann das nicht je Spalte, darum ein Trigger.
--
-- Ausführen: Supabase → SQL Editor → Inhalt einfügen → Run. Ändert keine Daten.

begin;

create or replace function public.comment_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Diese Felder ändern sich nie (workspace_id darf sich ändern: Seiten wandern zwischen Bereichen)
  new.id := old.id;
  new.page_id := old.page_id;
  new.author_id := old.author_id;
  new.created_at := old.created_at;
  -- Text, Verankerung und Name nur durch den Autor (der Server selbst darf alles)
  if auth.uid() is not null and auth.uid() is distinct from old.author_id then
    new.body := old.body;
    new.anchor := old.anchor;
    new.author_name := old.author_name;
  end if;
  return new;
end $$;

drop trigger if exists comment_guard on public.comments;
create trigger comment_guard before update on public.comments
  for each row execute function public.comment_guard();

commit;
