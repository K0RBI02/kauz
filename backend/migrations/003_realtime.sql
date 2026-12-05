-- 003: Live-Zusammenarbeit über Supabase Realtime (Broadcast, private Kanäle)
-- Kanal "page:<id>" darf nur, wer Mitglied im Arbeitsbereich der Seite ist
-- und dessen Sitzung freigegeben ist (gleiche Regel wie beim Sync).
-- Schreiben (senden) dürfen nur Mitglieder mit Schreibrecht; Betrachter sehen nur mit.
-- In Supabase zusätzlich: Realtime → Settings → "Allow public access" ausschalten.

-- RLS ist auf realtime.messages in Supabase schon an (und die Tabelle gehört nicht uns).

drop policy if exists fude_page_listen on realtime.messages;
create policy fude_page_listen on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.session_ok()
    and exists (
      select 1 from public.pages p
      where 'page:' || p.id = realtime.topic()
        and public.is_member(p.workspace_id)
    )
  );

drop policy if exists fude_page_send on realtime.messages;
create policy fude_page_send on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and public.session_ok()
    and exists (
      select 1 from public.pages p
      where 'page:' || p.id = realtime.topic()
        and (public.can_write(p.workspace_id)
             -- Cursor-Meldungen ("a") und "hello" auch für Betrachter
             or realtime.messages.event in ('a', 'hello'))
    )
  );
