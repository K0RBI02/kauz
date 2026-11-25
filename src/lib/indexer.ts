import * as Y from 'yjs';
import { db, ftsAvailable } from './db';
import { fromBase64 } from './notes';

/**
 * Hält den Suchindex aktuell – auch für Änderungen, die von anderen Geräten kommen.
 *
 * Der Klartext wird lokal aus den Yjs-Updates jeder Notiz berechnet, statt der gesyncten
 * Spalte `notes.plaintext` zu vertrauen. Die stammt nur vom Gerät, das zuletzt getippt hat,
 * und ist nach einem Offline-Merge unvollständig.
 */

/** Text aus dem TipTap-Dokument (Collaboration speichert in der Fragment-"default"). */
function textOf(node: Y.XmlFragment | Y.XmlElement | Y.XmlText): string {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as { insert: unknown }[])
      .map((d) => (typeof d.insert === 'string' ? d.insert : ''))
      .join('');
  }
  return node
    .toArray()
    .map((child) => textOf(child as Y.XmlElement | Y.XmlText))
    .filter(Boolean)
    .join('\n');
}

export function plaintextFromUpdates(updates: string[]): string {
  const doc = new Y.Doc();
  try {
    for (const u of updates) Y.applyUpdate(doc, fromBase64(u));
    return textOf(doc.getXmlFragment('default'));
  } finally {
    doc.destroy();
  }
}

let started = false;

export function startIndexer() {
  if (started || !ftsAvailable) return;
  started = true;

  // Fingerabdruck pro Notiz: Anzahl + neuestes Update. Ändert er sich, wird neu indexiert.
  const seen = new Map<string, string>();
  let running = false;
  let again = false;

  const run = async (rows: { id: string; c: number; m: string | null }[]) => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      for (const r of rows) {
        const sig = `${r.c}|${r.m ?? ''}`;
        if (seen.get(r.id) === sig) continue;
        const updates = await db.getAll<{ data: string }>(
          'SELECT data FROM note_updates WHERE note_id = ?',
          [r.id]
        );
        const text = plaintextFromUpdates(updates.map((u) => u.data));
        await db.execute('UPDATE notes_fts SET plaintext = ? WHERE id = ?', [text, r.id]);
        seen.set(r.id, sig);
      }
    } catch (e) {
      console.warn('Indexer', e);
    } finally {
      running = false;
    }
    if (again) {
      again = false;
      run(await queryAll());
    }
  };

  const SQL = `SELECT n.id, count(u.id) AS c, max(u.created_at) AS m
               FROM notes n LEFT JOIN note_updates u ON u.note_id = n.id
               GROUP BY n.id`;
  const queryAll = () => db.getAll<{ id: string; c: number; m: string | null }>(SQL);

  db.watch(SQL, [], {
    onResult: (res) => run((res.rows?._array ?? []) as { id: string; c: number; m: string | null }[]),
    onError: (e) => console.warn('Indexer watch', e)
  });
}
