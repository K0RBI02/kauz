-- Fude – 012: Wer hat an einer Seite mitgearbeitet, und wer ist gerade im Team online
-- Im SQL Editor komplett ausführen (nach 011). Danach backend/sync-config.yaml neu deployen.
--
-- Bisher stand „Beteiligt“ aus page_updates. Die werden aber beim Aufräumen (compactPage)
-- zu einer Zeile zusammengeführt, dadurch ging die Herkunft verloren. Deshalb merkt sich
-- page_contributors pro Seite und Person den letzten Zeitpunkt. Dazu:
--   • realtime: Präsenz (wer ist in den Team-Kanälen "team:<Arbeitsbereich>") erlauben

begin;

create table if not exists public.page_contributors (
  id            text primary key,           -- "<page_id>:<user_id>", damit Uploads eindeutig sind
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  user_id       uuid not null references auth.users on delete cascade,
  last_at       timestamptz not null default now(),
  unique (page_id, user_id)
);
create index if not exists page_contributors_page on public.page_contributors (page_id);
create index if not exists page_contributors_ws on public.page_contributors (workspace_id);

-- Bisherige Beteiligte nachtragen (nur echte Konten)
insert into public.page_contributors (id, page_id, workspace_id, user_id, last_at)
select distinct on (u.page_id, u.created_by)
       u.page_id || ':' || u.created_by::text, u.page_id, p.workspace_id, u.created_by, now()
from public.page_updates u
join public.pages p on p.id = u.page_id
where u.created_by is not null
  and exists (select 1 from auth.users a where a.id = u.created_by)
on conflict (id) do nothing;

alter table public.page_contributors enable row level security;

-- Für den Offline-Sync freigeben
alter publication powersync add table public.page_contributors;

drop policy if exists pc_r on public.page_contributors;
create policy pc_r on public.page_contributors for select to authenticated
  using (public.session_ok() and public.can_read_page(page_id));

drop policy if exists pc_i on public.page_contributors;
create policy pc_i on public.page_contributors for insert to authenticated
  with check (public.session_ok() and user_id = auth.uid() and public.can_read_page(page_id)
              and workspace_id = (select p.workspace_id from public.pages p where p.id = page_id));

drop policy if exists pc_u on public.page_contributors;
create policy pc_u on public.page_contributors for update to authenticated
  using (public.session_ok() and user_id = auth.uid())
  with check (public.session_ok() and user_id = auth.uid());

-- ── Präsenz im Team (Supabase Realtime, Kanal "team:<Arbeitsbereich-ID>") ──
-- Nur Mitglieder dieses Arbeitsbereichs dürfen den Kanal sehen und sich anmelden.
drop policy if exists fude_team_presence_listen on realtime.messages;
create policy fude_team_presence_listen on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('presence', 'broadcast')
    and public.session_ok()
    and exists (
      select 1 from public.workspaces w
      where 'team:' || w.id::text = realtime.topic()
        and public.is_member(w.id)
    )
  );

drop policy if exists fude_team_presence_send on realtime.messages;
create policy fude_team_presence_send on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('presence', 'broadcast')
    and public.session_ok()
    and exists (
      select 1 from public.workspaces w
      where 'team:' || w.id::text = realtime.topic()
        and public.is_member(w.id)
    )
  );

commit;
