import * as Y from 'yjs';
import { db, ftsAvailable, now, uuid } from './db';
import { nid } from './ids';

export type PageKind = 'doc' | 'proto';

// ── Workspace ──────────────────────────────────────────────────────────────

/**
 * Liefert den Workspace des Nutzers und legt beim allerersten Login einen an
 * (mit einem Ordner „Privat“). Vorher wird auf den ersten Sync gewartet, sonst würde
 * jedes neue Gerät einen eigenen Workspace erzeugen.
 */
export async function ensureWorkspace(userId: string): Promise<string> {
  await db.waitForFirstSync();
  const existing = await db.getOptional<{ workspace_id: string }>(
    'SELECT workspace_id FROM workspace_members WHERE user_id = ? ORDER BY created_at LIMIT 1',
    [userId]
  );
  if (existing) return existing.workspace_id;

  const ws = uuid();
  const folder = await newId('folders');
  const t = now();
  await db.writeTransaction(async (tx) => {
    await tx.execute('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)', [
      ws,
      'Meine Notizen',
      userId,
      t
    ]);
    await tx.execute(
      'INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)',
      [uuid(), ws, userId, 'owner', t]
    );
    await tx.execute(
      'INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)',
      [folder, ws, 'Privat', userId, t]
    );
  });
  return ws;
}

/** Neue 16-stellige ID, die in der Tabelle lokal noch frei ist. */
async function newId(table: 'pages' | 'folders' | 'tasks') {
  return nid(async (id) => !!(await db.getOptional(`SELECT 1 FROM ${table} WHERE id = ?`, [id])));
}

// ── Ordner ─────────────────────────────────────────────────────────────────

export async function createFolder(workspaceId: string, userId: string, name: string, team: boolean) {
  const id = await newId('folders');
  const max = await db.get<{ p: number | null }>('SELECT max(pos) AS p FROM folders WHERE workspace_id = ?', [
    workspaceId
  ]);
  await db.execute(
    'INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, workspaceId, name, team ? 1 : 0, (max.p ?? -1) + 1, userId, now()]
  );
  return id;
}

export async function renameFolder(id: string, name: string) {
  await db.execute('UPDATE folders SET name = ? WHERE id = ?', [name, id]);
}

/** Ordner löschen: Die Seiten darin bleiben erhalten und landen ohne Ordner auf der Startseite. */
export async function deleteFolder(id: string) {
  await db.writeTransaction(async (tx) => {
    await tx.execute('UPDATE pages SET folder_id = NULL WHERE folder_id = ?', [id]);
    await tx.execute('DELETE FROM folders WHERE id = ?', [id]);
  });
}

// ── Seiten ─────────────────────────────────────────────────────────────────

export async function createPage(
  workspaceId: string,
  userId: string,
  kind: PageKind,
  opts: { folderId?: string | null; title?: string; fromPageId?: string | null } = {}
) {
  const id = await newId('pages');
  const t = now();
  await db.execute(
    `INSERT INTO pages (id, workspace_id, folder_id, kind, title, owner_id, from_page_id, deadline_done,
                        created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
      id,
      workspaceId,
      opts.folderId ?? null,
      kind,
      opts.title ?? (kind === 'proto' ? 'Neues Protokoll' : 'Neues Dokument'),
      userId,
      opts.fromPageId ?? null,
      userId,
      t,
      t
    ]
  );
  return id;
}

export async function renamePage(id: string, title: string) {
  await db.execute('UPDATE pages SET title = ?, updated_at = ? WHERE id = ?', [title, now(), id]);
}

export async function movePage(id: string, folderId: string | null) {
  await db.execute('UPDATE pages SET folder_id = ? WHERE id = ?', [folderId, id]);
}

export async function setDeadline(id: string, deadline: string | null, done = false) {
  await db.execute('UPDATE pages SET deadline = ?, deadline_done = ? WHERE id = ?', [deadline, done ? 1 : 0, id]);
}

/** Besprechung beenden: Das Protokoll ist danach nur noch lesbar. */
export async function endMeeting(id: string) {
  await db.execute('UPDATE pages SET ended_at = ? WHERE id = ?', [now(), id]);
}

/** In den Papierkorb. Endgültig gelöscht wird nur über `purgePage`. */
export async function trashPage(id: string) {
  await db.execute('UPDATE pages SET trash_at = ? WHERE id = ?', [now(), id]);
}

export async function restorePage(id: string) {
  await db.execute('UPDATE pages SET trash_at = NULL WHERE id = ?', [id]);
}

/** Endgültig löschen – nur für Seiten, die schon im Papierkorb liegen. */
export async function purgePage(id: string) {
  await db.writeTransaction(async (tx) => {
    const row = await tx.getOptional<{ trash_at: string | null }>('SELECT trash_at FROM pages WHERE id = ?', [id]);
    if (!row?.trash_at) throw new Error('Seite liegt nicht im Papierkorb');
    await tx.execute('DELETE FROM tasks WHERE page_id = ?', [id]);
    await tx.execute('DELETE FROM page_updates WHERE page_id = ?', [id]);
    await tx.execute('DELETE FROM pages WHERE id = ?', [id]);
  });
}

/** Papierkorb leeren; mit `olderThanDays` nur Seiten, die schon so lange drin liegen. */
export async function emptyTrash(workspaceId: string, olderThanDays?: number) {
  const cutoff = olderThanDays === undefined ? now() : new Date(Date.now() - olderThanDays * 864e5).toISOString();
  const rows = await db.getAll<{ id: string }>(
    'SELECT id FROM pages WHERE workspace_id = ? AND trash_at IS NOT NULL AND trash_at <= ?',
    [workspaceId, cutoff]
  );
  for (const r of rows) await purgePage(r.id);
  return rows.length;
}

// ── Suche ──────────────────────────────────────────────────────────────────

export type SearchHit = { id: string; kind: PageKind; title: string; snippet: string };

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
      `SELECT p.id, p.kind, p.title, snippet(pages_fts, 2, '[', ']', '…', 10) AS snippet
       FROM pages_fts JOIN pages p ON p.id = pages_fts.id
       WHERE pages_fts MATCH ? AND p.trash_at IS NULL ORDER BY rank LIMIT 50`,
      [ftsQuery(q)]
    );
  }
  return db.getAll<SearchHit>(
    `SELECT id, kind, title, '' AS snippet FROM pages
     WHERE title LIKE ? AND trash_at IS NULL LIMIT 50`,
    [`%${q}%`]
  );
}

// ── Aufgaben ───────────────────────────────────────────────────────────────

export type TaskItem = { id: string; text: string; done: boolean };

/**
 * Gleicht die Aufgaben-Tabelle mit den Checklisten-Punkten eines Protokolls ab.
 * Die ID eines Punkts ist seine 16-stellige ID im Dokument.
 */
export async function syncTasks(pageId: string, workspaceId: string, userId: string, items: TaskItem[]) {
  const rows = await db.getAll<{ id: string; text: string; done: number }>(
    'SELECT id, text, done FROM tasks WHERE page_id = ?',
    [pageId]
  );
  const have = new Map(rows.map((r) => [r.id, r]));
  const keep = new Set(items.map((i) => i.id));
  const t = now();
  const changes = items.filter((i) => {
    const r = have.get(i.id);
    return !r || r.text !== i.text || !!r.done !== i.done;
  });
  const gone = rows.filter((r) => !keep.has(r.id));
  if (!changes.length && !gone.length) return;
  await db.writeTransaction(async (tx) => {
    for (const i of changes) {
      if (have.has(i.id)) {
        await tx.execute('UPDATE tasks SET text = ?, done = ?, updated_at = ? WHERE id = ?', [
          i.text,
          i.done ? 1 : 0,
          t,
          i.id
        ]);
      } else {
        await tx.execute(
          `INSERT INTO tasks (id, page_id, workspace_id, text, done, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [i.id, pageId, workspaceId, i.text, i.done ? 1 : 0, userId, t, t]
        );
      }
    }
    for (const r of gone) await tx.execute('DELETE FROM tasks WHERE id = ?', [r.id]);
  });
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

/** Speichert ein lokales Yjs-Update und schiebt „zuletzt bearbeitet“ nach vorn. */
export async function saveUpdate(pageId: string, workspaceId: string, userId: string, update: Uint8Array) {
  const id = uuid();
  const t = now();
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO page_updates (id, page_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, pageId, workspaceId, toBase64(update), userId, t]
    );
    await tx.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [t, pageId]);
  });
  return id;
}

/**
 * Führt alle Updates einer Seite zu einem zusammen. Sicher bei parallelen Geräten:
 * gelöscht werden nur die Zeilen, die im neuen Update enthalten sind.
 */
export async function compactPage(pageId: string, workspaceId: string, userId: string) {
  const rows = await db.getAll<{ id: string; data: string }>(
    'SELECT id, data FROM page_updates WHERE page_id = ?',
    [pageId]
  );
  if (rows.length < 2) return 0;
  const merged = Y.mergeUpdates(rows.map((r) => fromBase64(r.data)));
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO page_updates (id, page_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [uuid(), pageId, workspaceId, toBase64(merged), userId, now()]
    );
    for (const r of rows) await tx.execute('DELETE FROM page_updates WHERE id = ?', [r.id]);
  });
  return rows.length;
}
