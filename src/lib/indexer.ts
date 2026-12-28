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

const CALM = 15_000; // pause after the last change before pages are read
const LATEST = 60_000; // reading waits no longer than this, even if someone types all the time

export function startIndexer() {
  if (started || !ftsAvailable) return;
  started = true;

  // Fingerabdruck pro Seite: Anzahl + neuestes Update. Ändert er sich, wird neu indexiert.
  // It is stored next to the text, so a restart doesn't read every page again.
  const STALE = `SELECT * FROM (
      SELECT p.id AS id, t.sig AS had,
             (SELECT count(*) || '|' || coalesce(max(u.created_at), '') FROM page_updates u WHERE u.page_id = p.id) AS sig
      FROM pages p JOIN page_text t ON t.id = p.id)
    WHERE sig <> had`;

  const read = async (id: string, sig: string) => {
    const updates = await db.getAll<{ data: string }>('SELECT data FROM page_updates WHERE page_id = ?', [id]);
    const text = plaintextFromUpdates(updates.map((u) => u.data));
    await db.writeTransaction(async (tx) => {
      const old = await tx.getOptional<{ body: string }>('SELECT body FROM page_text WHERE id = ?', [id]);
      await tx.execute('UPDATE page_text SET sig = ?, body = ? WHERE id = ?', [sig, text, id]);
      if (old && old.body !== text) await tx.execute('UPDATE pages_fts SET plaintext = ? WHERE rowid = (SELECT n FROM page_text WHERE id = ?)', [text, id]);
    });
  };

  let busy = false;
  const run = async () => {
    since = 0;
    if (busy) return plan();
    busy = true;
    try {
      for (const r of await db.getAll<{ id: string; sig: string }>(STALE)) {
        // One broken page must not hold up the others
        await read(r.id, r.sig).catch((e) => console.warn('Indexer', r.id, e));
      }
    } catch (e) {
      console.warn('Indexer', e);
    } finally {
      busy = false;
    }
  };

  // Erst indexieren, wenn eine Weile nichts mehr geschrieben wurde: sonst läuft das bei jedem
  // Speichern (alle paar hundert Millisekunden beim Tippen) und bremst das Schreiben aus
  let wait: ReturnType<typeof setTimeout> | undefined;
  let since = 0;
  const plan = (calm = CALM) => {
    const now = Date.now();
    since ||= now;
    clearTimeout(wait);
    wait = setTimeout(run, Math.max(0, Math.min(calm, since + LATEST - now)));
  };
  db.onChange({ onChange: () => plan() }, { tables: ['pages', 'page_updates'], throttleMs: 1000 });
  plan(1500);
}
