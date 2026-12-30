// System-Mitteilungen für Neues im Eingang: Erwähnungen, Anmelde-Anfragen, Team-Einladungen.
import { useEffect, useRef } from 'react';
import { ensureNotify, notify } from '../lib/system';
import { useInboxData } from './inbox';
import { useRequests } from './requests';

const KEY = 'kauz.notified';

export function useNotifier(userId: string, name: string) {
  const { mentions } = useInboxData(userId, name);
  const { items } = useRequests(userId);
  const first = useRef(true);

  // Beim ersten Start einmal um Erlaubnis fragen (Android 13+, Windows/Linux meist ohne Rückfrage)
  useEffect(() => {
    if (localStorage.getItem('kauz.notifyAsked')) return;
    localStorage.setItem('kauz.notifyAsked', '1');
    ensureNotify(true);
  }, []);

  useEffect(() => {
    let seen: string[] = [];
    try {
      seen = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    } catch {
      /* neu anfangen */
    }
    const known = new Set(seen);
    const fresh: [string, string, string][] = [];
    for (const m of mentions)
      if (!known.has('m' + m.id)) fresh.push(['m' + m.id, `${m.author_name || 'Jemand'} hat dich erwähnt`, `${m.title}: ${m.body.slice(0, 140)}`]);
    for (const r of items) {
      // Whoever connects Claude is in Kauz at that moment
      if (known.has(r.key) || r.type === 'agent') continue;
      if (r.type === 'login') fresh.push([r.key, 'Anmeldung bestätigen', `Auf ${r.req.device || 'einem neuen Gerät'} meldet sich jemand an. Warst du das?`]);
      else if (r.type === 'notice') fresh.push([r.key, r.note.group, `${r.note.who || 'Jemand'} aus der Administration ist jetzt in der Gruppe.`]);
      else fresh.push([r.key, 'Team-Einladung', `${r.inv.inviter || 'Jemand'} lädt dich ins Team „${r.inv.team}“ ein.`]);
    }
    if (!fresh.length) return;
    // Beim Start nicht alles Alte auf einmal melden
    if (!first.current || seen.length) fresh.slice(0, 3).forEach(([, t, b]) => notify(t, b));
    first.current = false;
    localStorage.setItem(KEY, JSON.stringify([...seen, ...fresh.map((f) => f[0])].slice(-300)));
  }, [mentions, items]);
}
