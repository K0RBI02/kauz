import * as Y from 'yjs';
import { db, ftsAvailable, now, uuid } from './db';

// ── Workspace ──────────────────────────────────────────────────────────────

/**
 * Liefert den Workspace des Nutzers und legt beim allerersten Login einen an.
 * Vorher wird auf den ersten Sync gewartet, sonst würde jedes neue Gerät einen
 * eigenen Workspace erzeugen.
 */
export async function ensureWorkspace(userId: string): Promise<string> {
  await db.waitForFirstSync();
  const existing = await db.getOptional<{ workspace_id: string }>(
    'SELECT workspace_id FROM workspace_members WHERE user_id = ? ORDER BY created_at LIMIT 1',
    [userId]
  );
  if (existing) return existing.workspace_id;

  const ws = uuid();
  await db.writeTransaction(async (tx) => {
    await tx.execute('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)', [
      ws,
      'Meine Notizen',
      userId,
      now()
    ]);
    await tx.execute(
      'INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      [uuid(), ws, userId, 'owner', now()]
    );
  });
  return ws;
}

// ── Notizen ───────────────────────────────────────────────────────────────

export async function createNote(workspaceId: string, userId: string) {
  const id = uuid();
  const t = now();
  await db.execute(
    `INSERT INTO notes (id, workspace_id, title, plaintext, created_by, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, ?, ?)`,
    [id, workspaceId, 'Neue Notiz', userId, t, t]
  );
  return id;
}

export async function renameNote(id: string, title: string) {
  await db.execute('UPDATE notes SET title = ?, updated_at = ? WHERE id = ?', [title, now(), id]);
}

export async function deleteNote(id: string) {
  await db.writeTransaction(async (tx) => {
    await tx.execute('DELETE FROM note_updates WHERE note_id = ?', [id]);
    await tx.execute('DELETE FROM notes WHERE id = ?', [id]);
  });
}

export type SearchHit = { id: string; title: string; snippet: string };

/** "foo bar" → `"foo"* "bar"*` (Präfixsuche, Sonderzeichen entschärft). */
function ftsQuery(input: string) {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `"${w.replace(/"/g, '""')}"*`)
    .join(' ');
}

export async function search(input: string): Promise<SearchHit[]> {
  const q = input.trim();
  if (!q) return [];
  if (ftsAvailable) {
    return db.getAll<SearchHit>(
      `SELECT n.id, n.title, snippet(notes_fts, 2, '[', ']', '…', 10) AS snippet
       FROM notes_fts JOIN notes n ON n.id = notes_fts.id
       WHERE notes_fts MATCH ? ORDER BY rank LIMIT 50`,
      [ftsQuery(q)]
    );
  }
  return db.getAll<SearchHit>(
    `SELECT id, title, substr(plaintext, 1, 80) AS snippet FROM notes
     WHERE title LIKE ?1 OR plaintext LIKE ?1 LIMIT 50`,
    [`%${q}%`]
  );
}

// ── Yjs-Updates ───────────────────────────────────────────────────────────

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Speichert ein lokales Yjs-Update und den extrahierten Klartext für die Suche. */
export async function saveUpdate(
  noteId: string,
  workspaceId: string,
  userId: string,
  update: Uint8Array,
  plaintext: string | null
) {
  const id = uuid();
  const t = now();
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO note_updates (id, note_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, noteId, workspaceId, toBase64(update), userId, t]
    );
    if (plaintext === null) {
      await tx.execute('UPDATE notes SET updated_at = ? WHERE id = ?', [t, noteId]);
    } else {
      await tx.execute('UPDATE notes SET plaintext = ?, updated_at = ? WHERE id = ?', [plaintext, t, noteId]);
    }
  });
  return id;
}

/**
 * Führt alle Updates einer Notiz zu einem zusammen. Sicher bei parallelen Geräten:
 * gelöscht werden nur die Zeilen, die im neuen Update enthalten sind.
 */
export async function compactNote(noteId: string, workspaceId: string, userId: string) {
  const rows = await db.getAll<{ id: string; data: string }>(
    'SELECT id, data FROM note_updates WHERE note_id = ?',
    [noteId]
  );
  if (rows.length < 2) return 0;
  const merged = Y.mergeUpdates(rows.map((r) => fromBase64(r.data)));
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO note_updates (id, note_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [uuid(), noteId, workspaceId, toBase64(merged), userId, now()]
    );
    for (const r of rows) await tx.execute('DELETE FROM note_updates WHERE id = ?', [r.id]);
  });
  return rows.length;
}
