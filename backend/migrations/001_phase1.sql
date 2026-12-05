-- Fude – Migration Phase 0 → Phase 1
-- Für ein Supabase-Projekt, in dem schon das Phase-0-Schema (notes, note_updates) läuft.
-- Im SQL Editor komplett ausführen. Läuft in einer Transaktion: entweder alles oder nichts.
--
-- Was passiert:
--   notes        → pages (kind = 'doc'), neue 16-stellige IDs
--   note_updates → page_updates (Yjs-Inhalt bleibt erhalten)
--   neu: folders, tasks
--   danach werden notes und note_updates gelöscht.
--
-- Reihenfolge beim Umstieg:
--   1. Alte App einmal online gehen lassen, bis die Upload-Warteschlange 0 ist.
--   2. Dieses Skript ausführen.
--   3. Im PowerSync-Dashboard backend/sync-config.yaml neu deployen.
--   4. Neue App-Version starten.

begin;

-- ── Neue Tabellen ───────────────────────────────────────────────────────────

create table public.folders (
  id            text primary key check (id ~ '^[a-z0-9]{16}$'),
  workspace_id  uuid not null references public.workspaces on delete cascade,
  name          text not null default '',
  team          integer not null default 0,
  pos           integer not null default 0,
  owner_id      uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);

create table public.pages (
  id             text primary key check (id ~ '^[a-z0-9]{16}$'),
  workspace_id   uuid not null references public.workspaces on delete cascade,
  folder_id      text references public.folders on delete set null,
  kind           text not null default 'doc' check (kind in ('doc', 'proto')),
  title          text not null default '',
  owner_id       uuid references auth.users on delete set null,
  from_page_id   text,
  deadline       date,
  deadline_done  integer not null default 0,
  ended_at       timestamptz,
  trash_at       timestamptz,
  created_by     uuid references auth.users on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.page_updates (
  id            uuid primary key,
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  data          text not null,
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);

create table public.tasks (
  id            text primary key check (id ~ '^[a-z0-9]{16}$'),
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  text          text not null default '',
  assignee_id   uuid references auth.users on delete set null,
  done          integer not null default 0,
  due           date,
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index on public.folders (workspace_id);
create index on public.pages (workspace_id);
create index on public.pages (folder_id);
create index on public.page_updates (page_id);
create index on public.page_updates (workspace_id);
create index on public.tasks (page_id);
create index on public.tasks (workspace_id);

-- ── Daten übernehmen ────────────────────────────────────────────────────────

create function pg_temp.id16() returns text language sql volatile as $$
  select string_agg(substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1), '')
  from generate_series(1, 16);
$$;

create temp table note_map on commit drop as
  select id as note_id, pg_temp.id16() as page_id from public.notes;

insert into public.pages (id, workspace_id, kind, title, owner_id, created_by, created_at, updated_at)
select m.page_id, n.workspace_id, 'doc', n.title, n.created_by, n.created_by, n.created_at, n.updated_at
from public.notes n join note_map m on m.note_id = n.id;

insert into public.page_updates (id, page_id, workspace_id, data, created_by, created_at)
select u.id, m.page_id, u.workspace_id, u.data, u.created_by, u.created_at
from public.note_updates u join note_map m on m.note_id = u.note_id;

-- ── Alte Tabellen weg (fallen dabei auch aus der Publication) ───────────────

drop table public.note_updates;
drop table public.notes;

-- ── Rechte, RLS, PowerSync ──────────────────────────────────────────────────

grant select, insert, update, delete
  on public.folders, public.pages, public.page_updates, public.tasks
  to authenticated;

alter table public.folders      enable row level security;
alter table public.pages        enable row level security;
alter table public.page_updates enable row level security;
alter table public.tasks        enable row level security;

create policy folders_all on public.folders for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy pages_all on public.pages for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy pu_all on public.page_updates for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy tasks_all on public.tasks for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

grant select on public.folders, public.pages, public.page_updates, public.tasks to powersync_role;
alter publication powersync add table public.folders, public.pages, public.page_updates, public.tasks;

commit;
