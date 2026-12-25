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
      if (e.target instanceof Element && e.target.closest('.kctx')) return;
      setM(null);
    };
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', close, true);
    window.addEventListener('scroll', () => setM(null), { once: true, capture: true });
    return () => {
      document.removeEventListener('mousedown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [m]);
  const open = (e: React.MouseEvent, data: T, w = 260, h = 460) => {
    e.preventDefault();
    setM({ ...data, x: Math.min(e.clientX, window.innerWidth - w), y: Math.min(e.clientY, window.innerHeight - h) } as T & { x: number; y: number });
  };
  return { m, open, close: () => setM(null) };
}

/** Bearbeiten an/aus, so dass Module sofort umschalten (Modus Bearbeiten/Kommentieren/Lesen). */
export function useEditable(editor: Editor) {
  return useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
}

// ── Kontextmenü der Module (Tabelle, Diagramm, Graph): eine Optik, ein Aufbau ──

export type MenuItem =
  | { sep: true }
  | { head: string }
  | { label: string; run: () => void; hint?: string; ink?: string; on?: boolean }
  | { swatches: { color: string; label: string; on?: boolean }[]; pick: (i: number) => void };

/** Rechtsklick-Menü an der Mausposition, wie in der Tabelle. Schließt nach jeder Auswahl. */
export function CtxMenu({ x, y, title, items, onClose, label }: { x: number; y: number; title: string; items: MenuItem[]; onClose: () => void; label: string }) {
  // Nach dem Aufbau messen und ins Fenster schieben; zu lange Menüs scrollen
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);
  return (
    <div ref={ref} className="kpop kctx" role="menu" aria-label={label} style={{ position: 'fixed', left: pos.left, top: pos.top, width: 250, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
      <span className="kctx-t">{title}</span>
      {items.map((it, i) =>
        'sep' in it ? (
          <span key={i} aria-hidden="true" className="kctx-sep" />
        ) : 'head' in it ? (
          <span key={i} className="kctx-t" style={{ paddingTop: 4 }}>
            {it.head}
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
                className="kdotbtn"
                style={{ background: s.color, boxShadow: s.on ? `0 0 0 2px #F2F3F1, 0 0 0 4px ${s.color}` : 'none' }}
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
