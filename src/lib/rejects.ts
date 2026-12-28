// Changes the server refused, for example because the page was deleted in the meantime. The uploader puts them into the
// local table `rejects`.
import * as Y from 'yjs';
import { db } from './db';
import { createPage, fromBase64, saveUpdate, type PageKind } from './pages';

export type Reject = {
  id: string;
  tbl: string;
  data: string | null;
  page_id: string | null;
  title: string | null;
  kind: string | null;
  status: number;
  message: string | null;
};

export const REJECTS_SQL = 'SELECT id, tbl, data, page_id, title, kind, status, message FROM rejects ORDER BY at';

export function reason(r: Pick<Reject, 'status' | 'message'>): string {
  if (r.status === 409 && /foreign key|not present/i.test(r.message ?? '')) return 'Die Seite gibt es nicht mehr.';
  if (r.status === 403) return 'Du darfst dort nicht mehr schreiben.';
  if (r.status === 413) return 'Die Änderung ist zu groß.';
  let m = r.message ?? '';
  try {
    m = JSON.parse(m).message ?? m;
  } catch {
    // not JSON
  }
  return m ? `Antwort vom Server: ${m.slice(0, 140)}` : `Antwort vom Server: ${r.status}`;
}

/** Saves refused text as a page of its own: the page as it was back then plus everything written since. */
export async function rescuePage(pageId: string, who: { userId: string; workspaceId: string }) {
  const rows = await db.getAll<{ data: string | null; snapshot: string | null; title: string | null; kind: string | null }>(
    "SELECT data, snapshot, title, kind FROM rejects WHERE page_id = ? AND tbl = 'page_updates' ORDER BY at",
    [pageId]
  );
  const now = await db.getAll<{ data: string }>('SELECT data FROM page_updates WHERE page_id = ?', [pageId]);
  const parts = [
    ...rows.flatMap((r) => [...(JSON.parse(r.snapshot ?? '[]') as string[]), (JSON.parse(r.data ?? '{}') as { data?: string }).data]),
    ...now.map((r) => r.data)
  ];
  const doc = new Y.Doc();
  try {
    for (const p of parts) if (p) Y.applyUpdate(doc, fromBase64(p));
    const kind: PageKind = rows.find((r) => r.kind)?.kind === 'proto' ? 'proto' : 'doc';
    const title = rows.find((r) => r.title)?.title || 'Ohne Titel';
    const id = await createPage(who.workspaceId, who.userId, kind, { title: `${title} (meine Fassung)` });
    await saveUpdate(id, who.workspaceId, who.userId, Y.encodeStateAsUpdate(doc));
    await dismiss(pageId);
    return { id, kind };
  } finally {
    doc.destroy();
  }
}

export async function dismiss(pageId: string | null) {
  await db.execute('DELETE FROM rejects WHERE page_id IS ?', [pageId]);
}
