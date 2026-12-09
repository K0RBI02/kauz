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
  const on = isDesktopApp();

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
    <div className="win-ctl" role="group" aria-label="Fenster">
      <button aria-label="Minimieren" title="Minimieren" onClick={() => w.minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5.5h10" stroke="currentColor" />
        </svg>
      </button>
      <button aria-label={max ? 'Verkleinern' : 'Maximieren'} title={max ? 'Verkleinern' : 'Maximieren'} onClick={() => w.toggleMaximize()}>
        {max ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="2.5" width="7" height="7" />
            <path d="M2.5 2.5v-2h7v7h-2" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button className="win-close" aria-label="Schließen" title="Schließen" onClick={() => w.close()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" />
        </svg>
      </button>
    </div>
  );
}
