import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isDesktopApp } from '../lib/system';

// Eigene Fensterleiste im Fude-Stil: Fude zeichnet den Rahmen selbst (decorations: false).
// Verschoben wird nur an freien Stellen der Kopfzeile: nicht auf Knöpfen, Feldern oder
// Menüs und auch nicht direkt daneben (Abstand GAP), damit man nicht aus Versehen zieht.
// Gezogen wird erst, wenn sich die Maus ein paar Pixel bewegt; Doppelklick maximiert.
const HEADERS = '.st-hdr, .pg-hdr, .khdr';
const ACTIVE =
  'button, a, input, textarea, select, label, [contenteditable="true"], [role="button"], [role="switch"], [role="menu"], [role="listbox"], [role="dialog"], [tabindex]:not([tabindex="-1"]), .st-sw, .kcrumb, .st-pmenu, .kbub, .kpop, .pop, .wordmark-link';
const GAP = 12; // Abstand zu Bedienelementen in px
const MOVE = 4; // so weit muss die Maus wandern, bevor gezogen wird
const LOGIN_TOP = 48; // Anmeldebildschirme ohne Kopfzeile: oberer Streifen

function near(x: number, y: number, el: Element) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  return x > r.left - GAP && x < r.right + GAP && y > r.top - GAP && y < r.bottom + GAP;
}

/** Darf an dieser Stelle das Fenster gezogen werden? */
function canDrag(t: HTMLElement, x: number, y: number) {
  if (t.closest(ACTIVE) || t.closest('.win-ctl')) return false;
  const ctl = document.querySelector('.win-ctl');
  if (ctl && near(x, y, ctl)) return false;
  const hdr = t.closest(HEADERS);
  if (hdr) {
    for (const el of hdr.querySelectorAll(ACTIVE)) if (near(x, y, el)) return false;
    return true;
  }
  // Anmelden, Code-Eingabe, Fehlerseite: nur der leere Streifen ganz oben
  const login = t.closest('.login');
  if (login && y < LOGIN_TOP) {
    for (const el of login.querySelectorAll(ACTIVE)) if (near(x, y, el)) return false;
    return true;
  }
  return false;
}

export function WindowChrome() {
  const [max, setMax] = useState(false);
  const [top, setTop] = useState(16);
  const on = isDesktopApp();

  // Knöpfe mittig zur Kopfzeile der aktuellen Seite ausrichten
  useEffect(() => {
    if (!on) return;
    const fit = () => {
      const h = document.querySelector<HTMLElement>('.st-hdr, .pg-hdr, .khdr');
      const r = h?.getBoundingClientRect();
      setTop(r && r.height > 0 && r.top < 10 ? Math.max(6, Math.round(r.top + r.height / 2 - 16)) : 12);
    };
    fit();
    const mo = new MutationObserver(fit);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    return () => {
      mo.disconnect();
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
    };
  }, [on]);

  useEffect(() => {
    if (!on) return;
    document.body.classList.add('chrome');
    const w = getCurrentWindow();
    const sync = () => w.isMaximized().then(setMax, () => undefined);
    sync();
    const offP = w.onResized(sync);
    let start: { x: number; y: number } | null = null;
    const down = (e: MouseEvent) => {
      start = null;
      if (e.button !== 0 || !canDrag(e.target as HTMLElement, e.clientX, e.clientY)) return;
      if (e.detail === 2) {
        w.toggleMaximize();
        return;
      }
      start = { x: e.clientX, y: e.clientY };
    };
    const move = (e: MouseEvent) => {
      if (!start) return;
      if (!(e.buttons & 1)) {
        start = null;
        return;
      }
      if (Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) < MOVE) return;
      start = null;
      w.startDragging();
    };
    const up = () => {
      start = null;
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    return () => {
      document.body.classList.remove('chrome');
      document.removeEventListener('mousedown', down);
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      offP.then((f) => f());
    };
  }, [on]);

  if (!on) return null;
  const w = getCurrentWindow();
  return (
    <div className="win-ctl" role="group" aria-label="Fenster" style={{ top }}>
      <button aria-label="Minimieren" title="Minimieren" onClick={() => w.minimize()}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M3 7h8" />
        </svg>
      </button>
      <button aria-label={max ? 'Verkleinern' : 'Maximieren'} title={max ? 'Verkleinern' : 'Maximieren'} onClick={() => w.toggleMaximize()}>
        {max ? (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <rect x="2.75" y="4.75" width="6.5" height="6.5" rx="1.5" />
            <path d="M5 2.75h4.75a1.5 1.5 0 0 1 1.5 1.5V9" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="2.75" y="2.75" width="8.5" height="8.5" rx="2" />
          </svg>
        )}
      </button>
      <button className="win-close" aria-label="Schließen" title="Schließen" onClick={() => w.close()}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
        </svg>
      </button>
    </div>
  );
}
