import { useEffect, useState } from 'react';

// Tastenkürzel, gestaltet wie die Suche (Strg K): mittig oben, gleicher Rahmen, gleiche Fußzeile.
const GROUPS: [string, [string[], string][]][] = [
  [
    'Überall',
    [
      [['Strg', 'K'], 'Suchen'],
      [['Strg', '↵'], 'In der Suche: neue Seite mit dem Suchbegriff'],
      [['Alt', '←'], 'Zurück zur Startseite'],
      [['Strg', ','], 'Einstellungen'],
      // Strg+Umschalt+D (Sync-Details) bleibt als Entwickler-Werkzeug ungelistet
      [['F11'], 'Vollbild an/aus'],
      [['Strg', '/'], 'Diese Übersicht']
    ]
  ],
  [
    'Schreiben',
    [
      [['Strg', 'B'], 'Fett'],
      [['Strg', 'I'], 'Kursiv'],
      [['Strg', 'Z'], 'Rückgängig'],
      [['Strg', 'Umschalt', 'Z'], 'Wiederholen'],
      [['Strg', 'P'], 'Drucken oder als PDF speichern']
    ]
  ],
  [
    'Checkliste und Tabelle',
    [
      [['@Name'], 'Punkt einer Person zuweisen'],
      [['//'], 'Termin für den Punkt wählen'],
      [['Strg', '↵'], 'Punkt abhaken'],
      [['='], 'Formel in einer Tabellenzelle, z. B. =SUMME(B2:B4)'],
      [['Rechtsklick'], 'Zelle, Zeile oder Spalte bearbeiten']
    ]
  ],
  [
    'Protokoll',
    [
      [['!'], 'Am Zeilenanfang: Beschluss'],
      [['[]'], 'Am Zeilenanfang: Aufgabe'],
      [['@Name'], 'Aufgabe für jemanden']
    ]
  ]
];

/** Strg+/ zeigt alle Tastenkürzel. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const close = () => {
    setClosing(true);
    setTimeout(() => (setOpen(false), setClosing(false)), 140);
  };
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
    <div className="sk-back knp" data-closing={closing} onClick={close}>
      <div className="sk-wrap sc-wrap" role="dialog" aria-modal="true" aria-label="Tastenkürzel" onClick={(e) => e.stopPropagation()}>
        <div className="sk-top">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
          </svg>
          <span className="sc-title">Tastenkürzel</span>
          <button className="kb sk-x" onClick={close} aria-label="Schließen" title="Schließen">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="sc-list">
          {GROUPS.map(([g, rows]) => (
            <section key={g}>
              <p className="sk-head">{g}</p>
              {rows.map(([keys, label]) => (
                <div key={g + label} className="sc-row">
                  <span>{label}</span>
                  <span className="sc-keys">
                    {keys.map((k, i) => (
                      <span key={i} className="mk">
                        {k}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className="sk-foot">
          <span>
            <span className="mono">Esc</span> schließen
          </span>
          <span>
            <span className="mono">Strg /</span> ein- und ausblenden
          </span>
        </div>
      </div>
    </div>
  );
}
