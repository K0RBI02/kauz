import { column, Schema, Table } from '@powersync/common';
import { PowerSyncTauriDatabase } from '@powersync/tauri-plugin';
import { appDataDir } from '@tauri-apps/api/path';

// Spiegelt backend/supabase.sql. `id` legt PowerSync selbst an.
const workspaces = new Table({
  name: column.text,
  owner_id: column.text,
  kind: column.text, // 'personal' | 'team'
  company_id: column.text, // null = private account, or server before migration 015
  agent: column.integer, // Which agents are in this group (agents.ts), null = server before migration 019
  auto_trash: column.integer, // 1 = trash empties itself after 30 days, null = server before migration 014
  created_at: column.text
});

const workspace_members = new Table(
  {
    workspace_id: column.text,
    user_id: column.text,
    role: column.text, // 'owner' | 'editor' | 'viewer'
    name: column.text,
    email: column.text,
    created_at: column.text
  },
  { indexes: { by_user: ['user_id'], by_workspace: ['workspace_id'] } }
);

const folders = new Table(
  {
    workspace_id: column.text,
    name: column.text,
    team: column.integer,
    system: column.integer, // 1 = set by the administration of a company
    pos: column.integer,
    owner_id: column.text,
    created_at: column.text
  },
  { indexes: { by_workspace: ['workspace_id'] } }
);

const pages = new Table(
  {
    workspace_id: column.text,
    folder_id: column.text,
    kind: column.text, // 'doc' | 'proto'
    title: column.text,
    owner_id: column.text,
    from_page_id: column.text,
    deadline: column.text,
    deadline_done: column.integer,
    ended_at: column.text,
    trash_at: column.text,
    agent: column.integer, // Which agents are on this private page
    created_by: column.text,
    created_at: column.text,
    updated_at: column.text
  },
  { indexes: { by_workspace: ['workspace_id'], by_folder: ['folder_id'] } }
);

const page_updates = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    data: column.text, // Yjs-Update, base64
    created_by: column.text,
    created_at: column.text
  },
  { indexes: { by_page: ['page_id'] } }
);

const tasks = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    text: column.text,
    assignee_id: column.text,
    done: column.integer,
    due: column.text,
    created_by: column.text,
    created_at: column.text,
    updated_at: column.text
  },
  { indexes: { by_page: ['page_id'] } }
);

const shares = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    role: column.text, // 'read' | 'comment' | 'edit'
    exp: column.text, // null = unbegrenzt
    created_by: column.text,
    created_at: column.text
  },
  { indexes: { by_page: ['page_id'] } }
);

const comments = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    anchor: column.text,
    body: column.text,
    author_id: column.text,
    author_name: column.text,
    created_at: column.text,
    resolved_at: column.text
  },
  { indexes: { by_page: ['page_id'] } }
);

// Einzelne Seiten, mit Personen geteilt (Name/E-Mail füllt der Server)
const page_contributors = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    user_id: column.text,
    last_at: column.text
  },
  { indexes: { by_page: ['page_id'] } }
);

const page_members = new Table(
  {
    page_id: column.text,
    workspace_id: column.text,
    user_id: column.text,
    role: column.text, // 'editor' | 'viewer'
    name: column.text,
    email: column.text,
    added_by: column.text,
    created_at: column.text
  },
  { indexes: { by_page: ['page_id'], by_user: ['user_id'] } }
);

// Nur lesen: Profil und Anmelde-Anfragen ändert der Server (RPCs), nicht der Upload.
const profiles = new Table({ name: column.text, email: column.text, mfa: column.integer });
const auth_reqs = new Table({
  user_id: column.text,
  device: column.text,
  status: column.text, // 'pending' | 'shown' | 'rejected' | 'ok' | 'locked'
  code_exp: column.text,
  tries: column.integer,
  num: column.integer, // Zahl für den Abgleich (010_two_factor.sql)
  created_at: column.text
});

// Only on this device: changes the server refused (written by the uploader in Rust)
const rejects = new Table(
  {
    tbl: column.text,
    row_id: column.text,
    op: column.text, // 'PUT' | 'PATCH' | 'DELETE'
    data: column.text, // the row as JSON
    page_id: column.text,
    title: column.text,
    kind: column.text,
    snapshot: column.text, // JSON list with all updates of the page, once per page
    status: column.integer,
    message: column.text,
    at: column.text
  },
  { localOnly: true }
);

export const AppSchema = new Schema({
  workspaces,
  page_members,
  page_contributors,
  workspace_members,
  folders,
  pages,
  page_updates,
  tasks,
  shares,
  comments,
  profiles,
  auth_reqs,
  rejects
});
export type Database = (typeof AppSchema)['types'];
export type PageRecord = Database['pages'];
export type FolderRecord = Database['folders'];
export type TaskRecord = Database['tasks'];

export const db = new PowerSyncTauriDatabase({
  schema: AppSchema,
  database: { dbFilename: 'kauz.db', dbLocationAsync: appDataDir }
});

export let ftsAvailable = false;

/**
 * Lokale Volltextsuche (FTS5). Die Tabelle wird nicht gesynct, sondern per Trigger aus der
 * internen PowerSync-Tabelle `ps_data__pages` gefüllt – damit landen lokale und vom Server
 * kommende Titel gleichermaßen im Index. Den Text pflegt der Indexer aus den Yjs-Updates.
 *
 * The indexer keeps it in `page_text`, because PowerSync replaces page rows while syncing (delete + insert). `n` is the rowid
 * in the index, `sig` the state the text belongs to.
 */
async function setupFts() {
  try {
    // Überbleibsel aus Phase 0
    await db.execute('DROP TABLE IF EXISTS notes_fts');

    const title = (src: string) => `json_extract(${src}.data, '$.title')`;
    const row = (src: string) => `(SELECT n FROM page_text WHERE id = ${src}.id)`;
    await db.writeTransaction(async (tx) => {
      await tx.execute(`CREATE TABLE IF NOT EXISTS page_text (
        n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, sig TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '')`);
      await tx.execute(`CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
        id UNINDEXED, title, plaintext, tokenize = 'unicode61 remove_diacritics 2')`);
      // No INSERT OR IGNORE: inside a trigger the REPLACE from outside wins, and the stored text would be lost
      for (const t of ['ai', 'au', 'ad']) await tx.execute(`DROP TRIGGER IF EXISTS pages_fts_${t}`);
      await tx.execute(`CREATE TRIGGER pages_fts_ai AFTER INSERT ON ps_data__pages BEGIN
        INSERT INTO page_text(id) SELECT NEW.id WHERE NOT EXISTS (SELECT 1 FROM page_text WHERE id = NEW.id);
        DELETE FROM pages_fts WHERE rowid = ${row('NEW')};
        INSERT INTO pages_fts(rowid, id, title, plaintext) SELECT n, id, ${title('NEW')}, body FROM page_text WHERE id = NEW.id;
      END`);
      await tx.execute(`CREATE TRIGGER pages_fts_au AFTER UPDATE ON ps_data__pages WHEN ${title('OLD')} IS NOT ${title('NEW')} BEGIN
        UPDATE pages_fts SET title = ${title('NEW')} WHERE rowid = ${row('NEW')};
      END`);
      await tx.execute(`CREATE TRIGGER pages_fts_ad AFTER DELETE ON ps_data__pages BEGIN
        DELETE FROM pages_fts WHERE rowid = ${row('OLD')};
      END`);
      // Clean up after deleted pages and rebuild the index if it doesn't match any more
      await tx.execute('DELETE FROM page_text WHERE id NOT IN (SELECT id FROM ps_data__pages)');
      const off = await tx.getOptional(
        `SELECT 1 FROM ps_data__pages p LEFT JOIN page_text t ON t.id = p.id LEFT JOIN pages_fts f ON f.rowid = t.n
         WHERE f.id IS NOT p.id OR f.title IS NOT ${title('p')}
         UNION ALL SELECT 1 WHERE (SELECT count(*) FROM pages_fts) <> (SELECT count(*) FROM ps_data__pages) LIMIT 1`
      );
      if (off) {
        await tx.execute('DELETE FROM pages_fts');
        await tx.execute('INSERT INTO page_text(id) SELECT id FROM ps_data__pages WHERE id NOT IN (SELECT id FROM page_text)');
        await tx.execute(
          `INSERT INTO pages_fts(rowid, id, title, plaintext)
           SELECT t.n, t.id, ${title('p')}, t.body FROM ps_data__pages p JOIN page_text t ON t.id = p.id`
        );
      }
    });
    ftsAvailable = true;
  } catch (e) {
    console.warn('FTS5 nicht verfügbar, Suche fällt auf Titel-LIKE zurück', e);
    ftsAvailable = false;
  }
}

/** For signing out: removes everything local, including the text of the search. */
export async function clearLocal() {
  await db.disconnectAndClear();
  if (ftsAvailable) await db.execute('DELETE FROM page_text').catch((e) => console.warn('Suchtext leeren', e));
}

let ready: Promise<void> | null = null;
export function initDb() {
  ready ??= (async () => {
    await db.init();
    await setupFts();
  })();
  return ready;
}

const opened = Date.now();

/** Runs f as soon as this device has caught up with the server, since Kauz was opened or since the given time. Returns a function that calls it off. */
export function whenUpToDate(f: () => void, since = opened) {
  const upToDate = () => (db.currentStatus.lastSyncedAt?.getTime() ?? 0) >= since;
  if (upToDate()) {
    f();
    return () => {};
  }
  const off = db.registerListener({
    statusChanged: () => {
      if (!upToDate()) return;
      off();
      f();
    }
  });
  return off;
}

/** Interne Zeilen-IDs (Yjs-Updates, Mitgliedschaften), die nie in einer Adresse stehen. */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Fallback für ältere WebViews
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const now = () => new Date().toISOString();
