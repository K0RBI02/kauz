import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isDesktopApp } from '../lib/system';

// Eigene Fensterleiste im Fude-Stil: Fude zeichnet den Rahmen selbst (decorations: false).
// Die Kopfzeilen der Seiten dienen als Griff zum Verschieben, Doppelklick maximiert.
const HANDLE = '.st-hdr, .pg-hdr, .khdr, .login, .win-drag';
const NO_DRAG =
  'button, a, input, textarea, select, label, [contenteditable="true"], [role="button"], [role="switch"], [role="menu"], [role="listbox"], .kbub, .wordmark-link';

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
    const down = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (!t.closest(HANDLE) || t.closest(NO_DRAG) || t.closest('.win-ctl')) return;
      if (e.detail === 2) w.toggleMaximize();
      else w.startDragging();
    };
    document.addEventListener('mousedown', down);
    return () => {
      document.body.classList.remove('chrome');
      document.removeEventListener('mousedown', down);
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
