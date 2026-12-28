// Tabelle als Modul im Dokument, wie im Prototyp: Spaltenbuchstaben, Zeilennummern, Formeln,
// Gesamt-Zeile, Rechtsklick-Menü (einfügen, sortieren, Format, Ausrichtung, Farbe, löschen),
// Spaltenbreite ziehen, Tabellenname für Bezüge und eine Quelle-Zeile.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
  applyStyle,
  calc,
  clone,
  deleteCol,
  deleteRow,
  insertCol,
  insertRow,
  LET,
  newGrid,
  refScan,
  renameRefs,
  shiftNamedRefs,
  sortCol,
  type Grid,
  type Shift,
  colIdx,
  BAD_REF,
  type Scope, fixFnSup } from './sheetEngine';
import { footnoteText } from './footnotes';
import { CtxMenu, getActiveFx, IC, ModBar, setActiveFx, trackFx, useActiveFx, useCtxMenu, useEditable, type MenuIcon, type MenuItem } from './modules';
import { freshTable } from './sheetStore';
import { newUndoStep, saveTables, tableNames, tables, updateCopies, useRegistry, useTable } from './tables';
import { toast } from '../ui/hooks';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    sheet: { insertSheet: () => ReturnType };
  }
}

const defW = (ci: number) => (ci === 0 ? 156 : 100);
const NAME_OK = /^[A-Za-zÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß_]*$/;

/**
 * Tabelle speichern und Bezüge auf sie überall im Dokument nachziehen: in anderen Tabellen, in
 * Balkendiagrammen und Graphen (Formeln, Quelle „Aus Tabelle“, gewählte Spalten). Gilt für
 * Umbenennen, Zeilen/Spalten einfügen oder löschen und Sortieren.
 */
export function commitSheet(editor: Editor, pos: number, G: Grid, opt?: { shift?: Shift; rename?: [string, string] }) {
  const all = tables(editor);
  const me = all.find((t) => t.pos === pos);
  if (!me) return;
  if (opt) newUndoStep(editor);
  if (!opt?.shift && !opt?.rename) return saveTables(editor, [{ table: me, grid: G }]);

  // Name, unter dem die anderen Module diese Tabelle bisher kennen
  const was = opt.rename ? opt.rename[0] : G.name;
  const isFirst = all[0].grid.name === was;
  const f = (v: unknown) => {
    if (typeof v !== 'string') return v;
    let s = v;
    if (opt.shift) s = shiftNamedRefs(s, was, opt.shift, isFirst);
    if (opt.rename) s = renameRefs(s, opt.rename[0], opt.rename[1]);
    return s;
  };
  const others = all.flatMap((t) => {
    if (t === me) return [];
    const g = clone(t.grid);
    g.rows.forEach((r) => (r.cells = r.cells.map((c) => f(c) as string | null)));
    g.foot = g.foot.map((c) => f(c) as string | null);
    return [{ table: t, grid: g }];
  });
  saveTables(editor, [{ table: me, grid: G }, ...others]);

  const { state } = editor;
  const tr = state.tr;
  const sameName = (n: unknown) => typeof n === 'string' && n.toLowerCase() === was.toLowerCase();
  // gewählte Spalte („Wert aus Spalte B“) mitverschieben
  const col = (ci: unknown): number | null => {
    if (typeof ci !== 'number' || !opt.shift) return typeof ci === 'number' ? ci : null;
    const r = opt.shift.cell(LET(ci), 2);
    return r === BAD_REF ? null : colIdx(r);
  };
  const setSpec = (p: number, old: string, spec: unknown) => {
    const next = JSON.stringify(spec);
    if (next !== old) tr.setNodeAttribute(p, 'spec', next);
  };
  state.doc.descendants((n, p) => {
    const t = n.type.name;
    try {
      if (t === 'chart' && n.attrs.spec) {
        const spec = JSON.parse(n.attrs.spec as string);
        spec.bars = (spec.bars ?? []).map((b: Record<string, unknown>) => ({ ...b, title: f(b.title), sub: f(b.sub), v1: f(b.v1), v2: f(b.v2) }));
        if (sameName(spec.source)) {
          if (opt.rename) spec.source = opt.rename[1];
          if (opt.shift) {
            spec.dark = col(spec.dark) ?? 1;
            if (spec.light != null) spec.light = col(spec.light);
          }
        }
        setSpec(p, n.attrs.spec as string, spec);
        return false;
      }
      if (t === 'linechart' && n.attrs.spec) {
        const spec = JSON.parse(n.attrs.spec as string);
        spec.points = (spec.points ?? []).map(f);
        spec.lines = (spec.lines ?? []).map((l: Record<string, unknown>) => ({ ...l, name: f(l.name), values: ((l.values as unknown[]) ?? []).map(f) }));
        if (sameName(spec.source) && opt.rename) spec.source = opt.rename[1];
        setSpec(p, n.attrs.spec as string, spec);
        return false;
      }
    } catch {
      /* kaputte Einstellungen lassen */
      return false;
    }
    return !n.isTextblock;
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

const COLORS: [string | null, string, string][] = [
  [null, 'Keine Farbe', '#F2F3F1'],
  ['#FBE4E1', 'Rot', '#FBE4E1'],
  ['#FCEFD3', 'Gelb', '#FCEFD3'],
  ['#E3F2E8', 'Grün', '#E3F2E8'],
  ['#E4EEF8', 'Blau', '#E4EEF8'],
  ['#EEE6F6', 'Lila', '#EEE6F6']
];

type Ctx = { r: number; c: number; scope: Scope };

/** Longer words may break anywhere, otherwise one link would push the other columns off the page. */
const LONG_WORD = 20;

/** Cell for reading and printing. Unlike an input field it can wrap. */
function CellText({ text, wrap, print, className = '', ...rest }: { text: string; wrap: boolean; print: boolean } & React.HTMLAttributes<HTMLSpanElement>) {
  const long = text.split(/\s/).some((w) => w.length > LONG_WORD);
  return (
    <span
      {...rest}
      className={`kcell kcell-t ${className}${print ? ' print-only' : ''}`}
      style={{ ...rest.style, whiteSpace: wrap ? 'pre-wrap' : 'nowrap', overflowWrap: long ? 'anywhere' : 'break-word' }}
    >
      {text}
    </span>
  );
}

const PAGE_PT = 482; // A4 without margins
/** Font size in pt at which everything that cannot wrap still fits side by side on the page. */
function printSize(columns: { text: string; wrap: boolean }[][]): number {
  const widest = (cells: { text: string; wrap: boolean }[]) =>
    Math.max(2, ...cells.map(({ text, wrap }) => (wrap ? Math.max(...text.split(/\s/).map((w) => Math.min(w.length, LONG_WORD))) : text.length)));
  // 0.6 em per character, 1 em padding per cell
  const em = columns.reduce((sum, cells) => sum + widest(cells) * 0.6 + 1, 0);
  return Math.min(9.5, Math.floor((PAGE_PT / em) * 10) / 10);
}

const EMPTY = newGrid('Tabelle1');

function SheetView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const G = useTable(editor, getPos, node.attrs.grid as string) ?? EMPTY;
  // mit den anderen Tabellen des Dokuments, für Bezüge wie „=Anbieter!B3“
  const { reg } = useRegistry(editor);
  const C = calc(G, reg);
  const editable = useEditable(editor);
  const [active, setActive] = useState<string | null>(null);
  // Was in der gerade bearbeiteten Zelle steht. Der Wert im Dokument kommt erst einen Moment
  // später zurück; ohne diese Kopie springt der Cursor beim Tippen mitten im Text ans Ende.
  const [draft, setDraft] = useState<{ id: string; v: string } | null>(null);
  const [tn, setTn] = useState<string | null>(null);
  const [widths, setWidths] = useState<Record<number, number>>({});
  const fx = useActiveFx(editor);
  const menu = useCtxMenu<Ctx>();
  const flash = useFlash(G.name);
  const box = useRef<HTMLDivElement>(null);
  const tbl = useRef<HTMLTableElement>(null);

  const save = (g: Grid, opt?: { shift?: Shift; rename?: [string, string] }) => {
    const p = getPos();
    if (p != null && editor.isEditable) commitSheet(editor, p, g, opt);
  };
  const edit = (fn: (g: Grid) => void) => {
    const g = clone(G);
    fn(g);
    save(g);
  };
  const withShift = (res: [Grid, Shift] | null) => res && save(res[0], { shift: res[1] });

  const isNumber = (ci: number, row: number) => C.val(ci, row).t === 'num';
  const textAt = (ci: number, row: number) => footnoteText(row === 1 ? G.cols[ci].name : String(C.display(ci, row)));
  const wOf = (ci: number) => widths[ci] ?? G.cols[ci].w ?? defW(ci);
  const tableW = G.cols.reduce((s, _c, ci) => s + wOf(ci), 0) + 36 + (editable ? 28 : 0);

  // Formel-Hervorhebung: Bezüge der aktiven Formel auf diese Tabelle einkreisen
  const isMine = (nm?: string) => (nm ? nm.toLowerCase() === G.name.toLowerCase() : fx?.owner ? fx.owner.toLowerCase() === G.name.toLowerCase() : firstSheet(editor) === G.name);
  const scan = fx && fx.raw.trim().startsWith('=') ? refScan(fx.raw, fx.caret, isMine) : null;
  const ring = (row: number, ci: number) => {
    const c = scan?.ring[row + ':' + ci];
    return c ? { boxShadow: `inset 0 0 0 1.5px rgba(${c.join(',')},0.4)`, background: `rgba(${c.join(',')},0.05)` } : null;
  };

  // Klick auf eine Zelle, während woanders eine Formel geschrieben wird: Bezug einfügen
  const refDown = (e: React.MouseEvent, row: number, ci: number) => {
    const a = getActiveFx(editor);
    if (!a || a.el === e.currentTarget || !a.el.isConnected || !a.raw.trim().startsWith('=') || row < 1) return;
    // In Tabellenzellen nur, wenn die Formel gerade einen Wert erwartet („=“, „+“, „(“ …)
    if (a.owner && !/[=+\-*/(:;]\s*$/.test(a.el.value.slice(0, a.el.selectionStart ?? a.el.value.length))) return;
    e.preventDefault();
    const same = a.owner && a.owner.toLowerCase() === G.name.toLowerCase();
    a.insert((same ? '' : G.name + '!') + LET(ci) + row);
  };

  // Die farbige Formel-Anzeige über der Zelle mit dem Feld mitscrollen, damit der Cursor sichtbar bleibt
  const followScroll = (el: HTMLInputElement) => el.parentElement?.style.setProperty('--sx', `${-el.scrollLeft}px`);

  const keyNav = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const id = e.currentTarget.getAttribute('data-cell');
    if (!id) return;
    const [r, c] = id.split(':').map(Number);
    const move = (dr: number, dc = 0) => {
      const nx = box.current?.querySelector<HTMLInputElement>(`[data-cell="${r + dr}:${c + dc}"]`);
      if (nx) {
        nx.focus();
        nx.select();
        return true;
      }
      return false;
    };
    const el = e.currentTarget;
    // Pfeil links/rechts: am Anfang bzw. Ende des Textes in die Nachbarzelle (wie in einer Tabellenkalkulation)
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const inFormula = el.value.trim().startsWith('=') && getActiveFx(editor)?.el === el;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!move(e.shiftKey ? -1 : 1)) e.currentTarget.blur();
    } else if (e.key === 'ArrowDown') {
      if (move(1)) e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      if (move(-1)) e.preventDefault();
    } else if (e.key === 'ArrowLeft' && atStart && !inFormula && !e.shiftKey) {
      if (move(0, -1)) e.preventDefault();
    } else if (e.key === 'ArrowRight' && atEnd && !inFormula && !e.shiftKey) {
      if (move(0, 1)) e.preventDefault();
    } else if (e.key === 'Escape') e.currentTarget.blur();
  };

  const cellInput = (row: number, ci: number) => {
    const isFoot = row === C.footRow;
    const ri = row - 2;
    const id = row + ':' + ci;
    const focused = active === id;
    const raw = C.rawAt(ci, row);
    const rawStored = isFoot ? G.foot[ci] : G.rows[ri].cells[ci];
    const isF = raw.trim().startsWith('=');
    const st = C.stOf(ri, ci, isFoot) as { bg?: string };
    const r = ring(row, ci);
    const mine = fx && fx.el === document.activeElement && focused ? scan : null;
    const update = (v: string, el: HTMLInputElement) => {
      setDraft({ id, v });
      // „@“ (eigene Zeile) und „#“ (Gesamt) bleiben erhalten, wenn vorher drin
      const tok = isFoot ? '#' : '@';
      if (rawStored != null && String(rawStored).includes(tok) && v.trim().startsWith('='))
        v = v.replace(new RegExp('(^|[^A-Za-z!])([A-Za-z])' + row + '(?![0-9])', 'g'), (_m, pre: string, c: string) => pre + c.toUpperCase() + tok);
      edit((g) => {
        if (isFoot) g.foot[ci] = v;
        else g.rows[ri].cells[ci] = v;
      });
      track(el);
    };
    const track = (el: HTMLInputElement) =>
      trackFx(editor, el, G.name, (t) => {
        const s = el.selectionStart ?? el.value.length;
        const e2 = el.selectionEnd ?? s;
        const nv = el.value.slice(0, s) + t + el.value.slice(e2);
        update(nv, el);
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(s + t.length, s + t.length);
          track(el);
        });
      });
    return (
      <td key={ci} style={{ padding: '2px 4px', background: r?.background ?? st.bg ?? 'transparent', boxShadow: r?.boxShadow ?? 'none', transition: 'box-shadow .12s ease' }}>
        <span style={{ position: 'relative', display: 'block' }}>
          <CellText
            text={textAt(ci, row)}
            wrap={!isNumber(ci, row)}
            print={editable}
            data-cell={editable ? undefined : id}
            style={{ textAlign: C.alOf(ri, ci, isFoot), fontWeight: isFoot ? 600 : 400, color: isF ? '#55524E' : '#1F1E1D' }}
          />
          {editable && (
            <input
              className="kcell"
              type="text"
              data-cell={id}
              value={focused ? (draft?.id === id ? draft.v : raw) : textAt(ci, row)}
              onFocus={(e) => {
                setActive(id);
                setDraft({ id, v: raw });
                track(e.currentTarget);
              }}
              onBlur={(e) => {
                setActive(null);
                setDraft(null);
                if (getActiveFx(editor)?.el === e.currentTarget) setActiveFx(editor, null);
              }}
              onSelect={(e) => {
                followScroll(e.currentTarget);
                if (focused) track(e.currentTarget);
              }}
              onScroll={(e) => followScroll(e.currentTarget)}
              onKeyUp={(e) => followScroll(e.currentTarget)}
              onMouseDown={(e) => refDown(e, row, ci)}
              onChange={(e) => update(fixFnSup(e.target.value), e.target)}
              onKeyDown={keyNav}
              onContextMenu={(e) => menu.open(e, { r: row, c: ci, scope: 'cell' })}
              aria-label={`${G.cols[ci].name || LET(ci)} ${LET(ci)}${row}`}
              title={LET(ci) + row + (isF ? ': ' + raw : '')}
              style={{
                textAlign: focused && isF ? 'left' : C.alOf(ri, ci, isFoot),
                fontWeight: isFoot ? 600 : 400,
                fontFamily: focused && isF ? 'var(--mono)' : 'inherit',
                color: focused && isF && mine ? 'transparent' : isF ? '#55524E' : '#1F1E1D'
              }}
            />
          )}
          {focused && isF && mine && (
            <span aria-hidden="true" className="kfxov">
              <span>
                {mine.segs.map((s, i) => (
                  <span key={i} style={{ color: s.ink }}>
                    {s.t}
                  </span>
                ))}
              </span>
            </span>
          )}
        </span>
      </td>
    );
  };

  // Spaltenbreite ziehen
  const drag = (ci: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = wOf(ci);
    let w = w0;
    const mv = (ev: PointerEvent) => {
      w = Math.max(56, Math.min(560, Math.round(w0 + ev.clientX - x0)));
      setWidths((s) => ({ ...s, [ci]: w }));
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      setWidths({});
      if (w !== w0) edit((g) => (g.cols[ci].w = w));
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const fit = (ci: number) => {
    let mx = String(G.cols[ci].name || '').length * 8.5 + 8;
    for (let r = 2; r <= C.footRow; r++) mx = Math.max(mx, String(C.display(ci, r)).length * 8.2);
    edit((g) => (g.cols[ci].w = Math.max(56, Math.min(560, Math.round(mx + 28)))));
  };

  // Tabellenname
  const renameTable = () => {
    const nv = tn;
    setTn(null);
    if (nv == null || !editable) return;
    const taken = tableNames(editor).filter((n) => n.toLowerCase() === nv.toLowerCase()).length > (nv.toLowerCase() === G.name.toLowerCase() ? 1 : 0);
    if (!nv || nv === G.name) return;
    // Nicht still verwerfen, sondern sagen, warum der Name nicht geht
    if (!NAME_OK.test(nv)) return toast(`„${nv}“ geht als Tabellenname nicht: Er muss mit einem Buchstaben anfangen (z. B. „Anbieter1und1“).`);
    if (taken) return toast(`„${nv}“ gibt es schon als Tabellenname.`);
    const g = clone(G);
    const old = G.name;
    g.name = nv;
    save(g, { rename: [old, nv] });
  };

  // Kontextmenü
  const cx = menu.m;
  const ctxTitle = !cx ? '' : cx.scope === 'col' ? `Spalte ${LET(cx.c)}${G.cols[cx.c]?.name && G.cols[cx.c].name !== 'Spalte ' + LET(cx.c) ? ' · ' + G.cols[cx.c].name : ''}` : cx.scope === 'row' ? (cx.r === C.footRow ? 'Zeile Gesamt' : `Zeile ${cx.r}`) : `Zelle ${LET(cx.c)}${cx.r}`;
  // Aufbau wie skizziert: oben Symbolzeilen (Einfügen, Sortieren, Ausrichten, Format), dann Farben, dann Löschen
  const items: MenuItem[] = [];
  if (cx) {
    const dataRow = cx.r >= 2 && cx.r <= C.nR + 1 ? cx.r - 2 : null;
    const isFootC = cx.r === C.footRow;
    const cur = (key: 'fmt' | 'al') => {
      if (cx.scope === 'col') return key === 'fmt' ? G.cols[cx.c].fmt : G.cols[cx.c].align;
      if (cx.scope === 'row') {
        const vals = G.cols.map((_c, ci) => (key === 'fmt' ? C.fmtOf(dataRow ?? 0, ci, isFootC) : C.alOf(dataRow ?? 0, ci, isFootC)));
        return vals.every((v) => v === vals[0]) ? vals[0] : null;
      }
      return key === 'fmt' ? C.fmtOf(dataRow ?? 0, cx.c, isFootC) : C.alOf(dataRow ?? 0, cx.c, isFootC);
    };
    const ins: MenuIcon[] = [];
    if (cx.scope !== 'col' && dataRow != null)
      ins.push({ label: 'Zeile oberhalb einfügen', d: IC.rowAbove, run: () => withShift(insertRow(G, dataRow)) }, { label: 'Zeile unterhalb einfügen', d: IC.rowBelow, run: () => withShift(insertRow(G, dataRow + 1)) });
    if (cx.scope !== 'row')
      ins.push({ label: 'Spalte links einfügen', d: IC.colLeft, run: () => withShift(insertCol(G, cx.c)) }, { label: 'Spalte rechts einfügen', d: IC.colRight, run: () => withShift(insertCol(G, cx.c + 1)) });
    if (cx.scope === 'col')
      ins.push({ label: 'Aufsteigend sortieren', text: 'A→Z', run: () => withShift(sortCol(G, cx.c, 1, reg)) }, { label: 'Absteigend sortieren', text: 'Z→A', run: () => withShift(sortCol(G, cx.c, -1, reg)) });
    if (ins.length) items.push({ icons: ins });
    const al = cur('al');
    const f = cur('fmt');
    // Ausrichten und Format in einer Zeile, wie skizziert
    items.push({
      icons: [
        ...(
          [
            ['left', 'Links ausrichten', IC.alLeft],
            ['center', 'Zentriert', IC.alCenter],
            ['right', 'Rechts ausrichten', IC.alRight]
          ] as const
        ).map(([a, l, d]): MenuIcon => ({ label: l, d, on: al === a, run: () => save(applyStyle(G, cx, 'al', a)) })),
        ...(
          [
            ['number', 'Format: Text und Zahl', 'Abc'],
            ['percent', 'Format: Prozent', '%'],
            ['eur', 'Format: Buchhaltung', '€']
          ] as const
        ).map(([v, l, t]): MenuIcon => ({ label: l, text: t, on: f === v || (v === 'number' && f === 'text'), run: () => save(applyStyle(G, cx, 'fmt', v)) }))
      ]
    });
    items.push({ sep: true }, { swatches: COLORS.map(([, label, bg]) => ({ color: bg, label: 'Hintergrund ' + label })), pick: (i) => save(applyStyle(G, cx, 'bg', COLORS[i][0])), soft: true });
    const del: MenuItem[] = [];
    if (cx.scope !== 'col' && dataRow != null && C.nR > 1) del.push({ label: 'Zeile löschen', run: () => withShift(deleteRow(G, dataRow)), ink: '#A33A2B' });
    if (cx.scope !== 'row' && G.cols.length > 1) del.push({ label: 'Spalte löschen', run: () => withShift(deleteCol(G, cx.c)), ink: '#A33A2B' });
    if (del.length) items.push({ sep: true }, ...del);
  }

  const rows = [...G.rows.map((_r, ri) => ri + 2), C.footRow];

  // Lesen: breite Tabellen wie im Druck leicht verkleinern, damit sie aufs Blatt passen (nichts abgeschnitten)
  useLayoutEffect(() => {
    const t = tbl.current;
    const b = box.current;
    if (!t || !b) return;
    if (editable) {
      t.style.removeProperty('zoom');
      return;
    }
    const fit = () => {
      t.style.setProperty('zoom', '1');
      const need = t.offsetWidth;
      const have = b.clientWidth;
      if (need > have + 1 && have > 0) t.style.setProperty('zoom', String(Math.max(0.5, (have / need) * 0.99)));
      b.scrollLeft = 0;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    return () => ro.disconnect();
  }, [editable, G]);

  return (
    <NodeViewWrapper
      className={`kmod${editable ? '' : ' kro'}`}
      data-block="table"
      contentEditable={false}
      onBlur={(e: React.FocusEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget) && updateCopies(editor)}
    >
      {editable && <ModBar label="Tabelle" editor={editor} getPos={getPos} onRemove={deleteNode} />}
      {editable ? (
        <label className="kname-l">
          Tabellenname
          <input
            className="kname"
            type="text"
            value={tn ?? G.name}
            onChange={(e) => setTn(e.target.value.replace(/[^A-Za-z0-9ÄÖÜäöüß_]/g, ''))}
            onBlur={renameTable}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setTn(null);
                setTimeout(() => (e.target as HTMLInputElement).blur(), 0);
              }
            }}
            aria-label="Tabellenname für Bezüge"
            title={`So heißt die Tabelle in Formeln, z. B. ${G.name}!D3. Muss mit einem Buchstaben beginnen und eindeutig sein.`}
          />
        </label>
      ) : null}
      <div style={{ position: 'relative' }}>
        <div className="kgrid" ref={box}>
          <table
            ref={tbl}
            style={{
              width: editable ? tableW : '100%',
              tableLayout: editable ? 'fixed' : 'auto',
              borderCollapse: 'collapse',
              fontSize: 14,
              fontVariantNumeric: 'tabular-nums',
              ['--print' as string]: printSize(G.cols.map((_c, ci) => [1, ...rows].map((r) => ({ text: textAt(ci, r), wrap: !isNumber(ci, r) })))) + 'pt'
            }}
          >
            <thead>
              {editable && (
                <tr className="kletters">
                  <th aria-hidden="true" style={{ width: 28, padding: 0 }} />
                  {G.cols.map((_c, ci) => (
                    <th
                      key={ci}
                      onContextMenu={(e) => menu.open(e, { r: 1, c: ci, scope: 'col' })}
                      title={`Spalte ${LET(ci)} · Rechtsklick für die ganze Spalte`}
                      style={{ width: wOf(ci) }}
                    >
                      {LET(ci)}
                    </th>
                  ))}
                  <th style={{ width: 36, padding: 0 }} />
                </tr>
              )}
              <tr style={{ background: '#E8E8E4' }}>
                {editable && <th aria-hidden="true" style={{ width: 28, padding: 0, background: '#F2F3F1' }} />}
                {G.cols.map((col, ci) => (
                  <th key={ci} style={{ position: 'relative', width: editable ? wOf(ci) : undefined, boxSizing: 'border-box', padding: '2px 4px', fontWeight: 500, background: G.headSt[ci]?.bg ?? '#E8E8E4' }}>
                    {editable && (
                      <span
                        className="kresize"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Breite von Spalte ${LET(ci)} ändern`}
                        title="Ziehen zum Anpassen · Doppelklick: passend"
                        onPointerDown={drag(ci)}
                        onDoubleClick={() => fit(ci)}
                      />
                    )}
                    <CellText className="khead" text={textAt(ci, 1)} wrap print={editable} style={{ textAlign: col.align }} />
                    {editable && (
                      <input
                        className="kcell khead"
                        type="text"
                        data-cell={'1:' + ci}
                        value={draft?.id === '1:' + ci ? draft.v : textAt(ci, 1)}
                        onFocus={() => setDraft({ id: '1:' + ci, v: col.name })}
                        onBlur={() => setDraft(null)}
                        onChange={(e) => {
                          const v = fixFnSup(e.target.value);
                          setDraft({ id: '1:' + ci, v });
                          edit((g) => (g.cols[ci].name = v));
                        }}
                        onKeyDown={keyNav}
                        onMouseDown={(e) => refDown(e, 1, ci)}
                        onContextMenu={(e) => menu.open(e, { r: 1, c: ci, scope: 'col' })}
                        aria-label={`Spalte ${LET(ci)}`}
                        title={`Spalte ${LET(ci)} · Rechtsklick für Optionen`}
                        style={{ textAlign: col.align }}
                      />
                    )}
                  </th>
                ))}
                <th style={{ width: 36, padding: 0 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isFoot = row === C.footRow;
                const ri = row - 2;
                const k = isFoot ? '' : G.rows[ri].k;
                return (
                  <tr key={isFoot ? 'foot' : k} className="krow" style={{ borderTop: isFoot ? '2px solid #1F1E1D' : '1px solid #DFDED9', background: flash === k ? 'rgba(46,98,184,0.08)' : 'transparent' }}>
                    {editable && (
                      <td
                        className="kgut"
                        onContextMenu={(e) => menu.open(e, { r: row, c: 0, scope: 'row' })}
                        onClick={(e) => menu.open(e, { r: row, c: 0, scope: 'row' })}
                        title={`Zeile ${row} · Rechtsklick für die ganze Zeile`}
                      >
                        {row}
                      </td>
                    )}
                    {G.cols.map((_c, ci) => cellInput(row, ci))}
                    <td style={{ padding: '2px 4px', textAlign: 'center' }}>
                      {editable && !isFoot && G.rows.length > 1 && (
                        <button className="kb kdel" onClick={() => withShift(deleteRow(G, ri))} aria-label={`Zeile ${row} löschen`}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                            <path d="M6 6l12 12M18 6L6 18" />
                          </svg>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {cx && <CtxMenu x={cx.x} y={cx.y} label="Tabelle" title={ctxTitle} items={items} onClose={menu.close} />}
      <div className="kmodfoot">
        {editable && (
          <span className="knp" style={{ display: 'flex', gap: 4, marginLeft: -10 }}>
            <button className="kb kaddrc" onClick={() => withShift(insertRow(G, G.rows.length))}>
              + Zeile
            </button>
            <button className="kb kaddrc" onClick={() => withShift(insertCol(G, G.cols.length))}>
              + Spalte
            </button>
          </span>
        )}
        <Note value={G.note ?? ''} editable={editable} onSave={(v) => edit((g) => (g.note = v))} placeholder="Quelle: …" />
      </div>
    </NodeViewWrapper>
  );
}

/** Quelle/Bildunterschrift unter einem Modul, direkt bearbeitbar. */
export function Note({ value, editable, onSave, placeholder }: { value: string; editable: boolean; onSave: (v: string) => void; placeholder: string }) {
  const [v, setV] = useState<string | null>(null);
  if (!editable) return value ? <p className="kqed">{value}</p> : null;
  return (
    <input
      className="kqed kqin"
      value={v ?? value}
      placeholder={placeholder}
      size={Math.max(placeholder.length, (v ?? value).length) + 1}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v != null && v !== value) onSave(v);
        setV(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      aria-label="Quelle"
    />
  );
}

/** Name der ersten Tabelle im Dokument (Bezüge ohne Namen zeigen dorthin). */
function firstSheet(editor: Editor) {
  return tableNames(editor)[0] ?? '';
}

// „In Tabelle zeigen“ aus dem Diagramm: hinblättern und die Zeile kurz einfärben
const flashSubs = new Set<() => void>();
let flashing: { name: string; k: string } | null = null;
export function showRow(editor: Editor, name: string, k: string) {
  const table = tables(editor).find((t) => t.grid.name.toLowerCase() === name.toLowerCase());
  if (!table) return;
  const dom = editor.view.nodeDOM(table.pos) as HTMLElement | null;
  const el = dom?.querySelector(`[data-cell="${table.grid.rows.findIndex((r) => r.k === k) + 2}:0"]`);
  if (el) {
    const off = (document.querySelector('.khdr')?.getBoundingClientRect().height ?? 64) + 80;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off), behavior: 'smooth' });
  }
  flashing = { name, k };
  flashSubs.forEach((f) => f());
  setTimeout(() => {
    if (flashing?.k === k) {
      flashing = null;
      flashSubs.forEach((f) => f());
    }
  }, 1600);
}
function useFlash(name: string) {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((x) => x + 1);
    flashSubs.add(f);
    return () => void flashSubs.delete(f);
  }, []);
  return flashing && flashing.name.toLowerCase() === name.toLowerCase() ? flashing.k : null;
}

export const Sheet = Node.create({
  name: 'sheet',
  group: 'block',
  atom: true,
  draggable: false,
  selectable: true,
  addAttributes() {
    return {
      grid: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-grid') ?? '',
        renderHTML: (a) => ({ 'data-grid': a.grid })
      }
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-sheet]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-sheet': '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(SheetView, { stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop') });
  },
  addProseMirrorPlugins() {
    const { editor } = this;
    const update = () => (updateCopies(editor), false);
    const fresh = (content: Fragment): Fragment => {
      const out: PMNode[] = [];
      content.forEach((n) => {
        if (n.type.name === 'sheet') out.push(n.type.create({ ...n.attrs, grid: freshTable(n.attrs.grid as string) }));
        else out.push(n.isTextblock ? n : n.copy(fresh(n.content)));
      });
      return Fragment.from(out);
    };
    return [
      new Plugin({
        key: new PluginKey('sheetCopy'),
        props: {
          // What is copied is the node, so it has to be up to date
          handleDOMEvents: { copy: update, cut: update, dragstart: update },
          transformPasted: (slice) => new Slice(fresh(slice.content), slice.openStart, slice.openEnd)
        }
      })
    ];
  },
  addCommands() {
    return {
      insertSheet:
        () =>
        ({ editor, commands }) => {
          const used = new Set(tableNames(editor).map((n) => n.toLowerCase()));
          let n = 1;
          while (used.has(('Tabelle' + n).toLowerCase())) n++;
          return commands.insertContent([
            { type: this.name, attrs: { grid: freshTable(JSON.stringify(newGrid('Tabelle' + n))) } },
            { type: 'paragraph' }
          ]);
        }
    };
  }
});
