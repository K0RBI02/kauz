import { column, Schema, Table } from '@powersync/common';
import { PowerSyncTauriDatabase } from '@powersync/tauri-plugin';
import { appDataDir } from '@tauri-apps/api/path';

// Spiegelt backend/supabase.sql. `id` legt PowerSync selbst an.
const workspaces = new Table({
  name: column.text,
  owner_id: column.text,
  created_at: column.text
});

const workspace_members = new Table(
  {
    workspace_id: column.text,
    user_id: column.text,
    role: column.text,
    created_at: column.text
  },
  { indexes: { by_user: ['user_id'] } }
);

const notes = new Table(
  {
    workspace_id: column.text,
    title: column.text,
    plaintext: column.text,
    created_by: column.text,
    created_at: column.text,
    updated_at: column.text
  },
  { indexes: { by_workspace: ['workspace_id'] } }
);

const note_updates = new Table(
  {
    note_id: column.text,
    workspace_id: column.text,
    data: column.text, // Yjs-Update, base64
    created_by: column.text,
    created_at: column.text
  },
  { indexes: { by_note: ['note_id'] } }
);

export const AppSchema = new Schema({ workspaces, workspace_members, notes, note_updates });
export type Database = (typeof AppSchema)['types'];
export type NoteRecord = Database['notes'];

export const db = new PowerSyncTauriDatabase({
  schema: AppSchema,
  database: { dbFilename: 'kladde.db', dbLocationAsync: appDataDir }
});

export let ftsAvailable = false;

/**
 * Lokale Volltextsuche (FTS5). Die Tabelle wird nicht gesynct, sondern per Trigger aus der
 * internen PowerSync-Tabelle `ps_data__notes` gefüllt – damit landen lokale und vom Server
 * kommende Änderungen gleichermaßen im Index.
 */
async function setupFts() {
  try {
    await db.execute(`CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      id UNINDEXED, title, plaintext, tokenize = 'unicode61 remove_diacritics 2')`);
    const col = (src: string, name: string) => `json_extract(${src}.data, '$.${name}')`;
    await db.execute(`CREATE TRIGGER IF NOT EXISTS notes_fts_ai AFTER INSERT ON ps_data__notes BEGIN
      INSERT INTO notes_fts(id, title, plaintext) VALUES (NEW.id, ${col('NEW', 'title')}, ${col('NEW', 'plaintext')});
    END`);
    // Beim Update nur den Titel übernehmen – den Text pflegt der Indexer aus den Yjs-Updates.
    await db.execute('DROP TRIGGER IF EXISTS notes_fts_au');
    await db.execute(`CREATE TRIGGER notes_fts_au AFTER UPDATE ON ps_data__notes BEGIN
      UPDATE notes_fts SET title = ${col('NEW', 'title')} WHERE id = NEW.id;
    END`);
    await db.execute(`CREATE TRIGGER IF NOT EXISTS notes_fts_ad AFTER DELETE ON ps_data__notes BEGIN
      DELETE FROM notes_fts WHERE id = OLD.id;
    END`);
    // Index einmal komplett neu aufbauen (billig bei Prototyp-Datenmengen, heilt Abweichungen).
    await db.writeTransaction(async (tx) => {
      await tx.execute('DELETE FROM notes_fts');
      await tx.execute(
        `INSERT INTO notes_fts(id, title, plaintext)
         SELECT id, ${col('ps_data__notes', 'title')}, ${col('ps_data__notes', 'plaintext')} FROM ps_data__notes`
      );
    });
    ftsAvailable = true;
  } catch (e) {
    console.warn('FTS5 nicht verfügbar, Suche fällt auf LIKE zurück', e);
    ftsAvailable = false;
  }
}

let ready: Promise<void> | null = null;
export function initDb() {
  ready ??= (async () => {
    await db.init();
    await setupFts();
  })();
  return ready;
}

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
