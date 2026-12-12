-- Kauz – Supabase-Schema (Phase 1)
-- Für ein NEUES Supabase-Projekt: im Dashboard unter "SQL Editor" komplett ausführen.
-- Hast du schon das Schema aus Phase 0 laufen, nimm stattdessen backend/migrations/001_phase1.sql.
--
-- IDs erzeugt der Client, damit offline angelegte Zeilen sofort eine feste ID haben:
-- Seiten, Ordner und Aufgaben 16 Zeichen a–z0–9 (stehen in URLs), alles andere uuid.

-- ── Tabellen ────────────────────────────────────────────────────────────────

create table public.workspaces (
  id          uuid primary key,
  name        text not null default 'Meine Notizen',
  owner_id    uuid not null references auth.users on delete cascade,
  created_at  timestamptz not null default now()
);

create table public.workspace_members (
  id            uuid primary key,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  user_id       uuid not null references auth.users on delete cascade,
  role          text not null default 'owner' check (role in ('owner', 'editor', 'viewer')),
  created_at    timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create table public.folders (
  id            text primary key check (id ~ '^[a-z0-9]{16}$'),
  workspace_id  uuid not null references public.workspaces on delete cascade,
  name          text not null default '',
  team          integer not null default 0,   -- 1 = Teamordner, 0 = privat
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
  from_page_id   text,                         -- Doc aus Protokoll: Verweis zurück
  deadline       date,
  deadline_done  integer not null default 0,
  ended_at       timestamptz,                  -- Protokoll: Besprechung beendet → nur lesen
  trash_at       timestamptz,                  -- gesetzt = im Papierkorb
  created_by     uuid references auth.users on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Yjs-Updates, append-only. Der Seiteninhalt = alle Updates einer Seite, zusammengeführt.
create table public.page_updates (
  id            uuid primary key,
  page_id       text not null references public.pages on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  data          text not null,              -- Yjs-Update, base64
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);

-- Aufgaben aus Protokollen. id = ID des Checklisten-Punkts im Dokument.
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

create index on public.workspace_members (user_id);
create index on public.folders (workspace_id);
create index on public.pages (workspace_id);
create index on public.pages (folder_id);
create index on public.page_updates (page_id);
create index on public.page_updates (workspace_id);
create index on public.tasks (page_id);
create index on public.tasks (workspace_id);

-- Neue Supabase-Projekte vergeben keine Tabellenrechte mehr automatisch.
-- Ohne diese Grants scheitert jeder Upload mit 42501 "permission denied".
grant select, insert, update, delete
  on public.workspaces, public.workspace_members, public.folders, public.pages, public.page_updates, public.tasks
  to authenticated;

-- ── Row Level Security ──────────────────────────────────────────────────────

create function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid()
  );
$$;

alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.folders           enable row level security;
alter table public.pages             enable row level security;
alter table public.page_updates      enable row level security;
alter table public.tasks             enable row level security;

-- workspaces
create policy ws_select on public.workspaces for select
  using (owner_id = auth.uid() or public.is_member(id));
create policy ws_insert on public.workspaces for insert
  with check (owner_id = auth.uid());
create policy ws_update on public.workspaces for update
  using (public.is_member(id)) with check (public.is_member(id));
create policy ws_delete on public.workspaces for delete
  using (owner_id = auth.uid());

-- workspace_members: Bis Phase 2 trägt nur der Owner sich selbst ein.
-- Einladungen (Phase 2) kommen später über eine eigene Policy/Funktion.
-- Eigene Zeile immer sichtbar: Uploads sind Upserts (INSERT … ON CONFLICT DO UPDATE),
-- und Postgres prüft dabei auch die SELECT-Policy für die neue Zeile.
create policy wm_select on public.workspace_members for select
  using (user_id = auth.uid() or public.is_member(workspace_id));
create policy wm_insert on public.workspace_members for insert
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid())
  );
create policy wm_update on public.workspace_members for update
  using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid()));
create policy wm_delete on public.workspace_members for delete
  using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid()));

-- Inhalte: alles im eigenen Workspace. Private Ordner/Seiten pro Person kommen in Phase 2.
create policy folders_all on public.folders for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy pages_all on public.pages for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy pu_all on public.page_updates for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
create policy tasks_all on public.tasks for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- ── PowerSync ───────────────────────────────────────────────────────────────
-- Passwort ersetzen und notieren – wird im PowerSync-Dashboard gebraucht.

create role powersync_role with replication bypassrls login password 'HIER-EIN-LANGES-PASSWORT';
grant select on public.workspaces, public.workspace_members, public.folders, public.pages,
  public.page_updates, public.tasks to powersync_role;

create publication powersync for table
  public.workspaces, public.workspace_members, public.folders, public.pages,
  public.page_updates, public.tasks;
