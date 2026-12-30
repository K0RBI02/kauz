import { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { db } from '../lib/db';
import { compactPage, fromBase64, saveUpdate } from '../lib/pages';
import { LIVE, useLive } from './live';
import { agentCursor, stopsOf, type Stop } from './agentCursor';
import { agentOf, AGENTS, type Agent } from '../lib/agents';
import { configMissing } from '../lib/sync';

const REMOTE = Symbol('remote');
const FLUSH_MS = 400;

export type Props = { pageId: string; workspaceId: string; userId: string; userName?: string; readOnly?: boolean };

/** Lädt das Yjs-Dokument einer Seite aus `page_updates` und hält es live synchron. */
export function usePageDoc({ pageId, workspaceId, userId, userName }: Props) {
  const ydoc = useMemo(() => new Y.Doc(), [pageId]);
  const [loaded, setLoaded] = useState(false);
  // schon im Dokument enthaltene Updates (geladen oder selbst gespeichert) – nicht noch einmal laden
  const applied = useMemo(() => new Set<string>(), [ydoc]);
  const agent = useRef<{ show: (who: Agent, stops: Stop[]) => void } | null>(null);

  // Eingehende Updates (lokal gespeicherte und vom Server) anwenden.
  useEffect(() => {
    setLoaded(false);
    const abort = new AbortController();
    // Nur die IDs beobachten und nur neue Updates nachladen. Vorher kamen bei jedem Speichern
    // alle Updates der Seite samt Inhalt zurück – bei großen Dokumenten der Grund fürs Ruckeln.
    let busy = Promise.resolve();
    let open = false;
    db.watch(
      'SELECT id FROM page_updates WHERE page_id = ?',
      [pageId],
      {
        onResult: (res) => {
          const ids = ((res.rows?._array ?? []) as { id: string }[]).map((r) => r.id).filter((id) => !applied.has(id));
          busy = busy.then(async () => {
            const fresh = ids.filter((id) => !applied.has(id));
            for (let i = 0; i < fresh.length; i += 200) {
              const part = fresh.slice(i, i + 200);
              const rows = await db.getAll<{ id: string; data: string; created_by: string | null }>(
                `SELECT id, data, created_by FROM page_updates WHERE id IN (${part.map(() => '?').join(',')})`,
                part
              );
              for (const r of rows) {
                if (applied.has(r.id)) continue;
                applied.add(r.id);
                if (abort.signal.aborted) return;
                const data = fromBase64(r.data);
                Y.applyUpdate(ydoc, data, REMOTE);
                const who = agentOf(r.created_by);
                if (open && who) agent.current?.show(who, stopsOf(ydoc, data));
              }
            }
            open = true;
            if (!abort.signal.aborted) setLoaded(true);
          });
        },
        onError: (e) => console.error('watch page_updates', e)
      },
      { signal: abort.signal }
    );
    return () => abort.abort();
  }, [pageId, ydoc, applied]);

  // Lokale Änderungen sammeln und gebündelt speichern (nicht jeden Tastendruck einzeln).
  useEffect(() => {
    let pending: Uint8Array[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      if (!pending.length) return;
      const merged = Y.mergeUpdates(pending);
      pending = [];
      saveUpdate(pageId, workspaceId, userId, merged, (id) => applied.add(id)).catch((e) => console.error('Speichern fehlgeschlagen', e));
    };

    const onUpdate = (update: Uint8Array, origin: unknown) => {
      // Vom Server geladen oder live von anderen: nicht noch einmal speichern
      if (origin === REMOTE || origin === LIVE) return;
      pending.push(update);
      timer ??= setTimeout(flush, FLUSH_MS);
    };

    ydoc.on('update', onUpdate);
    // Eigene Updates regelmäßig zu einem zusammenführen, damit die Seite nicht aus Tausenden
    // kleiner Stücke besteht (langsames Öffnen, viel Arbeit beim Speichern und Suchen)
    const tidy = async () => {
      const r = await db.getOptional<{ c: number; n: number }>(
        'SELECT count(*) AS c, sum(length(data)) AS n FROM page_updates WHERE page_id = ? AND (created_by = ? OR created_by IS NULL)',
        [pageId, userId]
      );
      if (!r?.c) return;
      // Also when a few rows are much bigger than what is really in the page (base64 adds a third)
      const clean = (Y.encodeStateAsUpdate(ydoc).length * 4) / 3;
      if (r.c > 40 || r.n > clean * 3 + 60_000) await compactPage(pageId, userId, (id) => applied.add(id));
    };
    const run = () => tidy().catch((e) => console.warn('Zusammenführen', e));
    const first = setTimeout(run, 5000);
    const every = setInterval(run, 120000);
    return () => {
      ydoc.off('update', onUpdate);
      clearTimeout(first);
      clearInterval(every);
      if (timer) clearTimeout(timer);
      flush(); // Beim Seitenwechsel nichts verlieren
    };
  }, [ydoc, pageId, workspaceId, userId, applied]);

  // Live-Kanal erst, wenn der Stand geladen ist (sonst schickt "hello" einen leeren Stand)
  const awareness = useLive(pageId, ydoc, { id: userId, name: userName ?? '' }, loaded && !configMissing);

  useEffect(() => {
    const all = new Map(AGENTS.map((a) => [a, agentCursor(awareness, a)]));
    agent.current = { show: (who, stops) => all.get(who)?.show(stops) };
    return () => {
      agent.current = null;
      all.forEach((c) => c.stop());
    };
  }, [awareness]);

  useEffect(() => () => ydoc.destroy(), [ydoc]);

  return { ydoc, loaded, awareness };
}

