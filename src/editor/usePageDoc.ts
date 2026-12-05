import { useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { db } from '../lib/db';
import { fromBase64, saveUpdate } from '../lib/pages';

const REMOTE = Symbol('remote');
const FLUSH_MS = 400;

export type Props = { pageId: string; workspaceId: string; userId: string; readOnly?: boolean };

/** Lädt das Yjs-Dokument einer Seite aus `page_updates` und hält es live synchron. */
export function usePageDoc({ pageId, workspaceId, userId }: Props) {
  const ydoc = useMemo(() => new Y.Doc(), [pageId]);
  const [loaded, setLoaded] = useState(false);

  // Eingehende Updates (lokal gespeicherte und vom Server) anwenden.
  useEffect(() => {
    setLoaded(false);
    const applied = new Set<string>();
    const abort = new AbortController();
    db.watch(
      'SELECT id, data FROM page_updates WHERE page_id = ?',
      [pageId],
      {
        onResult: (res) => {
          const rows = (res.rows?._array ?? []) as { id: string; data: string }[];
          for (const r of rows) {
            if (applied.has(r.id)) continue;
            applied.add(r.id);
            Y.applyUpdate(ydoc, fromBase64(r.data), REMOTE);
          }
          setLoaded(true);
        },
        onError: (e) => console.error('watch page_updates', e)
      },
      { signal: abort.signal }
    );
    return () => abort.abort();
  }, [pageId, ydoc]);

  // Lokale Änderungen sammeln und gebündelt speichern (nicht jeden Tastendruck einzeln).
  useEffect(() => {
    let pending: Uint8Array[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      if (!pending.length) return;
      const merged = Y.mergeUpdates(pending);
      pending = [];
      saveUpdate(pageId, workspaceId, userId, merged).catch((e) =>
        console.error('Speichern fehlgeschlagen', e)
      );
    };

    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      pending.push(update);
      timer ??= setTimeout(flush, FLUSH_MS);
    };

    ydoc.on('update', onUpdate);
    return () => {
      ydoc.off('update', onUpdate);
      if (timer) clearTimeout(timer);
      flush(); // Beim Seitenwechsel nichts verlieren
    };
  }, [ydoc, pageId, workspaceId, userId]);

  useEffect(() => () => ydoc.destroy(), [ydoc]);

  return { ydoc, loaded };
}

