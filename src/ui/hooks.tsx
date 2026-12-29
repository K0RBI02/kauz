import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SyncStatus } from '@powersync/common';
import { db } from '../lib/db';

/** Live-Abfrage als React-State. `enabled = false` hält die Abfrage an. */
export function useWatch<T>(sql: string, params: unknown[], enabled = true): T[] {
  const [rows, setRows] = useState<T[]>([]);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    db.watch(
      sql,
      params,
      {
        onResult: (r) => setRows((r.rows?._array ?? []) as T[]),
        onError: (e) => console.error('watch', sql, e)
      },
      { signal: abort.signal }
    );
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, key, enabled]);
  return rows;
}

// ── Adressen ───────────────────────────────────────────────────────────────
// #/            Startseite (Eingang)
// #/f/<id>      Startseite mit Ordner
// #/trash       Startseite mit Papierkorb
// #/d/<id>      Dokument
// #/p/<id>      Protokoll
// #/settings/<bereich>  Einstellungen
// #/admin/<bereich>     Administration der Firma

export type Route =
  | { name: 'start'; pane: 'inbox' }
  | { name: 'start'; pane: 'folder'; id: string }
  | { name: 'start'; pane: 'trash' }
  | { name: 'start'; pane: 'shared' }
  | { name: 'page'; kind: 'doc' | 'proto'; id: string }
  | { name: 'settings'; tab: string }
  | { name: 'admin'; tab: string };

export function parseRoute(hash: string): Route {
  const [, a, b] = hash.replace(/^#/, '').split('?')[0].split('/');
  if ((a === 'd' || a === 'p') && b) return { name: 'page', kind: a === 'd' ? 'doc' : 'proto', id: b };
  if (a === 'f' && b) return { name: 'start', pane: 'folder', id: b };
  if (a === 'trash') return { name: 'start', pane: 'trash' };
  if (a === 'shared') return { name: 'start', pane: 'shared' };
  if (a === 'admin') return { name: 'admin', tab: b || 'people' };
  if (a === 'settings') return { name: 'settings', tab: b || 'account' };
  return { name: 'start', pane: 'inbox' };
}

export const href = {
  start: () => '#/',
  folder: (id: string) => `#/f/${id}`,
  trash: () => '#/trash',
  shared: () => '#/shared',
  page: (kind: 'doc' | 'proto', id: string) => `#/${kind === 'doc' ? 'd' : 'p'}/${id}`
};

export function go(to: string) {
  if (location.hash !== to) location.hash = to;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => {
      // Titles, table names and sources are saved on blur, which doesn't happen if the field just disappears
      (document.activeElement as HTMLElement | null)?.blur?.();
      setRoute(parseRoute(location.hash));
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

// ── Popups mit Zu-Übergang ─────────────────────────────────────────────────

/** Auf/Zu-Zustand mit kurzer Schließ-Animation (`closing`), bevor das Element verschwindet. */
export function usePop(ms = 120) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const close = useCallback(() => {
    setClosing(true);
    clearTimeout(t.current);
    t.current = setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, ms);
  }, [ms]);
  const show = useCallback(() => {
    clearTimeout(t.current);
    setClosing(false);
    setOpen(true);
  }, []);
  const toggle = useCallback(() => (open && !closing ? close() : show()), [open, closing, close, show]);
  useEffect(() => () => clearTimeout(t.current), []);
  return { open, closing, show, close, toggle };
}

export function Pop({ state, children, style, label }: { state: ReturnType<typeof usePop>; children: ReactNode; style?: React.CSSProperties; label?: string }) {
  useEffect(() => {
    if (!state.open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && state.close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.open, state.close]);
  if (!state.open) return null;
  return (
    <>
      <div className="scrim" onClick={state.close} aria-hidden="true" />
      <div className="pop" role="menu" aria-label={label} data-closing={state.closing} style={style}>
        {children}
      </div>
    </>
  );
}

// ── Hinweis unten (Toast) ──────────────────────────────────────────────────

type Toast = { text: string; action?: { label: string; run: () => void } } | null;
let pushToast: (t: Toast) => void = () => {};

export function toast(text: string, action?: { label: string; run: () => void }) {
  pushToast({ text, action });
}

export function Toaster() {
  const [t, setT] = useState<Toast>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    pushToast = (next) => {
      setT(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setT(null), 5000);
    };
    return () => clearTimeout(timer.current);
  }, []);
  if (!t) return null;
  return (
    <div className="toast" role="status">
      {t.text}
      {t.action && (
        <button
          onClick={() => {
            t.action!.run();
            setT(null);
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}

// ── Sync-Status ────────────────────────────────────────────────────────────

export function useSyncStatus() {
  const [status, setStatus] = useState<SyncStatus>(db.currentStatus);
  const [queue, setQueue] = useState(0);
  useEffect(() => db.registerListener({ statusChanged: setStatus }), []);
  useEffect(() => {
    let alive = true;
    const tick = () =>
      db
        .getUploadQueueStats()
        .then((q) => alive && setQueue(q.count))
        .catch(() => {});
    tick();
    const t = setInterval(tick, 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const [lost] = useWatch<{ n: number }>('SELECT count(*) AS n FROM rejects', []);
  if (lost?.n) return { kind: 'err' as const, label: 'Nicht alles gespeichert' };
  if (!status.connected) return { kind: 'off' as const, label: 'Offline – wird später abgeglichen' };
  if (queue > 0 || status.dataFlowStatus.uploading) return { kind: 'sync' as const, label: 'Speichert …' };
  return { kind: 'ok' as const, label: 'Gespeichert' };
}

// ── Zeit ───────────────────────────────────────────────────────────────────

const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];
const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** „gerade eben“, „vor 12 Min.“, „heute 14:20“, „gestern 9:05“, „3. Dez.“ */
/** Zeitstempel aus Postgres/PowerSync robust lesen ("2026-12-08 16:00:00.123456+00" mag nicht jede WebView). */
export function ts(iso: string | null | undefined): number {
  if (!iso) return NaN;
  let s = iso.trim().replace(' ', 'T');
  if (!s.includes('T')) return Date.parse(iso);
  s = s.replace(/(\.\d{3})\d+/, '$1');
  s = s.replace(/([+-]\d{2})$/, '$1:00').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  if (!/[zZ]|[+-]\d{2}:\d{2}$/.test(s)) s += 'Z';
  const t = Date.parse(s);
  return Number.isNaN(t) ? Date.parse(iso) : t;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(ts(iso));
  const now = new Date();
  const s = (now.getTime() - d.getTime()) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (sameDay(d, now)) return `heute ${hm(d)}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return `gestern ${hm(d)}`;
  return `${d.getDate()}. ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

/** Frist als Wort: „heute“, „morgen“, „in 3 Tagen“, „seit 2 Tagen fällig“, „12. Dez.“ */
export function due(date: string | null | undefined): { text: string; late: boolean } | null {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((t.getTime() - today.getTime()) / 864e5);
  if (days < 0) return { text: days === -1 ? 'seit gestern fällig' : `seit ${-days} Tagen fällig`, late: true };
  if (days === 0) return { text: 'heute', late: false };
  if (days === 1) return { text: 'morgen', late: false };
  if (days < 7) return { text: `in ${days} Tagen`, late: false };
  return { text: `${d}. ${MONTHS[m - 1]}`, late: false };
}

export function dateLine(d = new Date()) {
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function greeting(name: string, d = new Date()) {
  const h = d.getHours();
  const g = h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
  return name ? `${g}, ${name}.` : `${g}.`;
}

/**
 * Strich unter der Kopfzeile, sobald gescrollt wird (wie im Prototyp): setzt „scrolled“ am body.
 * Gemessen am Fenster und an einem fast fensterhohen Bereich, falls der selbst scrollt.
 */
export function useScrollLine() {
  useEffect(() => {
    const on = (e?: Event) => {
      const t = e?.target;
      const own = t instanceof HTMLElement && t.clientHeight > window.innerHeight * 0.6 ? t.scrollTop : 0;
      const y = Math.max(window.scrollY || 0, document.documentElement.scrollTop || 0, document.body.scrollTop || 0, own);
      document.body.classList.toggle('scrolled', y > 8);
    };
    on();
    document.addEventListener('scroll', on, { passive: true, capture: true });
    window.addEventListener('scroll', on, { passive: true });
    return () => {
      document.removeEventListener('scroll', on, { capture: true });
      window.removeEventListener('scroll', on);
      document.body.classList.remove('scrolled');
    };
  }, []);
}
