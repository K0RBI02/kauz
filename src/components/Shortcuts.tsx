import { useEffect, useState } from 'react';

const KEYS: [string, string][] = [
  ['Strg K', 'Suchen'],
  ['Strg Enter (in der Suche)', 'Neue Seite mit dem Suchbegriff'],
  ['Strg B / Strg I', 'Fett / kursiv'],
  ['Strg Z / Strg Umschalt Z', 'Rückgängig / wiederholen'],
  ['! am Zeilenanfang', 'Beschluss (Protokoll)'],
  ['[] am Zeilenanfang', 'Aufgabe (Protokoll)'],
  ['@Name', 'Aufgabe für jemanden (Protokoll)'],
  ['Alt ←', 'Zurück zur Startseite'],
  ['Strg P', 'Drucken / als PDF speichern'],
  ['Strg ,', 'Einstellungen'],
  ['Strg Umschalt D', 'Sync-Details'],
  ['Strg /', 'Diese Übersicht']
];

/** Strg+/ zeigt alle Tastenkürzel. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  if (!open) return null;
  return (
    <>
      <div className="scrim" style={{ background: 'rgba(31,30,29,.25)' }} onClick={() => setOpen(false)} />
      <div className="pop" role="dialog" aria-label="Tastenkürzel" style={{ position: 'fixed', left: '50%', top: '12vh', transform: 'translateX(-50%)', width: 'min(520px, calc(100vw - 32px))', padding: 20 }}>
        <h2 className="serif" style={{ fontSize: 24, marginBottom: 12 }}>
          Tastenkürzel
        </h2>
        {KEYS.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '7px 0', borderTop: '1px solid var(--line-3)', fontSize: 14 }}>
            <span>{v}</span>
            <span className="kbd">{k}</span>
          </div>
        ))}
      </div>
    </>
  );
}
