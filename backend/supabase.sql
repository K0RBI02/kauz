-- Fude – Supabase-Schema (Phase 0)
-- Im Supabase-Dashboard unter "SQL Editor" komplett ausführen.
-- IDs erzeugt der Client (uuid), damit offline angelegte Zeilen sofort eine feste ID haben.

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

create table public.notes (
  id            uuid primary key,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  title         text not null default '',
  plaintext     text not null default '',  -- aus dem Yjs-Dokument extrahiert, nur für die Suche
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Yjs-Updates, append-only. Der Notizinhalt = alle Updates einer Notiz, zusammengeführt.
create table public.note_updates (
  id            uuid primary key,
  note_id       uuid not null references public.notes on delete cascade,
  workspace_id  uuid not null references public.workspaces on delete cascade,
  data          text not null,              -- Yjs-Update, base64
  created_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);

create index on public.workspace_members (user_id);
create index on public.notes (workspace_id);
create index on public.note_updates (note_id);
create index on public.note_updates (workspace_id);

-- Neue Supabase-Projekte vergeben keine Tabellenrechte mehr automatisch.
-- Ohne diese Grants scheitert jeder Upload mit 42501 "permission denied".
grant select, insert, update, delete
  on public.workspaces, public.workspace_members, public.notes, public.note_updates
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
alter table public.notes             enable row level security;
alter table public.note_updates      enable row level security;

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

-- notes
create policy notes_all on public.notes for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- note_updates
create policy nu_all on public.note_updates for all
  using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- ── PowerSync ───────────────────────────────────────────────────────────────
-- Passwort ersetzen und notieren – wird im PowerSync-Dashboard gebraucht.

create role powersync_role with replication bypassrls login password 'HIER-EIN-LANGES-PASSWORT';
grant select on public.workspaces, public.workspace_members, public.notes, public.note_updates to powersync_role;

create publication powersync for table
  public.workspaces, public.workspace_members, public.notes, public.note_updates;
