// Tasks from checklists and minutes. What counts is the content of the page, the table is a copy of it for the inbox.
import * as Y from 'yjs';
import { db, now } from './db';
import { changePage, fromBase64 } from './pages';

export type TaskItem = { id: string; text: string; done: boolean; assignee?: string | null; due?: string | null };

/**
 * Gleicht die Aufgaben-Tabelle mit den Checklisten-Punkten eines Protokolls ab.
 * Die ID eines Punkts ist seine 16-stellige ID im Dokument.
 * Returns IDs that are used twice, here or on another page the item was copied from. These items need a new one.
 */
export async function syncTasks(pageId: string, workspaceId: string, userId: string, items: TaskItem[]): Promise<string[]> {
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
  const ids = items.map((i) => i.id);
  const added = ids.filter((id) => !have.has(id));
  const elsewhere = await db.getAll<{ id: string }>(`SELECT id FROM tasks WHERE page_id <> ? AND id IN (${added.map(() => '?').join(', ')})`, [
    pageId,
    ...added
  ]);
  const twice = new Set([...ids.filter((id, i) => ids.indexOf(id) !== i), ...elsewhere.map((r) => r.id)]);
  const keep = new Set(ids);
  const t = now();
  const changes = items.filter((i) => {
    if (twice.has(i.id)) return false;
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
  if (!changes.length && !gone.length) return [...twice];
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
  return [...twice];
}

/** The same as tasksOf, for a page that no editor has open. */
export function tasksIn(doc: Y.Doc): TaskItem[] {
  const walker = doc.getXmlFragment('default').createTreeWalker((n) => n instanceof Y.XmlElement && (n.nodeName === 'taskItem' || n.nodeName === 'line'));
  const text = (el: Y.XmlElement | undefined) =>
    (el?.toArray() ?? []).map((c) => (c instanceof Y.XmlText ? (c.toDelta() as { insert: string }[]).map((d) => d.insert).join('') : '')).join('').trim();
  return ([...walker] as unknown as Y.XmlElement[]).flatMap((n): TaskItem[] => {
    const at = (key: string) => (n.getAttribute(key) as string | undefined) ?? null;
    if (n.nodeName === 'line') return at('id') && at('kind') === 'task' ? [{ id: at('id')!, text: text(n), done: !!at('done'), assignee: at('assignee') }] : [];
    return at('cid') && (at('who') || at('due')) ? [{ id: at('cid')!, text: text(n.get(0) as Y.XmlElement), done: !!at('checked'), assignee: at('who'), due: at('due') }] : [];
  });
}

/** Brings the table in line with the content after a change that did not come from the editor. */
export async function refreshTasks(pageId: string, workspaceId: string, userId: string) {
  const rows = await db.getAll<{ data: string }>('SELECT data FROM page_updates WHERE page_id = ?', [pageId]);
  const doc = new Y.Doc();
  for (const r of rows) Y.applyUpdate(doc, fromBase64(r.data));
  await syncTasks(pageId, workspaceId, userId, tasksIn(doc));
  doc.destroy();
}

/** Item of a checklist or line of minutes that belongs to a task. */
function findItem(doc: Y.Doc, id: string): Y.XmlElement | undefined {
  const isItem = (n: unknown) => n instanceof Y.XmlElement && n.getAttribute(n.nodeName === 'line' ? 'id' : 'cid') === id;
  return [...doc.getXmlFragment('default').createTreeWalker(isItem)][0] as Y.XmlElement | undefined;
}

/** Aufgabe im Eingang abhaken. Also in the page itself, otherwise the next change there would bring it back. */
export async function finishTask(task: { id: string; page_id: string }, userId: string) {
  await changePage(task.page_id, userId, (doc) => {
    const item = findItem(doc, task.id);
    item?.setAttribute(item.nodeName === 'line' ? 'done' : 'checked', true as never);
  });
  await db.execute('UPDATE tasks SET done = 1, updated_at = ? WHERE id = ?', [now(), task.id]);
}
