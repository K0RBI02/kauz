import * as Y from 'yjs';
import { db, ftsAvailable } from './db';
import { fromBase64 } from './pages';

/**
 * Hält den Suchindex aktuell – auch für Änderungen, die von anderen Geräten kommen.
 *
 * Der Klartext wird lokal aus den Yjs-Updates jeder Seite berechnet. So ist er auch nach
 * einem Offline-Merge vollständig, egal welches Gerät zuletzt getippt hat.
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

/** Vorschautext einer Seite: nur Fließtext, ohne Überschriften, auf eine Zeile gebracht. */
export function previewFromUpdates(updates: string[], max = 400): string {
  const doc = new Y.Doc();
  try {
    for (const u of updates) Y.applyUpdate(doc, fromBase64(u));
    const out: string[] = [];
    let len = 0;
    const walk = (n: Y.XmlFragment | Y.XmlElement) => {
      for (const c of n.toArray()) {
        if (len > max) return;
        if (c instanceof Y.XmlText) continue;
        const el = c as Y.XmlElement;
        if (el.nodeName === 'heading') continue;
        if (el.nodeName === 'paragraph' || el.nodeName === 'line') {
          const t = textOf(el).replace(/\s+/g, ' ').trim();
          if (t) {
            out.push(t);
            len += t.length + 1;
          }
        } else walk(el);
      }
    };
    walk(doc.getXmlFragment('default'));
    return out.join(' ').slice(0, max);
  } finally {
    doc.destroy();
  }
}

let started = false;

export function startIndexer() {
  if (started || !ftsAvailable) return;
  started = true;

  // Fingerabdruck pro Seite: Anzahl + neuestes Update. Ändert er sich, wird neu indexiert.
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
          'SELECT data FROM page_updates WHERE page_id = ?',
          [r.id]
        );
        const text = plaintextFromUpdates(updates.map((u) => u.data));
        await db.execute('UPDATE pages_fts SET plaintext = ? WHERE id = ?', [text, r.id]);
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
               FROM pages n LEFT JOIN page_updates u ON u.page_id = n.id
               GROUP BY n.id`;
  const queryAll = () => db.getAll<{ id: string; c: number; m: string | null }>(SQL);

  // Erst indexieren, wenn eine Weile nichts mehr geschrieben wurde: sonst läuft das bei jedem
  // Speichern (alle paar hundert Millisekunden beim Tippen) und bremst das Schreiben aus
  let wait: ReturnType<typeof setTimeout> | undefined;
  let first = true;
  db.watch(SQL, [], {
    onResult: (res) => {
      const rows = (res.rows?._array ?? []) as { id: string; c: number; m: string | null }[];
      clearTimeout(wait);
      wait = setTimeout(() => run(rows), first ? 1500 : 15000);
      first = false;
    },
    onError: (e) => console.warn('Indexer watch', e)
  });
}
