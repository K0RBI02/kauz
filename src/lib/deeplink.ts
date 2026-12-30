import { isTauri } from '@tauri-apps/api/core';
import { openConnectLink } from './agent';
import { openJoinLink } from './company';
import { openResetLink } from './reset';
import { queueAction } from './system';

/** kauz://d/<id>, kauz://p/<id>, kauz://f/<id> → Hash-Route der App. */
export function routeOf(url: string): string | null {
  const m = /^kauz:\/\/\/?(d|p|f)\/([a-z0-9]{16})\b/.exec(url.trim());
  return m ? `#/${m[1]}/${m[2]}` : null;
}

/** Links aus dem Browser/anderen Apps öffnen die passende Seite. Läuft nur in der echten App. */
export async function listenDeepLinks(): Promise<() => void> {
  if (!isTauri()) return () => {};
  try {
    const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
    const go = (urls: string[] | null) => {
      for (const u of urls ?? []) {
        // Kurzbefehle am App-Symbol: kauz://new, kauz://record
        const a = /^kauz:\/\/\/?(new|record)\b/.exec(u.trim());
        if (a) {
          queueAction(a[1] === 'new' ? 'quick-note' : 'record');
          return;
        }
        if (/^kauz:\/\/\/?reset\b/.test(u.trim())) return openResetLink(u.trim());
        if (openJoinLink(u) || openConnectLink(u)) return;
        const r = routeOf(u);
        if (r) {
          location.hash = r;
          return;
        }
      }
    };
    go(await getCurrent());
    return await onOpenUrl(go);
  } catch (e) {
    console.warn('Deep-Links nicht verfügbar', e);
    return () => {};
  }
}
