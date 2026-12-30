import { useEffect, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './sync';
import { hasTeamExtras } from './features';

/**
 * Wer aus meinen Teams ist gerade in der App, und auf welcher Seite?
 * Jedes Team hat einen privaten Präsenz-Kanal "team:<Arbeitsbereich-ID>"
 * (Regeln in Migration 012). Ohne die Migration wird kein Kanal geöffnet.
 *
 * Die Kanäle laufen einmal für die ganze App (useTeamPresence in App), damit ein
 * Seitenwechsel die Anwesenheit nicht kurz abreißen lässt.
 */
export type Online = { id: string; name: string; page: string | null };
type Meta = { name?: string; page?: string | null };

let online: Online[] = [];
let page: string | null = null;
let myName = '';
const subs = new Set<() => void>();
const chans = new Map<string, RealtimeChannel>();

function emit() {
  for (const f of subs) f();
}
function track() {
  for (const ch of chans.values()) ch.track({ name: myName || 'Jemand', page }).catch(() => {});
}

/** Aktuelle Seite melden (null = keine Seite offen). */
export function usePresencePage(pageId: string | null) {
  useEffect(() => {
    page = pageId;
    track();
    return () => {
      if (page === pageId) {
        page = null;
        track();
      }
    };
  }, [pageId]);
}

/** Wer ist online (ohne mich)? */
export function useOnline(): Online[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => online
  );
}

/** Einmal in der App: Kanäle für alle meine Teams öffnen. */
export function useTeamPresence(meId: string, name: string, teamIds: string[]) {
  myName = name;
  const key = teamIds.join(',');
  useEffect(() => {
    track();
  }, [name]);
  useEffect(() => {
    if (!key || !meId) return;
    let dead = false;
    const per = new Map<string, Online[]>();
    const recompute = () => {
      const m = new Map<string, Online>();
      for (const list of per.values()) for (const o of list) m.set(o.id, o);
      online = Array.from(m.values());
      emit();
    };
    hasTeamExtras().then((ok) => {
      if (!ok || dead) return;
      for (const ws of key.split(',')) {
        const ch = supabase.channel(`team:${ws}`, { config: { private: true, presence: { key: meId } } });
        ch.on('presence', { event: 'sync' }, () => {
          const list: Online[] = [];
          for (const [uid, metas] of Object.entries(ch.presenceState<Meta>())) {
            if (uid === meId) continue;
            const last = metas[metas.length - 1] ?? {};
            list.push({ id: uid, name: last.name || 'Jemand', page: last.page ?? null });
          }
          per.set(ws, list);
          recompute();
        });
        ch.subscribe((status) => {
          if (status === 'SUBSCRIBED') ch.track({ name: myName || 'Jemand', page }).catch(() => {});
        });
        chans.set(ws, ch);
      }
    });
    return () => {
      dead = true;
      for (const [ws, ch] of chans) {
        if (key.split(',').includes(ws)) {
          supabase.removeChannel(ch);
          chans.delete(ws);
        }
      }
      online = [];
      emit();
    };
  }, [key, meId]);
}

/** "Anna und Bert sind gerade drin", or "war" for those who have written a moment ago and are gone again. */
export function whoIsIn(names: string[], now: boolean): string {
  const first = names.map((n) => n.split(/\s/)[0]);
  if (!first.length) return '';
  const list = first.length > 1 ? `${first.slice(0, -1).join(', ')} und ${first.at(-1)}` : first[0];
  return `${list} ${now ? (first.length > 1 ? 'sind' : 'ist') : first.length > 1 ? 'waren' : 'war'} gerade drin`;
}
