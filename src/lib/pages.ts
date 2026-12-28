import { db, ftsAvailable, now, uuid } from './db';
import { nid } from './ids';
import { squash } from './squash';

export type PageKind = 'doc' | 'proto';

// ── Workspace ──────────────────────────────────────────────────────────────

/**
 * Liefert den Workspace des Nutzers und legt beim allerersten Login einen an
 * (mit einem Ordner „Privat“). Vorher wird auf den ersten Sync gewartet, sonst würde
 * jedes neue Gerät einen eigenen Workspace erzeugen.
 */
export async function ensureWorkspace(userId: string): Promise<string> {
  await db.waitForFirstSync();
  const existing = await db.getOptional<{ id: string }>(
    `SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE m.user_id = ? AND w.owner_id = ? AND coalesce(w.kind, 'personal') = 'personal'
     ORDER BY w.created_at LIMIT 1`,
    [userId, userId]
  );
  if (existing) {
    // Seiten ohne Ordner (ältere Versionen, alte Kladde-Notizen) in „Privat" einsortieren
    let f = await defaultFolder(existing.id);
    if (!f && (await foldersOnServer(existing.id))) {
      // Ordner gibt es schon, sie sind nur noch nicht hier angekommen: abwarten statt doppelt anlegen
      for (let i = 0; i < 40 && !f; i++) {
        await new Promise((r) => setTimeout(r, 500));
        f = await defaultFolder(existing.id);
      }
      if (!f) return existing.id;
    }
    if (!f) {
      // Arbeitsbereich aus der Kladde-Zeit hat noch keinen Ordner
      f = await newId('folders');
      await db.execute('INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)', [
        f,
        existing.id,
        'Privat',
        userId,
        now()
      ]);
    }
    if (f) await db.execute('UPDATE pages SET folder_id = ? WHERE workspace_id = ? AND folder_id IS NULL', [f, existing.id]);
    return existing.id;
  }

  // Noch nichts lokal: erst beim Server nachsehen. Ist der erste Abgleich zu früh fertig (z. B. weil die
  // Anmeldung gerade erst freigegeben wurde), entstünde sonst ein zweiter „Privat“-Bereich.
  const remote = await personalOnServer(userId);
  if (remote) {
    for (let i = 0; i < 40; i++) {
      const here = await db.getOptional<{ id: string }>('SELECT id FROM workspaces WHERE id = ?', [remote]);
      if (here) return ensureWorkspace(userId);
      await new Promise((r) => setTimeout(r, 500));
    }
    return remote;
  }

  const ws = uuid();
  const folder = await newId('folders');
  const t = now();
  // Name und E-Mail gleich mitgeben (der Server füllt sie sonst erst nach dem Sync)
  const me = await db.getOptional<{ name: string; email: string }>(
    "SELECT name, email FROM workspace_members WHERE user_id = ? AND coalesce(email, '') <> '' LIMIT 1",
    [userId]
  );
  await db.writeTransaction(async (tx) => {
    await tx.execute("INSERT INTO workspaces (id, name, owner_id, kind, created_at) VALUES (?, ?, ?, 'personal', ?)", [ws, 'Meine Notizen', userId, t]);
    await tx.execute('INSERT INTO workspace_members (id, workspace_id, user_id, role, name, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      uuid(),
      ws,
      userId,
      'owner',
      me?.name ?? '',
      me?.email ?? '',
      t
    ]);
    await tx.execute('INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)', [
      folder,
      ws,
      'Privat',
      userId,
      t
    ]);
  });
  return ws;
}

async function foldersOnServer(workspaceId: string): Promise<boolean> {
  try {
    const { supabase } = await import('./sync');
    const { data, error } = await supabase.from('folders').select('id').eq('workspace_id', workspaceId).limit(1);
    return !error && !!data && data.length > 0;
  } catch {
    return false;
  }
}

async function personalOnServer(userId: string): Promise<string | null> {
  try {
    const { supabase } = await import('./sync');
    const { data, error } = await supabase.from('workspaces').select('id, kind').eq('owner_id', userId).order('created_at').limit(10);
    if (error || !data) return null;
    const p = (data as { id: string; kind: string | null }[]).find((w) => (w.kind ?? 'personal') === 'personal');
    return p?.id ?? null;
  } catch {
    return null;
  }
}

/** Team anlegen: eigener Workspace, du bist owner, mit einem ersten Ordner. */
export async function createTeam(userId: string, name: string) {
  const ws = uuid();
  const folder = await newId('folders');
  const t = now();
  // Name und E-Mail gleich mitgeben (der Server füllt sie sonst erst nach dem Sync)
  const me = await db.getOptional<{ name: string; email: string }>(
    "SELECT name, email FROM workspace_members WHERE user_id = ? AND coalesce(email, '') <> '' LIMIT 1",
    [userId]
  );
  await db.writeTransaction(async (tx) => {
    await tx.execute("INSERT INTO workspaces (id, name, owner_id, kind, created_at) VALUES (?, ?, ?, 'team', ?)", [ws, name, userId, t]);
    await tx.execute("INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at, name, email) VALUES (?, ?, ?, 'owner', ?, ?, ?)", [
      uuid(),
      ws,
      userId,
      t,
      me?.name ?? '',
      me?.email ?? ''
    ]);
    await tx.execute('INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, 1, 0, ?, ?)', [
      folder,
      ws,
      name,
      userId,
      t
    ]);
  });
  return ws;
}

/** Neue 16-stellige ID, die in der Tabelle lokal noch frei ist. */
async function newId(table: 'pages' | 'folders' | 'tasks' | 'shares' | 'comments') {
  return nid(async (id) => !!(await db.getOptional(`SELECT 1 FROM ${table} WHERE id = ?`, [id])));
}

// ── Ordner ─────────────────────────────────────────────────────────────────

export async function createFolder(workspaceId: string, userId: string, name: string, team: boolean) {
  const id = await newId('folders');
  const max = await db.get<{ p: number | null }>('SELECT max(pos) AS p FROM folders WHERE workspace_id = ?', [workspaceId]);
  await db.execute('INSERT INTO folders (id, workspace_id, name, team, pos, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id,
    workspaceId,
    name,
    team ? 1 : 0,
    (max.p ?? -1) + 1,
    userId,
    now()
  ]);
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

/** Erster Ordner eines Arbeitsbereichs (im eigenen Bereich „Privat"). */
async function defaultFolder(workspaceId: string): Promise<string | null> {
  const f = await db.getOptional<{ id: string }>('SELECT id FROM folders WHERE workspace_id = ? ORDER BY pos, created_at LIMIT 1', [workspaceId]);
  return f?.id ?? null;
}

export async function createPage(
  workspaceId: string,
  userId: string,
  kind: PageKind,
  opts: { folderId?: string | null; title?: string; fromPageId?: string | null } = {}
) {
  const id = await newId('pages');
  const t = now();
  // Ohne Ordner landet die Seite im ersten Ordner des Arbeitsbereichs (bei dir: „Privat")
  opts = { ...opts, folderId: opts.folderId ?? (await defaultFolder(workspaceId)) };
  if (opts.folderId) {
    const f = await db.getOptional<{ workspace_id: string }>('SELECT workspace_id FROM folders WHERE id = ?', [opts.folderId]);
    if (f) workspaceId = f.workspace_id;
  }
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

/**
 * In einen Ordner verschieben. Liegt der Ordner in einem anderen Workspace (privat ↔ Team),
 * zieht die Seite mit allem Inhalt dorthin um. Ohne Ordner landet sie im privaten Workspace.
 */
export async function movePage(id: string, folderId: string | null, personalWorkspaceId: string) {
  const target = folderId ? (await db.get<{ workspace_id: string }>('SELECT workspace_id FROM folders WHERE id = ?', [folderId])).workspace_id : null;
  await db.writeTransaction(async (tx) => {
    const page = await tx.get<{ workspace_id: string }>('SELECT workspace_id FROM pages WHERE id = ?', [id]);
    const ws = target ?? (folderId === null ? ((await isTeam(tx, page.workspace_id)) ? personalWorkspaceId : page.workspace_id) : page.workspace_id);
    await tx.execute('UPDATE pages SET folder_id = ?, workspace_id = ? WHERE id = ?', [folderId, ws, id]);
    if (ws !== page.workspace_id) {
      for (const table of ['page_updates', 'tasks', 'shares', 'comments']) {
        await tx.execute(`UPDATE ${table} SET workspace_id = ? WHERE page_id = ?`, [ws, id]);
      }
    }
  });
}

async function isTeam(tx: { get: <T>(sql: string, p?: unknown[]) => Promise<T> }, ws: string) {
  const w = await tx.get<{ kind: string | null }>('SELECT kind FROM workspaces WHERE id = ?', [ws]);
  return w.kind === 'team';
}

/** Erstelldatum ändern (nur Inhaber*in). Die Uhrzeit bleibt erhalten. */
export async function setCreated(id: string, date: string, prev: string) {
  const t = new Date(prev);
  const [y, m, d] = date.split('-').map(Number);
  t.setFullYear(y, m - 1, d);
  await db.execute('UPDATE pages SET created_at = ? WHERE id = ?', [t.toISOString(), id]);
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
    await tx.execute('DELETE FROM shares WHERE page_id = ?', [id]);
    await tx.execute('DELETE FROM comments WHERE page_id = ?', [id]);
    await tx.execute('DELETE FROM page_updates WHERE page_id = ?', [id]);
    await tx.execute('DELETE FROM pages WHERE id = ?', [id]);
  });
}

/** Papierkorb leeren; mit `olderThanDays` nur Seiten, die schon so lange drin liegen. */
export async function emptyTrash(olderThanDays?: number) {
  const cutoff = olderThanDays === undefined ? now() : new Date(Date.now() - olderThanDays * 864e5).toISOString();
  const rows = await db.getAll<{ id: string }>('SELECT id FROM pages WHERE trash_at IS NOT NULL AND trash_at <= ?', [cutoff]);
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

export type TaskItem = { id: string; text: string; done: boolean; assignee?: string | null; due?: string | null };

/**
 * Gleicht die Aufgaben-Tabelle mit den Checklisten-Punkten eines Protokolls ab.
 * Die ID eines Punkts ist seine 16-stellige ID im Dokument.
 */
export async function syncTasks(pageId: string, workspaceId: string, userId: string, items: TaskItem[]) {
  // Nur echte Konten als Zuständige speichern; Gäste und „alle“ bleiben ohne
  const isUser = (a: string | null | undefined) => !!a && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a);
  // „alle“ als Chip: in der Aufgabe als „@alle“ vermerken, damit sie im Eingang aller landet
  items = items.map((i) => ({
    ...i,
    text: i.assignee === 'alle' && !/@alle\b/i.test(i.text) ? `@alle ${i.text}` : i.text,
    assignee: isUser(i.assignee) ? i.assignee : null
  }));
  const rows = await db.getAll<{ id: string; text: string; done: number; assignee_id: string | null; due: string | null }>(
    'SELECT id, text, done, assignee_id, due FROM tasks WHERE page_id = ?',
    [pageId]
  );
  const have = new Map(rows.map((r) => [r.id, r]));
  const keep = new Set(items.map((i) => i.id));
  const t = now();
  const changes = items.filter((i) => {
    const r = have.get(i.id);
    return (
      !r ||
      r.text !== i.text ||
      !!r.done !== i.done ||
      (r.assignee_id ?? null) !== (i.assignee ?? null) ||
      (i.due !== undefined && (r.due ?? null) !== (i.due ?? null))
    );
  });
  const gone = rows.filter((r) => !keep.has(r.id));
  if (!changes.length && !gone.length) return;
  await db.writeTransaction(async (tx) => {
    for (const i of changes) {
      if (have.has(i.id)) {
        await tx.execute('UPDATE tasks SET text = ?, done = ?, assignee_id = ?, due = coalesce(?, due), updated_at = ? WHERE id = ?', [
          i.text,
          i.done ? 1 : 0,
          i.assignee ?? null,
          i.due === undefined ? null : i.due,
          t,
          i.id
        ]);
        if (i.due === null) await tx.execute('UPDATE tasks SET due = NULL WHERE id = ?', [i.id]);
      } else {
        await tx.execute(
          `INSERT INTO tasks (id, page_id, workspace_id, text, done, assignee_id, due, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [i.id, pageId, workspaceId, i.text, i.done ? 1 : 0, i.assignee ?? null, i.due ?? null, userId, t, t]
        );
      }
    }
    for (const r of gone) await tx.execute('DELETE FROM tasks WHERE id = ?', [r.id]);
  });
}

/** Aufgabe im Eingang abhaken (auch ohne das Protokoll zu öffnen). */
export async function setTaskDone(id: string, done: boolean) {
  await db.execute('UPDATE tasks SET done = ?, updated_at = ? WHERE id = ?', [done ? 1 : 0, now(), id]);
}

// ── Teil-Links ─────────────────────────────────────────────────────────────

/** Ablauf „bis 0:00“: Mitternacht nach `days` Tagen bzw. nach dem gewählten Datum. */
export function expiryFor(mode: { days: number } | { date: string } | 'never'): string | null {
  if (mode === 'never') return null;
  if ('days' in mode) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + mode.days + 1);
    return d.toISOString();
  }
  const [y, m, day] = mode.date.split('-').map(Number);
  return new Date(y, m - 1, day + 1).toISOString(); // gültig bis zum Ende des gewählten Tags
}

export async function createShare(pageId: string, userId: string, exp: string | null, role: 'read' | 'comment' | 'edit' = 'read') {
  const page = await db.get<{ workspace_id: string }>('SELECT workspace_id FROM pages WHERE id = ?', [pageId]);
  const id = await newId('shares');
  await db.execute('INSERT INTO shares (id, page_id, workspace_id, role, exp, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id,
    pageId,
    page.workspace_id,
    role,
    exp,
    userId,
    now()
  ]);
  return id;
}

export async function updateShare(id: string, fields: { exp?: string | null; role?: string }) {
  if ('exp' in fields) await db.execute('UPDATE shares SET exp = ? WHERE id = ?', [fields.exp ?? null, id]);
  if (fields.role) await db.execute('UPDATE shares SET role = ? WHERE id = ?', [fields.role, id]);
}

/** Link abschalten: Die Teil-ID ist danach für immer verbraucht. */
export async function deleteShare(id: string) {
  await db.execute('DELETE FROM shares WHERE id = ?', [id]);
}

/** Link erneuern: alte Teil-ID löschen, neue anlegen (gleiche Einstellungen). */
export async function renewShare(id: string, userId: string) {
  const old = await db.get<{ page_id: string; exp: string | null; role: 'read' | 'comment' | 'edit' }>('SELECT page_id, exp, role FROM shares WHERE id = ?', [
    id
  ]);
  await deleteShare(id);
  return createShare(old.page_id, userId, old.exp, old.role);
}

// ── Kommentare ─────────────────────────────────────────────────────────────

export async function addComment(pageId: string, userId: string, authorName: string, body: string, anchor: string | null = null) {
  const page = await db.get<{ workspace_id: string }>('SELECT workspace_id FROM pages WHERE id = ?', [pageId]);
  const id = await newId('comments');
  await db.execute(
    `INSERT INTO comments (id, page_id, workspace_id, anchor, body, author_id, author_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, pageId, page.workspace_id, anchor, body, userId, authorName, now()]
  );
  return id;
}

export async function resolveComment(id: string, resolved: boolean) {
  await db.execute('UPDATE comments SET resolved_at = ? WHERE id = ?', [resolved ? now() : null, id]);
}

export async function deleteComment(id: string) {
  await db.execute('DELETE FROM comments WHERE id = ?', [id]);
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

/**
 * Speichert ein lokales Yjs-Update und schiebt „zuletzt bearbeitet“ nach vorn.
 * Mit Migration 012 wird zusätzlich vermerkt, wer an der Seite mitgearbeitet hat
 * (page_contributors). Das bleibt erhalten, auch wenn page_updates später
 * zusammengeführt werden.
 */
export async function saveUpdate(pageId: string, workspaceId: string, userId: string, update: Uint8Array, onId?: (id: string) => void) {
  const id = uuid();
  onId?.(id);
  const t = now();
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO page_updates (id, page_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, pageId, workspaceId, toBase64(update), userId, t]
    );
    await tx.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [t, pageId]);
  });
  noteContributor(pageId, workspaceId, userId, t).catch(() => {});
  return id;
}

/** Beteiligung höchstens alle zehn Minuten neu schreiben, sonst Upload bei jedem Tippen. */
async function noteContributor(pageId: string, workspaceId: string, userId: string, t: string) {
  const { hasTeamExtras } = await import('./features');
  if (!(await hasTeamExtras())) return;
  const cid = `${pageId}:${userId}`;
  const seen = await db.getOptional<{ last_at: string }>('SELECT last_at FROM page_contributors WHERE id = ?', [cid]);
  if (seen && Date.now() - new Date(seen.last_at.replace(' ', 'T')).getTime() < 10 * 60000) return;
  if (seen) await db.execute('UPDATE page_contributors SET last_at = ? WHERE id = ?', [t, cid]);
  else
    await db.execute('INSERT INTO page_contributors (id, page_id, workspace_id, user_id, last_at) VALUES (?, ?, ?, ?, ?)', [
      cid,
      pageId,
      workspaceId,
      userId,
      t
    ]);
}

/**
 * Merges the own updates of a page into one, without everything that was overwritten since. Safe with several devices:
 * only rows that are part of the new one get deleted. Other people's rows stay, they show who worked on the page.
 */
export async function compactPage(pageId: string, userId: string, onId?: (id: string) => void): Promise<number> {
  if (!(await mayCompact(pageId, userId))) return 0;
  const rows = await db.getAll<{ id: string; workspace_id: string; data: string; created_by: string | null }>(
    'SELECT id, workspace_id, data, created_by FROM page_updates WHERE page_id = ?',
    [pageId]
  );
  const isOwn = (r: { created_by: string | null }) => !r.created_by || r.created_by === userId;
  const own = rows.filter(isOwn);
  const bytes = (list: typeof rows) => list.map((r) => fromBase64(r.data));
  const merged = own.length ? squash(bytes(own), bytes(rows.filter((r) => !isOwn(r)))) : null;
  if (!merged) return 0;
  const nid = uuid();
  onId?.(nid);
  await db.writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO page_updates (id, page_id, workspace_id, data, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [nid, pageId, own[0].workspace_id, toBase64(merged), userId, now()]
    );
    for (const r of own) await tx.execute('DELETE FROM page_updates WHERE id = ?', [r.id]);
  });
  return own.length;
}

/**
 * On a page that is only shared with single people, a server before migration 014 refuses to delete rows. Every run
 * would leave another full copy behind.
 */
async function mayCompact(pageId: string, userId: string): Promise<boolean> {
  const inWorkspace = await db.getOptional(
    `SELECT 1 FROM pages p JOIN workspace_members m ON m.workspace_id = p.workspace_id
     WHERE p.id = ? AND m.user_id = ? AND m.role <> 'viewer'`,
    [pageId, userId]
  );
  if (inWorkspace) return true;
  const shared = await db.getOptional("SELECT 1 FROM page_members WHERE page_id = ? AND user_id = ? AND role = 'editor'", [pageId, userId]);
  if (!shared) return false;
  const { serverSchema } = await import('./features');
  return (await serverSchema()) >= 14;
}
