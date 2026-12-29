import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { fromBase64, toBase64 } from '../lib/pages';
import { supabase } from '../lib/sync';
import { tone } from '../ui/people';

/**
 * Live-Zusammenarbeit über Supabase Realtime (Broadcast, privater Kanal pro Seite).
 * Nur für das Tippen in Echtzeit und die Cursor der anderen. Gespeichert wird weiter
 * ausschließlich über den Offline-Sync (page_updates); was hier ankommt, wird nicht gespeichert.
 * Ohne Netz passiert hier einfach nichts.
 */
export const LIVE = Symbol('live');

const COLORS = ['#1F3B5C'];
/** Cursorfarbe = Schriftfarbe des Avatars dieser Person (gleiche Farbe wie überall sonst). */
export const colorFor = (id: string) => tone(id).fg;

// Wer ist gerade im selben Dokument (aus den Cursor-Daten), je Seite
export type Peer = { id: string; name: string; page: string | null };
const peers = new Map<string, Peer[]>();
const peerSubs = new Set<() => void>();
const NONE: Peer[] = [];

/** Andere Personen, die dieses Dokument gerade geöffnet haben. */
export function useDocPeers(pageId: string): Peer[] {
  return useSyncExternalStore(
    (f) => {
      peerSubs.add(f);
      return () => peerSubs.delete(f);
    },
    () => peers.get(pageId) ?? NONE
  );
}

export function useLive(pageId: string, ydoc: Y.Doc, me: { id: string; name: string }, enabled: boolean) {
  const awareness = useMemo(() => new Awareness(ydoc), [ydoc]);

  useEffect(() => {
    awareness.setLocalStateField('user', { name: me.name || 'Jemand', color: colorFor(me.id), id: me.id });
  }, [awareness, me.id, me.name]);

  useEffect(() => {
    const update = () => {
      const m = new Map<string, Peer>();
      awareness.getStates().forEach((st, client) => {
        const u = (st as { user?: { id?: string; name?: string } }).user;
        if (client === awareness.clientID || !u || u.id === me.id) return;
        const id = u.id || `c${client}`;
        m.set(id, { id, name: u.name || 'Jemand', page: pageId });
      });
      peers.set(pageId, Array.from(m.values()));
      for (const f of peerSubs) f();
    };
    awareness.on('change', update);
    update();
    return () => {
      awareness.off('change', update);
      peers.delete(pageId);
      for (const f of peerSubs) f();
    };
  }, [awareness, pageId, me.id]);

  useEffect(() => {
    if (!enabled) return;
    let channel: RealtimeChannel | null = supabase.channel(`page:${pageId}`, {
      config: { private: true, broadcast: { self: false } }
    });

    const onDoc = (update: Uint8Array, origin: unknown) => {
      if (origin === LIVE || !channel) return;
      channel.send({ type: 'broadcast', event: 'u', payload: { d: toBase64(update) } }).catch(() => {});
    };
    const onAw = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === LIVE || !channel) return;
      const changed = [...added, ...updated, ...removed];
      channel.send({ type: 'broadcast', event: 'a', payload: { d: toBase64(encodeAwarenessUpdate(awareness, changed)) } }).catch(() => {});
    };

    channel
      .on('broadcast', { event: 'u' }, ({ payload }) => Y.applyUpdate(ydoc, fromBase64(payload.d), LIVE))
      .on('broadcast', { event: 'a' }, ({ payload }) => applyAwarenessUpdate(awareness, fromBase64(payload.d), LIVE))
      .on('broadcast', { event: 'hello' }, () => {
        // Neu dazugekommen: eigenen Stand und Cursor schicken
        channel?.send({ type: 'broadcast', event: 'u', payload: { d: toBase64(Y.encodeStateAsUpdate(ydoc)) } }).catch(() => {});
        channel?.send({ type: 'broadcast', event: 'a', payload: { d: toBase64(encodeAwarenessUpdate(awareness, [ydoc.clientID])) } }).catch(() => {});
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') channel?.send({ type: 'broadcast', event: 'hello', payload: {} }).catch(() => {});
      });

    ydoc.on('update', onDoc);
    awareness.on('update', onAw);
    return () => {
      // Say goodbye while the channel still listens, otherwise the cursor stays with the others for half a minute
      removeAwarenessStates(awareness, [ydoc.clientID], 'leave');
      ydoc.off('update', onDoc);
      awareness.off('update', onAw);
      const c = channel;
      channel = null;
      if (c) supabase.removeChannel(c);
    };
  }, [pageId, ydoc, awareness, enabled]);

  useEffect(() => () => awareness.destroy(), [awareness]);
  return awareness;
}

/** Cursor der anderen anzeigen. Die Erweiterung erwartet ein Objekt mit `awareness`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function caretOf(ext: any, awareness: Awareness) {
  const user = (awareness.getLocalState()?.user as { name: string; color: string }) ?? { name: 'Jemand', color: COLORS[0] };
  return ext.configure({ provider: { awareness }, user });
}
