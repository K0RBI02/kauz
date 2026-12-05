import { useEffect, useRef, useState } from 'react';
import { search, type SearchHit } from '../lib/pages';
import { ago, go, href, useWatch } from './hooks';
import { KindIcon } from './icons';

type Recent = { id: string; kind: 'doc' | 'proto'; title: string; folder: string | null; updated_at: string };

/** Suche als Fenster über der aktuellen Seite (Strg K), wie im Prototyp. */
export function SearchModal({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const recent = useWatch<Recent>(
    `SELECT p.id, p.kind, p.title, f.name AS folder, p.updated_at FROM pages p LEFT JOIN folders f ON f.id = p.folder_id
     WHERE p.trash_at IS NULL ORDER BY p.updated_at DESC LIMIT 6`,
    []
  );
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    let alive = true;
    if (q.trim()) search(q).then((h) => alive && setHits(h)).catch(() => alive && setHits([]));
    setSel(0);
    return () => {
      alive = false;
    };
  }, [q]);
  const rows = q.trim()
    ? hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, meta: h.snippet || '' }))
    : recent.map((p) => ({ id: p.id, kind: p.kind, title: p.title, meta: [p.folder, ago(p.updated_at)].filter(Boolean).join(' · ') }));
  const pick = (i: number) => {
    const r = rows[i];
    if (!r) return;
    onClose();
    go(href.page(r.kind, r.id));
  };
  return (
    <div className="sk-back knp" onClick={onClose}>
      <div className="sk-wrap" role="dialog" aria-modal="true" aria-label="Suche" onClick={(e) => e.stopPropagation()}>
        <div className="sk-top">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            ref={input}
            className="sk-in"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Suchen in Dokumenten, Protokollen und Aufgaben"
            role="combobox"
            aria-expanded="true"
            aria-controls="sk-res"
            aria-label="Suchen"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, rows.length - 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
              else if (e.key === 'Enter') (e.preventDefault(), pick(sel));
              else if (e.key === 'Escape') onClose();
            }}
          />
          <button className="kb sk-esc" onClick={onClose} title="Suche schließen">
            Esc
          </button>
        </div>
        <div className="sk-res" id="sk-res" role="listbox" aria-label="Treffer">
          <p className="sk-head">{q.trim() ? (rows.length ? 'Treffer' : '') : 'Zuletzt geöffnet'}</p>
          {q.trim() && !rows.length && (
            <div className="sk-empty">
              <b>Nichts gefunden für „{q.trim()}“</b>
              <span>Prüfe die Schreibweise.</span>
            </div>
          )}
          {rows.map((r, i) => (
            <button key={r.id} role="option" aria-selected={i === sel} className="ki sk-row" onMouseEnter={() => setSel(i)} onClick={() => pick(i)}>
              <KindIcon kind={r.kind} size={16} />
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span className="sk-t">{r.title || 'Ohne Titel'}</span>
                {r.meta && <span className="sk-m">{r.meta}</span>}
              </span>
              {i === sel && (
                <span className="sk-go">
                  Öffnen <span className="kdock-k">↵</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="sk-foot">
          <span>↑↓ auswählen</span>
          <span>↵ öffnen</span>
          <span>Esc schließen</span>
        </div>
      </div>
    </div>
  );
}
