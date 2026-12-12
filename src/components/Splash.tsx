import { useEffect } from 'react';

/**
 * Ladebildschirm. Die Animation steht als eigenes Element (#splash) in index.html, außerhalb von
 * React. So läuft sie vom ersten Moment bis die App fertig ist in einem Stück durch, auch wenn
 * zwischendurch mehrere Ladephasen (Anmeldung prüfen, Sync) wechseln. Diese Komponente hält den
 * Ladebildschirm nur sichtbar und setzt den Hinweistext darunter.
 */
let holders = 0;
let hideTimer: ReturnType<typeof setTimeout> | undefined;

function el() {
  return document.getElementById('splash');
}

export function Splash({ children }: { children?: React.ReactNode }) {
  const msg = typeof children === 'string' ? children : '';
  useEffect(() => {
    holders++;
    clearTimeout(hideTimer);
    el()?.classList.remove('gone');
    return () => {
      holders--;
      // kurz warten: folgt direkt die nächste Ladephase, bleibt der Bildschirm einfach stehen
      if (holders === 0) hideTimer = setTimeout(() => holders === 0 && el()?.classList.add('gone'), 120);
    };
  }, []);
  useEffect(() => {
    const m = el()?.querySelector('.splash-msg');
    if (m) m.textContent = msg;
  }, [msg]);
  // Nicht-Text-Hinweise (z. B. Knöpfe) unten über dem Ladebildschirm zeigen
  return typeof children === 'string' || !children ? null : <div className="splash-extra">{children}</div>;
}

/** Erster Start ohne Ladephase: Ladebildschirm ausblenden, sobald React etwas zeigt. */
export function hideSplashSoon() {
  setTimeout(() => holders === 0 && el()?.classList.add('gone'), 50);
}
