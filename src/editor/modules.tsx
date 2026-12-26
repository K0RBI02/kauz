// Gemeinsames für die Module im Dokument (Tabelle, Diagramm): Modul-Leiste rechts,
// Register aller Tabellen und die „aktive Formel“, damit ein Klick auf eine Zelle ihren Bezug einfügt.
import { useEffect, useMemo, useState, type ReactNode, useLayoutEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { calc, parseGrid, type Calc, type Grid, type Registry } from './sheetEngine';

// ── aktive Formel ─────────────────────────────────────────────────────────

export type ActiveFx = {
  /** Eingabefeld, in dem gerade eine Formel steht */
  el: HTMLInputElement;
  /** Tabelle, zu der das Feld gehört (null: Diagramm) */
  owner: string | null;
  raw: string;
  caret: number;
  /** Bezug an der Schreibmarke einfügen */
  insert: (text: string) => void;
};

type Store = { fx: ActiveFx | null; subs: Set<() => void> };
const stores = new WeakMap<Editor, Store>();
const storeOf = (e: Editor) => {
  let s = stores.get(e);
  if (!s) stores.set(e, (s = { fx: null, subs: new Set() }));
  return s;
};

export function setActiveFx(e: Editor, fx: ActiveFx | null) {
  const s = storeOf(e);
  if (s.fx === fx || (!s.fx && !fx)) return;
  s.fx = fx;
  s.subs.forEach((f) => f());
}
export const getActiveFx = (e: Editor) => storeOf(e).fx;

export function useActiveFx(e: Editor) {
  const [, bump] = useState(0);
  useEffect(() => {
    const s = storeOf(e);
    const f = () => bump((x) => x + 1);
    s.subs.add(f);
    return () => void s.subs.delete(f);
  }, [e]);
  return storeOf(e).fx;
}

/** Fokus/Eingabe eines Formelfelds melden. */
export function trackFx(e: Editor, el: HTMLInputElement, owner: string | null, insert: (t: string) => void) {
  const raw = el.value;
  if (raw.trim().startsWith('=')) setActiveFx(e, { el, owner, raw, caret: el.selectionStart ?? raw.length, insert });
  else if (getActiveFx(e)?.el === el) setActiveFx(e, null);
}

// ── Register der Tabellen ─────────────────────────────────────────────────

const gridCache = new WeakMap<object, string>();
const gridCache2 = new Map<string, Grid>();

/** Alle Tabellen im Dokument (Name → Rechenkern). Ohne Namen in der Formel: die erste Tabelle. */
export function useRegistry(editor: Editor): { reg: Registry; names: string[] } {
  const raw = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      // Tabellen stehen immer auf oberster Ebene: nur dort suchen, und pro Dokumentstand nur einmal
      const doc = e.state.doc;
      const hit = gridCache.get(doc);
      if (hit != null) return hit;
      const out: string[] = [];
      doc.forEach((n) => {
        if (n.type.name === 'sheet') out.push(n.attrs.grid as string);
      });
      const s = out.join('\u0000');
      gridCache.set(doc, s);
      return s;
    }
  });
  return useMemo(() => {
    const calcs: Calc[] = [];
    const by = new Map<string, Calc>();
    // jede Tabelle rechnet mit dem Register, damit Bezüge zwischen Tabellen gehen
    const reg: Registry = { byName: (nm?: string) => (nm ? by.get(nm.toLowerCase()) : calcs[0]) ?? null };
    for (const s of raw ? raw.split('\u0000') : []) {
      let g = gridCache2.get(s);
      if (!g) {
        g = parseGrid(s) ?? undefined;
        if (!g) continue;
        if (gridCache2.size > 200) gridCache2.clear();
        gridCache2.set(s, g);
      }
      const c = calc(g, reg);
      calcs.push(c);
      by.set(c.name.toLowerCase(), c);
    }
    return { reg, names: calcs.map((c) => c.name) };
  }, [raw]);
}

// ── Modul-Leiste ──────────────────────────────────────────────────────────

/** Modul eine Stelle nach oben/unten schieben (über den Nachbarblock hinweg). */
export function moveModule(editor: Editor, pos: number, dir: -1 | 1) {
  const { state } = editor;
  const $p = state.doc.resolve(pos);
  const node = state.doc.nodeAt(pos);
  if (!node || $p.depth !== 0) return;
  const idx = $p.index(0);
  const sib = dir < 0 ? (idx > 0 ? state.doc.child(idx - 1) : null) : idx < state.doc.childCount - 1 ? state.doc.child(idx + 1) : null;
  if (!sib) return;
  const tr = state.tr;
  if (dir < 0) {
    const from = pos - sib.nodeSize;
    tr.delete(pos, pos + node.nodeSize).insert(from, node);
  } else {
    tr.delete(pos, pos + node.nodeSize).insert(pos + sib.nodeSize, node);
  }
  editor.view.dispatch(tr.scrollIntoView());
}

export function moduleEnds(editor: Editor, pos: number) {
  const $p = editor.state.doc.resolve(pos);
  if ($p.depth !== 0) return { first: true, last: true };
  const idx = $p.index(0);
  return { first: idx === 0, last: idx >= editor.state.doc.childCount - 1 };
}

const ic = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export function ModBar({
  label,
  editor,
  getPos,
  onRemove,
  extra
}: {
  label: string;
  editor: Editor;
  getPos: () => number | undefined;
  onRemove: () => void;
  extra?: ReactNode;
}) {
  const pos = getPos();
  const ends = pos == null ? { first: true, last: true } : moduleEnds(editor, pos);
  const mv = (d: -1 | 1) => {
    const p = getPos();
    if (p != null) moveModule(editor, p, d);
  };
  return (
    <div className="kmodbar knp" role="toolbar" aria-label={label}>
      {extra}
      <button className="kb" onClick={() => mv(-1)} disabled={ends.first} aria-label="Modul nach oben" title="Nach oben">
        <svg {...ic}>
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      </button>
      <button className="kb" onClick={() => mv(1)} disabled={ends.last} aria-label="Modul nach unten" title="Nach unten">
        <svg {...ic}>
          <path d="M12 5v14M6 13l6 6 6-6" />
        </svg>
      </button>
      <button className="kb kmodx" onClick={onRemove} aria-label="Modul entfernen" title="Entfernen">
        <svg {...ic} width={12} height={12} strokeWidth={2.4}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

/** Menü an der Mausposition (wie im Prototyp), schließt bei Klick daneben oder Esc. */
export function useCtxMenu<T>() {
  const [m, setM] = useState<(T & { x: number; y: number }) | null>(null);
  useEffect(() => {
    if (!m) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.target instanceof Element && e.target.closest('.kctx, .kdataov')) return;
      setM(null);
    };
    // Scrollen schließt schwebende Menüs; das Daten-Menü liegt im Modul und darf selbst scrollen
    const onScroll = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('.kctx, .kdataov')) return;
      if (document.querySelector('.kdataov')) return;
      setM(null);
    };
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', close, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', close, true);
      document.removeEventListener('keydown', close, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [m]);
  const open = (e: React.MouseEvent, data: T, w = 260, h = 460) => {
    e.preventDefault();
    setM({ ...data, x: Math.min(e.clientX, window.innerWidth - w), y: Math.min(e.clientY, window.innerHeight - h) } as T & { x: number; y: number });
  };
  // Menü an einer festen Stelle öffnen (z. B. unter einem Knopf)
  const openAt = (x: number, y: number, data: T) => setM({ ...data, x, y } as T & { x: number; y: number });
  return { m, open, openAt, close: () => setM(null) };
}

/** Bearbeiten an/aus, so dass Module sofort umschalten (Modus Bearbeiten/Kommentieren/Lesen). */
export function useEditable(editor: Editor) {
  return useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
}

// ── Kontextmenü der Module (Tabelle, Diagramm, Graph): eine Optik, ein Aufbau ──

/** Ein Symbol in einer Symbolzeile des Menüs: SVG-Pfad(e) oder kurzer Text (z. B. „%“, „A→Z“). */
export type MenuIcon = { label: string; d?: string; text?: string; run: () => void; on?: boolean; danger?: boolean };

export type MenuItem =
  | { sep: true }
  | { icons: MenuIcon[] }
  | { head: string }
  | { label: string; run: () => void; hint?: string; ink?: string; on?: boolean }
  | { swatches: { color: string; label: string; on?: boolean }[]; pick: (i: number) => void; soft?: boolean };

/** Rechtsklick-Menü an der Mausposition, wie in der Tabelle. Schließt nach jeder Auswahl. */
export function CtxMenu({ x, y, title, items, onClose, label, inline }: { x: number; y: number; title: string; items: MenuItem[]; onClose: () => void; label: string; inline?: boolean }) {
  // Nach dem Aufbau messen und ins Fenster schieben; zu lange Menüs scrollen
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || inline) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);
  return (
    <div ref={ref} className="kpop kctx" role="menu" aria-label={label} style={inline ? { position: 'relative' } : { position: 'fixed', left: pos.left, top: pos.top, width: 250, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
      <span className="kctx-t">{title}</span>
      {items.map((it, i) =>
        'sep' in it ? (
          <span key={i} aria-hidden="true" className="kctx-sep" />
        ) : 'head' in it ? (
          <span key={i} className="kctx-t" style={{ paddingTop: 4 }}>
            {it.head}
          </span>
        ) : 'icons' in it ? (
          <span key={i} className="kctx-icons">
            {it.icons.map((ic) => (
              <button
                key={ic.label}
                className="kb kctx-ic"
                role="menuitem"
                aria-label={ic.label}
                aria-pressed={ic.on}
                title={ic.label}
                onClick={() => {
                  ic.run();
                  onClose();
                }}
                style={{ color: ic.danger ? '#A33A2B' : undefined, background: ic.on ? '#E0DFDA' : undefined }}
              >
                {ic.d ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={ic.d} />
                  </svg>
                ) : (
                  <span className="kctx-ict">{ic.text}</span>
                )}
              </button>
            ))}
          </span>
        ) : 'swatches' in it ? (
          <span key={i} style={{ display: 'flex', gap: 8, padding: '6px 10px' }}>
            {it.swatches.map((s, k) => (
              <button
                key={s.label}
                onClick={() => {
                  it.pick(k);
                  onClose();
                }}
                aria-label={s.label}
                title={s.label}
                className={it.soft ? 'kswatch' : 'kdotbtn'}
                style={{ background: s.color, boxShadow: it.soft ? undefined : s.on ? `0 0 0 2px #F2F3F1, 0 0 0 4px ${s.color}` : 'none' }}
              />
            ))}
          </span>
        ) : (
          <button
            key={i}
            className="ki"
            role={it.on != null ? 'menuitemradio' : 'menuitem'}
            aria-checked={it.on}
            onClick={() => {
              it.run();
              onClose();
            }}
            style={{ color: it.ink ?? '#1F1E1D' }}
          >
            {it.label}
            <span className="ki-h">{it.on ? '✓' : it.hint ?? ''}</span>
          </button>
        )
      )}
    </div>
  );
}

/** Symbole der Modul-Menüs, überall dieselben */
export const IC = {
  rowAbove: 'M4 13h16v7H4zM12 10V3M9 6l3-3 3 3',
  rowBelow: 'M4 4h16v7H4zM12 14v7M9 18l3 3 3-3',
  colLeft: 'M13 4h7v16h-7zM10 12H3M6 9l-3 3 3 3',
  colRight: 'M4 4h7v16H4zM14 12h7M18 9l3 3-3 3',
  alLeft: 'M4 6h16M4 12h10M4 18h13',
  alCenter: 'M4 6h16M7 12h10M5.5 18h13',
  alRight: 'M4 6h16M10 12h10M7 18h13',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  pencil: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5',
  before: 'M15 4v16M11 12H3M6 9l-3 3 3 3',
  after: 'M9 4v16M13 12h8M18 9l3 3-3 3',
  barsDesc: 'M4 6h16M4 12h11M4 18h6',
  barsAsc: 'M4 6h6M4 12h11M4 18h16',
  table: 'M3 5h18v14H3zM3 10h18M9 10v9'
};

/** Daten-Menü von Diagramm und Graph: liegt direkt auf der Fläche des Moduls (leicht grau, weichgezeichnet),
 *  die Abschnitte nebeneinander als Spalten statt als schwebende Karte. */
export function DataOverlay({ items, onClose, label }: { items: MenuItem[]; onClose: () => void; label: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  // eine Liste über die ganze Fläche: Einträge in so vielen Spalten, wie Platz ist; Überschriften über die volle Breite
  return (
    <div className="kdataov" role="dialog" aria-label={label}       onMouseDown={(e) => {
        // Klick auf die freie Fläche schließt, nicht aber ein Griff an die Bildlaufleiste
        const el = e.currentTarget;
        if (e.target === el && e.nativeEvent.offsetX < el.clientWidth) onClose();
      }}
      onWheel={(e) => e.stopPropagation()}
    >
      <CtxMenu x={0} y={0} inline label={label} title="Daten" items={items} onClose={onClose} />
    </div>
  );
}
