// Graph (Liniendiagramm) als Modul im Dokument. Die Werte stehen im Graph selbst: Punkte auf der
// X-Achse (z. B. Monate) und eine oder mehrere Linien. Ein Wert ist eine Zahl oder eine Formel auf
// eine Tabelle („=Anbieter!B3“). Einstellen über das Regler-Symbol: Werte-Tabelle, Legende, Quelle.
import { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { de, isTextCol, fxNum, fxText, parseGrid, rid } from './sheetEngine';
import { CtxMenu, DataOverlay, getActiveFx, IC, ModBar, setActiveFx, trackFx, useCtxMenu, useEditable, useRegistry, type MenuIcon, type MenuItem } from './modules';
import { flashRow, Note } from './sheet';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linechart: { insertLineChart: () => ReturnType };
  }
}

type Line = { id: string; name: string; color: number; values: string[] };
/** source: leer = eigene Werte, sonst Name der Tabelle, aus der der Graph liest */
/** byRow: bei Tabellen ist jede Zeile eine Linie (Legende aus Spalte A, Punkte aus der Kopfzeile) */
/** hidden: über die Legende ausgeblendete Linien (ids), gilt auch im Export */
type LSpec = { points: string[]; lines: Line[]; legend: boolean; zero: boolean; note: string; source: string; tcol?: Record<string, number>; byRow?: boolean; hidden?: string[] };

const COLORS = ['#2E62B8', '#3E9B62', '#C98A1E', '#8A5CC2', '#C0504D', '#55524E'];
const COLNAMES = ['Blau', 'Grün', 'Amber', 'Lila', 'Rot', 'Grau'];

const blank = (): LSpec => ({
  points: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun'],
  lines: [{ id: 'l' + rid(), name: 'Reihe 1', color: 0, values: ['', '', '', '', '', ''] }],
  legend: true,
  zero: true,
  note: '',
  source: ''
});

function parse(s: unknown): LSpec {
  if (typeof s !== 'string' || !s) return blank();
  try {
    const o = JSON.parse(s);
    const points: string[] = Array.isArray(o.points) ? o.points.map(String) : [];
    const lines: Line[] = Array.isArray(o.lines) ? o.lines : [];
    return { points, lines: lines.map((l) => ({ ...l, values: points.map((_p, i) => String(l.values?.[i] ?? '')) })), legend: o.legend !== false, zero: o.zero !== false, note: o.note ?? '', source: o.source ?? '', tcol: o.tcol ?? {}, byRow: !!o.byRow, hidden: Array.isArray(o.hidden) ? o.hidden : [] };
  } catch {
    return blank();
  }
}

/** Graph-Daten aus einer Tabelle: Spalte A = Punkte, jede Zahlenspalte = eine Linie (ohne Gesamt-Zeile). */
function fromTable(editor: Editor, name: string, byRow = false): { points: string[]; lines: Line[]; rowsK: string[] } | null {
  let g: ReturnType<typeof parseGrid> = null;
  editor.state.doc.forEach((n) => {
    if (!g && n.type.name === 'sheet') {
      const x = parseGrid(n.attrs.grid as string);
      if (x && x.name.toLowerCase() === name.toLowerCase()) g = x;
    }
  });
  const G = g as ReturnType<typeof parseGrid>;
  if (!G) return null;
  const N = G.name + '!';
  const rows = G.rows.map((_r, ri) => ri + 2);
  const L = (ci: number) => String.fromCharCode(65 + ci);
  if (byRow) {
    // jede Zeile eine Linie, die Zahlenspalten sind die Punkte (Beschriftung aus der Kopfzeile)
    const cols = G.cols.map((c, ci) => ({ c, ci })).filter(({ ci }) => ci > 0 && !isTextCol(G, ci));
    return {
      points: cols.map(({ ci }) => `=${N}${L(ci)}1`),
      lines: rows.map((r, k) => ({ id: 'r' + G.rows[k].k, name: `=${N}A${r}`, color: k % COLORS.length, values: cols.map(({ ci }) => `=${N}${L(ci)}${r}`) })),
      rowsK: G.rows.map((r) => r.k)
    };
  }
  const lines: Line[] = [];
  G.cols.forEach((c, ci) => {
    if (ci === 0 || isTextCol(G, ci)) return;
    lines.push({ id: 't' + ci, name: c.name || 'Spalte ' + (ci + 1), color: (lines.length) % COLORS.length, values: rows.map((r) => `=${N}${String.fromCharCode(65 + ci)}${r}`) });
  });
  return { points: rows.map((r) => `=${N}A${r}`), lines, rowsK: G.rows.map((r) => r.k) };
}

/** Runde Achsenschritte (1, 2, 2,5, 5 × 10ⁿ). */
function niceStep(range: number, n = 4) {
  const raw = range / n || 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Kleines Eingabefeld direkt an einer Stelle im Graph (wie eine Tabellenzelle). */
function InlineField({ editor, left, top, width, value, align, onChange, onEnter, onDone, label }: {
  editor: Editor; left: number; top: number; width: number; value: string; align: 'left' | 'right' | 'center'; label: string;
  onChange: (v: string) => void; onEnter?: () => void; onDone: () => void;
}) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  // „=“ wie in der Tabelle: Zellen anklicken fügt den Bezug an der Cursorstelle ein
  const track = (el: HTMLInputElement) =>
    trackFx(editor, el, null, (t) => {
      const a = el.selectionStart ?? el.value.length;
      const b = el.selectionEnd ?? a;
      const nv = el.value.slice(0, a) + t + el.value.slice(b);
      setV(nv);
      onChange(nv);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(a + t.length, a + t.length);
        track(el);
      });
    });
  useEffect(
    () => () => {
      const el = ref.current;
      if (el && getActiveFx(editor)?.el === el) setActiveFx(editor, null);
    },
    [editor]
  );
  // nur beim Öffnen markieren (das Feld wandert beim Tippen mit dem Punkt mit)
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="kcell klc-in"
      aria-label={label}
      value={v}
      spellCheck={false}
      onChange={(e) => {
        setV(e.target.value);
        onChange(e.target.value);
        track(e.target);
      }}
      onFocus={(e) => track(e.currentTarget)}
      onSelect={(e) => track(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (onEnter) onEnter();
          else onDone();
        } else if (e.key === 'Escape') onDone();
      }}
      onBlur={(e) => {
        if (getActiveFx(editor)?.el === e.currentTarget) setActiveFx(editor, null);
        onDone();
      }}
      style={{ position: 'absolute', left, top, width, textAlign: align, fontFamily: v.trim().startsWith('=') ? 'var(--mono)' : undefined }}
    />
  );
}

function LineChartView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const stored = parse(node.attrs.spec);
  const { reg, names } = useRegistry(editor);
  const editable = useEditable(editor);
  // eigene Kopie beim Tippen, damit nichts springt; geschrieben wird kurz danach
  const [loc, setLoc] = useState<LSpec | null>(null);
  const spec = loc ?? stored;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // gerade bearbeitete Stelle: Wert (Linie li, Punkt i), Beschriftung (li = -1) oder Name (i = -1)
  const [edit, setEdit] = useState<{ li: number; i: number } | null>(null);
  const menu = useCtxMenu<{ li: number; i: number }>();
  const svgRef = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(1);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setK(el.getBoundingClientRect().width / 720));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const write = (s: LSpec) => {
    const p = getPos();
    if (p == null || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'spec', JSON.stringify(s)));
  };
  const save = (s: LSpec) => {
    setLoc(s);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      write(s);
      setLoc(null);
    }, 300);
  };
  const now = (s: LSpec) => {
    clearTimeout(timer.current);
    setLoc(null);
    write(s);
  };

  // Daten: eigene Werte oder aus einer Tabelle
  const tab = spec.source ? fromTable(editor, spec.source, spec.byRow) : null;
  const points = tab ? tab.points : spec.points;
  // Namen dürfen Formeln sein („=Tabelle1!A2“), angezeigt wird der Text
  const lines = tab
    ? tab.lines.map((l, j) => ({ ...l, name: fxText(l.name, reg) || l.name, color: spec.tcol?.[l.id] ?? j % COLORS.length }))
    : spec.lines.map((l) => ({ ...l, name: l.name.trim().startsWith('=') ? fxText(l.name, reg) : l.name }));
  const own = !tab;

  // Ausblenden über die Legende: beim Bearbeiten im Dokument gespeichert, beim Lesen nur für diese Ansicht
  const [localHidden, setLocalHidden] = useState<string[] | null>(null);
  const hiddenIds = editable ? (spec.hidden ?? []) : (localHidden ?? spec.hidden ?? []);
  const isHidden = (id: string) => hiddenIds.includes(id);
  const toggleLine = (id: string) => {
    const next = isHidden(id) ? hiddenIds.filter((x) => x !== id) : [...hiddenIds, id];
    if (editable) now({ ...spec, hidden: next });
    else setLocalHidden(next);
  };
  const vals = lines.map((l) => (isHidden(l.id) ? l.values.map(() => null) : l.values.map((v) => fxNum(v, reg))));
  const flat = vals.flat().filter((v): v is number => v != null && !isNaN(v));
  const has = flat.length > 0;
  let lo = has ? Math.min(...flat) : 0;
  let hi = has ? Math.max(...flat) : 1;
  if (spec.zero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (hi === lo) hi = lo + 1;
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(+t.toFixed(10));

  const W = 720;
  const H = 280;
  const L = 56;
  const R = 16;
  const T = 14;
  const B = 34;
  const n = points.length;
  const x = (i: number) => (n <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const fmt = (v: number) => de(v, Math.abs(step) < 1 ? 2 : Math.abs(v) >= 1000 ? 0 : 1);
  const labels = points.map((p) => fxText(p, reg));
  const every = Math.max(1, Math.ceil(n / 12));

  // Ändern (nur eigene Werte; bei Tabellen nur Farben)
  const withLines = (f: (ls: Line[]) => Line[]) => save({ ...spec, lines: f(spec.lines) });
  const setVal = (li: number, i: number, v: string) => withLines((ls) => ls.map((l, j) => (j === li ? { ...l, values: l.values.map((x0, q) => (q === i ? v : x0)) } : l)));
  const setName = (li: number, v: string) => withLines((ls) => ls.map((l, j) => (j === li ? { ...l, name: v } : l)));
  const setPoint = (i: number, v: string) => save({ ...spec, points: spec.points.map((q, j) => (j === i ? v : q)) });
  const setColor = (li: number, c: number) =>
    own ? now({ ...spec, lines: spec.lines.map((l, j) => (j === li ? { ...l, color: c } : l)) }) : now({ ...spec, tcol: { ...spec.tcol, [lines[li].id]: c } });
  const insPoint = (at: number) =>
    now({ ...spec, points: [...spec.points.slice(0, at), '', ...spec.points.slice(at)], lines: spec.lines.map((l) => ({ ...l, values: [...l.values.slice(0, at), '', ...l.values.slice(at)] })) });
  const delPoint = (i: number) => now({ ...spec, points: spec.points.filter((_p, j) => j !== i), lines: spec.lines.map((l) => ({ ...l, values: l.values.filter((_v, j) => j !== i) })) });
  const addLine = () => {
    now({ ...spec, lines: [...spec.lines, { id: 'l' + rid(), name: 'Reihe ' + (spec.lines.length + 1), color: spec.lines.length % COLORS.length, values: spec.points.map(() => '') }] });
    setEdit({ li: spec.lines.length, i: -1 });
  };
  const delLine = (li: number) => now({ ...spec, lines: spec.lines.filter((_l, j) => j !== li) });
  const setSource = (src: string) => {
    setEdit(null);
    // von einer Tabelle zu eigenen Werten: Formeln übernehmen, damit Änderungen dort weiter ankommen
    if (!src && tab) {
      now({
        ...spec,
        source: '',
        points: [...tab.points],
        lines: lines.map((l, li) => ({ id: 'l' + rid(), name: tab.lines[li].name, color: l.color, values: [...tab.lines[li].values] })),
        note: spec.note || `Quelle: „${spec.source}“`
      });
      return;
    }
    now({ ...spec, source: src });
  };

  // Rechtsklick: was an der Stelle geht, darunter die Einstellungen des Graphen
  const menuItems = (li: number, i: number, fromLegend = false): MenuItem[] => {
    const out: MenuItem[] = [];
    if (i >= 0 && own) {
      const ic: MenuIcon[] = [
        { label: 'Punkt davor einfügen', d: IC.before, run: () => insPoint(i) },
        { label: 'Punkt danach einfügen', d: IC.after, run: () => insPoint(i + 1) }
      ];
      if (spec.points.length > 1) ic.push({ label: 'Punkt löschen', d: IC.trash, danger: true, run: () => delPoint(i) });
      ic.push({ label: 'Linie umbenennen', d: IC.pencil, run: () => setEdit({ li, i: -1 }) });
      out.push({ icons: ic });
    }
    if (i >= 0 && !own && tab) out.push({ label: 'In Tabelle zeigen', run: () => flashRow(spec.source, tab.rowsK[spec.byRow ? Math.max(0, li) : i]) });
    if (li >= 0 && lines[li]) {
      out.push({ sep: true }, { head: lines[li].name || 'Linie' });
      out.push({ swatches: COLORS.map((c, j) => ({ color: c, label: 'Farbe ' + COLNAMES[j], on: lines[li].color === j })), pick: (j) => setColor(li, j) });
      if (own && fromLegend) out.push({ label: 'Linie umbenennen', run: () => setEdit({ li, i: -1 }) });
      if (own && spec.lines.length > 1) out.push({ label: 'Linie löschen', run: () => delLine(li), ink: '#A33A2B' });
    }
    if (own) out.push({ sep: true }, { label: 'Neue Linie', run: addLine }, { label: 'Neuer Punkt am Ende', run: () => insPoint(spec.points.length) });
    out.push({ sep: true }, { head: 'Achse' }, { label: 'Ab 0', on: spec.zero, run: () => now({ ...spec, zero: true }) }, { label: 'Passend zu den Werten', on: !spec.zero, run: () => now({ ...spec, zero: false }) });
    out.push({ sep: true }, { label: 'Legende', on: spec.legend, run: () => now({ ...spec, legend: !spec.legend }) });
    // erste Trennlinie weglassen, wenn oben nichts steht
    while (out.length && 'sep' in out[0]) out.shift();
    return out;
  };
  // Menü in der Leiste: nur woher die Daten kommen
  const dataItems = (): MenuItem[] => {
    const out: MenuItem[] = [{ label: 'Eigene Werte', on: own, run: () => setSource('') }];
    for (const nm of names) out.push({ label: 'Aus „' + nm + '“', on: spec.source === nm, run: () => setSource(nm) });
    if (!own) out.push({ sep: true }, { head: 'Legende aus' }, { label: 'Kopfzeile', on: !spec.byRow, run: () => now({ ...spec, byRow: false }) }, { label: 'Spalte A', on: !!spec.byRow, run: () => now({ ...spec, byRow: true }) });
    return out;
  };

  const aria = lines.map((l, li) => `${l.name}: ` + labels.map((p, i) => `${p} ${vals[li][i] != null && !isNaN(vals[li][i]!) ? fmt(vals[li][i]!) : '–'}`).join(', ')).join('; ');
  const m = menu.m;

  // Lage des Eingabefelds
  const field = (() => {
    if (!edit || !editable) return null;
    if (edit.i >= 0 && edit.li >= 0) {
      if (!own) return null;
      const v = vals[edit.li]?.[edit.i];
      const yy = v != null && !isNaN(v) ? y(v) : y(lo);
      return { left: Math.max(0, x(edit.i) * k - 50), top: yy * k - 40, width: 100 };
    }
    if (edit.li < 0 && edit.i >= 0 && own) return { left: Math.max(0, x(edit.i) * k - 50), top: (H - 26) * k, width: 100 };
    return null;
  })();

  return (
    <NodeViewWrapper className={`kmod${editable ? '' : ' kro'}`} data-block="linechart" contentEditable={false}>
      {editable && (
        <ModBar
          label="Graph"
          editor={editor}
          getPos={getPos}
          onRemove={deleteNode}
          extra={
            <button
              className="kb"
              aria-label="Daten des Graphen"
              title="Daten: woher die Werte kommen"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                menu.openAt(r.left, r.bottom, { li: -9, i: -1 });
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={IC.table} />
              </svg>
            </button>
          }
        />
      )}
      {m && m.li === -9 && <DataOverlay label="Daten des Graphen" items={dataItems()} onClose={menu.close} />}
      <figure className="kfig kline" style={{ position: 'relative' }} onContextMenu={(e) => editable && menu.open(e, { li: -1, i: -1 }, 260, 520)}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={'Graph. ' + aria} style={{ display: 'block', overflow: 'visible' }}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === lo ? '#CFCBC5' : '#DCD9D4'} strokeWidth={1} />
              <text x={L - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="#6B6863" fontFamily="var(--mono)">
                {fmt(t)}
              </text>
            </g>
          ))}
          {labels.map((p, i) =>
            i % every === 0 || i === n - 1 || (editable && own) ? (
              <text
                key={i}
                className={editable && own ? 'klc-lab' : undefined}
                x={x(i)}
                y={H - 10}
                textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}
                fontSize="12"
                fill={p ? '#55524E' : '#B5B1AB'}
                fontWeight="500"
                onClick={() => editable && own && setEdit({ li: -1, i })}
                style={{ cursor: editable && own ? 'text' : undefined }}
              >
                {p || (editable && own ? 'Punkt ' + (i + 1) : '')}
              </text>
            ) : null
          )}
          {lines.map((l, li) => {
            if (isHidden(l.id)) return null;
            const c = COLORS[l.color] ?? COLORS[0];
            const segs: string[] = [];
            let cur = '';
            vals[li].forEach((v, i) => {
              if (v == null || isNaN(v)) {
                if (cur) segs.push(cur);
                cur = '';
                return;
              }
              cur += (cur ? ' L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
            });
            if (cur) segs.push(cur);
            return (
              <g key={l.id}>
                {segs.map((d, q) => (
                  <path key={q} d={d} fill="none" stroke={c} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                ))}
                {vals[li].map((v, i) => {
                  const ok = v != null && !isNaN(v);
                  if (!ok && !(editable && own)) return null;
                  const cy = ok ? y(v!) : y(lo);
                  const on = edit?.li === li && edit.i === i;
                  return (
                    <g key={i} className={ok ? undefined : 'klc-empty'}>
                      <circle cx={x(i)} cy={cy} r={on ? 5 : n > 24 ? 2.2 : 3.4} fill={on ? c : '#F2F3F1'} stroke={c} strokeWidth="2" strokeDasharray={ok ? undefined : '2 2'}>
                        <title>{`${l.name} · ${labels[i]}: ${ok ? de(v!, 2) : 'kein Wert'}`}</title>
                      </circle>
                      {editable && (
                        <circle
                          cx={x(i)}
                          cy={cy}
                          r={11}
                          fill="transparent"
                          style={{ cursor: own ? 'text' : 'pointer' }}
                          onClick={() => own && setEdit({ li, i })}
                          onContextMenu={(e) => {
                            e.stopPropagation();
                            menu.open(e, { li, i }, 260, 560);
                          }}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
          {!has && (
            <text x={(L + W - R) / 2} y={(T + H - B) / 2 - 24} textAnchor="middle" fontSize="13" fill="#8A867F">
              {editable ? (own ? 'Punkt anklicken und Wert tippen · Rechtsklick für mehr' : 'Die Tabelle hat noch keine Zahlen') : 'Noch keine Werte'}
            </text>
          )}
        </svg>

        {field && edit && (
          <InlineField
                editor={editor}
            key={edit.li + ':' + edit.i}
            left={field.left}
            top={field.top}
            width={field.width}
            align={edit.li < 0 ? 'center' : 'right'}
            label={edit.li < 0 ? 'Beschriftung Punkt ' + (edit.i + 1) : `${lines[edit.li]?.name}, ${labels[edit.i]}`}
            value={edit.li < 0 ? spec.points[edit.i] ?? '' : spec.lines[edit.li]?.values[edit.i] ?? ''}
            onChange={(v) => (edit.li < 0 ? setPoint(edit.i, v) : setVal(edit.li, edit.i, v))}
            onEnter={() => {
              // wie in der Tabelle: Enter springt weiter
              if (edit.i < spec.points.length - 1) setEdit({ li: edit.li, i: edit.i + 1 });
              else setEdit(null);
            }}
            onDone={() => setEdit(null)}
          />
        )}

        {m && m.li !== -9 && <CtxMenu x={m.x} y={m.y} label="Graph" title={m.i >= 0 ? `${lines[m.li]?.name ?? ''} · ${labels[m.i] ?? ''}` : 'Graph'} items={menuItems(m.li, Math.max(-1, m.i), m.i === -2)} onClose={menu.close} />}

        <div className="kmodfoot" style={{ marginTop: 10 }}>
          {editable && own && (
            <span className="knp" style={{ display: 'flex', gap: 4, marginLeft: -10 }}>
              <button className="kb kaddrc" onClick={() => insPoint(spec.points.length)}>
                + Punkt
              </button>
              <button className="kb kaddrc" onClick={addLine}>
                + Linie
              </button>
            </span>
          )}
          {spec.legend && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: '#55524E' }}>
              {lines.map((l, li) => (
                <span
                  key={l.id}
                  className={isHidden(l.id) ? 'klc-leg klc-off' : 'klc-leg'}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onContextMenu={(e) => editable && (e.stopPropagation(), menu.open(e, { li, i: -2 }, 260, 520))}
                >
                  <button
                    type="button"
                    className="kb klc-legbtn"
                    aria-pressed={!isHidden(l.id)}
                    aria-label={(isHidden(l.id) ? 'Einblenden: ' : 'Ausblenden: ') + l.name}
                    title={isHidden(l.id) ? 'Linie einblenden' : 'Linie ausblenden'}
                    onClick={() => toggleLine(l.id)}
                  >
                    <span aria-hidden="true" className="klegdot" style={{ background: COLORS[l.color] }} />
                  </button>
                  {editable && own && edit?.li === li && edit.i === -1 ? (
                    <input
                      className="klegin"
                      autoFocus
                      value={spec.lines[li]?.name ?? ''}
                      onChange={(e) => setName(li, e.target.value)}
                      onBlur={() => setEdit(null)}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setEdit(null)}
                      aria-label="Name der Linie"
                    />
                  ) : (
                    <span
                      onClick={() => (editable && own ? setEdit({ li, i: -1 }) : toggleLine(l.id))}
                      style={{ cursor: editable && own ? 'text' : 'pointer' }}
                    >
                      {l.name}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
          <Note value={spec.note || (tab ? `Quelle: „${spec.source}“` : '')} editable={editable} onSave={(v) => save({ ...spec, note: v })} placeholder="Quelle: …" />
        </div>
      </figure>
    </NodeViewWrapper>
  );
}

export const LineChart = Node.create({
  name: 'linechart',
  group: 'block',
  atom: true,
  draggable: false,
  selectable: true,
  addAttributes() {
    return {
      spec: { default: '', parseHTML: (el) => el.getAttribute('data-spec') ?? '', renderHTML: (a) => ({ 'data-spec': a.spec }) },
      fresh: { default: false, rendered: false }
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-linechart]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-linechart': '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(LineChartView, { stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop') });
  },
  addCommands() {
    return {
      insertLineChart:
        () =>
        ({ commands }) =>
          commands.insertContent([{ type: this.name, attrs: { spec: JSON.stringify(blank()), fresh: true } }, { type: 'paragraph' }])
    };
  }
});
