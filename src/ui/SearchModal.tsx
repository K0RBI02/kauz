import { Empty } from './empty';
import { useEffect, useRef, useState } from 'react';
import { createPage, search, type PageKind, type SearchHit } from '../lib/pages';
import { ago, go, href, useWatch } from './hooks';
import { KindIcon } from './icons';

type P = { id: string; kind: PageKind; title: string; folder_id: string | null; folder: string | null; updated_at: string; ws_owner: string | null; workspace_id: string };
type Filter = 'all' | 'doc' | 'proto' | 'shared';
const FILTERS: [Filter, string][] = [
  ['all', 'Alles'],
  ['doc', 'Dokumente'],
  ['proto', 'Protokolle']
];

/** Suche als Fenster über der aktuellen Seite (Strg K), nach dem Prototyp „Suche (Strg K)“. */
export function SearchModal({
  onClose,
  userId,
  workspaceId,
  current
}: {
  onClose: () => void;
  userId: string;
  workspaceId: string;
  current?: { id: string; title: string; folder_id: string | null } | null;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const pages = useWatch<P>(
    `SELECT p.id, p.kind, p.title, p.folder_id, f.name AS folder, p.updated_at, coalesce(w.owner_id, p.id) AS ws_owner, p.workspace_id
     FROM pages p LEFT JOIN folders f ON f.id = p.folder_id LEFT JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.trash_at IS NULL ORDER BY p.updated_at DESC`,
    []
  );
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    let alive = true;
    if (q.trim()) search(q).then((h) => alive && setHits(h)).catch(() => alive && setHits([]));
    else setHits([]);
    setSel(0);
    return () => {
      alive = false;
    };
  }, [q]);

  const byId = new Map(pages.map((p) => [p.id, p]));
  const shared = (p?: P) => !!p && !!p.ws_owner && p.ws_owner !== userId;
  const base = q.trim()
    ? hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, snippet: h.snippet, p: byId.get(h.id) }))
    : pages.slice(0, 8).map((p) => ({ id: p.id, kind: p.kind, title: p.title, snippet: '', p }));
  const count = (f: Filter) => base.filter((r) => (f === 'all' ? true : f === 'shared' ? shared(r.p) : r.kind === f)).length;
  const rows = base.filter((r) => (filter === 'all' ? true : filter === 'shared' ? shared(r.p) : r.kind === filter));
  const related = current
    ? pages.filter((p) => p.id !== current.id && current.folder_id && p.folder_id === current.folder_id).slice(0, 3)
    : [];
  const order: Filter[] = ['all', 'doc', 'proto', 'shared'];

  const open = (kind: PageKind, id: string) => {
    onClose();
    go(href.page(kind, id));
  };
  const pick = (i: number) => rows[i] && open(rows[i].kind, rows[i].id);
  const meta = (r: (typeof rows)[number]) =>
    [r.kind === 'proto' ? 'Protokoll' : 'Dokument', r.id === current?.id ? 'geöffnet' : null, r.p?.folder, r.p ? `bearbeitet ${ago(r.p.updated_at)}` : null]
      .filter(Boolean)
      .join(' · ');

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
            placeholder="Suchen in Dokumenten und Protokollen"
            role="combobox"
            aria-expanded="true"
            aria-controls="sk-res"
            aria-label="Suchen"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, rows.length - 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
              else if (e.key === 'Tab') {
                e.preventDefault();
                const i = order.indexOf(filter);
                setFilter(order[(i + (e.shiftKey ? order.length - 1 : 1)) % order.length]);
                setSel(0);
              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && q.trim()) {
                e.preventDefault();
                createPage(workspaceId, userId, 'doc', { title: q.trim() }).then((id) => open('doc', id));
              } else if (e.key === 'Enter') (e.preventDefault(), pick(sel));
              else if (e.key === 'Escape') onClose();
            }}
          />
          {q && (
            <button className="kb sk-x" onClick={() => (setQ(''), input.current?.focus())} aria-label="Eingabe löschen" title="Eingabe löschen">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
          <button className="kb mk" onClick={onClose} title="Suche schließen">
            Esc
          </button>
        </div>
        <div className="sk-filters" role="tablist" aria-label="Filter">
          {FILTERS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} className="sk-pill" onClick={() => (setFilter(k), setSel(0))}>
              {l}
              <span>{count(k)}</span>
            </button>
          ))}
          <span className="sk-sep" aria-hidden="true" />
          <button role="tab" aria-selected={filter === 'shared'} className="sk-pill" onClick={() => (setFilter('shared'), setSel(0))}>
            Mit mir geteilt
          </button>
        </div>
        {!q.trim() && <p className="sk-head">Zuletzt bearbeitet</p>}
        <ul className="sk-res" id="sk-res" role="listbox" aria-label="Treffer">
          {rows.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === sel} className="sk-row" onMouseEnter={() => setSel(i)} onClick={() => pick(i)}>
              <span className="sk-ic">
                <KindIcon kind={r.kind} size={18} />
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: 0 }}>
                <span className="sk-t">{r.title || 'Ohne Titel'}</span>
                {r.snippet && <Snip text={r.snippet} />}
                <span className="sk-m">{meta(r)}</span>
              </span>
              {i === sel && (
                <span className="sk-go">
                  Öffnen <span className="mk">↵</span>
                </span>
              )}
            </li>
          ))}
          {q.trim() && !rows.length && (
            <li className="sk-empty">
              <Empty small scene="search" title={`Nichts gefunden für „${q.trim()}“`} text="Prüfe die Schreibweise oder lege mit Strg ↵ direkt eine Seite dazu an." />
            </li>
          )}
        </ul>
        {related.length > 0 && (
          <div className="sk-rel">
            <p>Verwandt mit „{current?.title || 'Ohne Titel'}“</p>
            <div>
              {related.map((p) => (
                <button key={p.id} className="kb sk-chip" onClick={() => open(p.kind, p.id)}>
                  {p.title || 'Ohne Titel'}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="sk-foot">
          <span>
            <span className="mono">↑↓</span> auswählen
          </span>
          <span>
            <span className="mono">↵</span> öffnen
          </span>
          <span>
            <span className="mono">Tab</span> Filter
          </span>
          {q.trim() && (
            <span>
              <span className="mono">Strg ↵</span> neue Seite „{q.trim()}“
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Treffer aus der Volltextsuche: [markierte] Stellen hervorheben. */
function Snip({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]*\])/g);
  return (
    <span className="sk-snip">
      {parts.map((p, i) =>
        p.startsWith('[') && p.endsWith(']') ? (
          <span key={i} className="hl">
            {p.slice(1, -1)}
          </span>
        ) : (
          p
        )
      )}
    </span>
  );
}
