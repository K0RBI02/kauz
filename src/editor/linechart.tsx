// Graph (Liniendiagramm) als Modul im Dokument. Die Werte stehen im Graph selbst: Punkte auf der
// X-Achse (z. B. Monate) und eine oder mehrere Linien. Ein Wert ist eine Zahl oder eine Formel auf
// eine Tabelle („=Anbieter!B3“). Einstellen über das Regler-Symbol: Werte-Tabelle, Legende, Quelle.
import { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { de, fxNum, fxText, parseGrid, rid } from './sheetEngine';
import { ModBar, useEditable, useRegistry } from './modules';
import { flashRow, Note } from './sheet';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linechart: { insertLineChart: () => ReturnType };
  }
}

type Line = { id: string; name: string; color: number; values: string[] };
/** source: leer = eigene Werte, sonst Name der Tabelle, aus der der Graph liest */
/** byRow: bei Tabellen ist jede Zeile eine Linie (Legende aus Spalte A, Punkte aus der Kopfzeile) */
type LSpec = { points: string[]; lines: Line[]; legend: boolean; zero: boolean; note: string; source: string; tcol?: Record<string, number>; byRow?: boolean };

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
    return { points, lines: lines.map((l) => ({ ...l, values: points.map((_p, i) => String(l.values?.[i] ?? '')) })), legend: o.legend !== false, zero: o.zero !== false, note: o.note ?? '', source: o.source ?? '', tcol: o.tcol ?? {}, byRow: !!o.byRow };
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
    const cols = G.cols.map((c, ci) => ({ c, ci })).filter(({ c, ci }) => ci > 0 && c.fmt !== 'text');
    return {
      points: cols.map(({ ci }) => `=${N}${L(ci)}1`),
      lines: rows.map((r, k) => ({ id: 'r' + G.rows[k].k, name: `=${N}A${r}`, color: k % COLORS.length, values: cols.map(({ ci }) => `=${N}${L(ci)}${r}`) })),
      rowsK: G.rows.map((r) => r.k)
    };
  }
  const lines: Line[] = [];
  G.cols.forEach((c, ci) => {
    if (ci === 0 || c.fmt === 'text') return;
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

function LineChartView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const stored = parse(node.attrs.spec);
  const { reg, names } = useRegistry(editor);
  const editable = useEditable(editor);
  const [cfg, setCfg] = useState(false);
  // eigene Kopie beim Bearbeiten, damit der Cursor in den Feldern nicht springt
  const [loc, setLoc] = useState<LSpec | null>(null);
  const spec = loc ?? stored;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // angeklickter Punkt (Linie li, Punkt i) oder angeklickte Linie (i = -1)
  const [sel, setSel] = useState<{ li: number; i: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // frisch eingefügt: gleich einstellen
  useEffect(() => {
    if (editable && node.attrs.fresh) {
      setCfg(true);
      const p = getPos();
      if (p != null) editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'fresh', false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!sel) return;
    const off = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.klc-pop, .klc-hit')) setSel(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setSel(null);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [sel]);

  const write = (s: LSpec) => {
    const p = getPos();
    if (p == null || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'spec', JSON.stringify(s)));
  };
  const save = (s: LSpec) => {
    setLoc(s);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => write(s), 250);
  };
  const flush = () => {
    clearTimeout(timer.current);
    if (loc) write(loc);
    setLoc(null);
  };
  const done = () => {
    flush();
    setSel(null);
    setCfg(false);
  };

  // Daten: eigene Werte oder aus einer Tabelle
  const tab = spec.source ? fromTable(editor, spec.source, spec.byRow) : null;
  const points = tab ? tab.points : spec.points;
  // Namen dürfen Formeln sein („=Tabelle1!A2“), angezeigt wird der Text
  const lines = tab
    ? tab.lines.map((l, k) => ({ ...l, name: fxText(l.name, reg) || l.name, color: spec.tcol?.[l.id] ?? k % COLORS.length }))
    : spec.lines.map((l) => ({ ...l, name: l.name.trim().startsWith('=') ? fxText(l.name, reg) : l.name }));
  const own = !tab;

  const vals = lines.map((l) => l.values.map((v) => fxNum(v, reg)));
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

  const setLine = (li: number, patch: Partial<Line>) => {
    if (own) save({ ...spec, lines: spec.lines.map((l, k) => (k === li ? { ...l, ...patch } : l)) });
    // bei Tabellen nur die Farbe je Spalte merken
    else if (patch.color != null) save({ ...spec, tcol: { ...spec.tcol, [lines[li].id]: patch.color } });
  };
  const setVal = (li: number, i: number, v: string) => setLine(li, { values: spec.lines[li].values.map((x0, k) => (k === i ? v : x0)) });
  const setPoint = (i: number, v: string) => save({ ...spec, points: spec.points.map((q, k) => (k === i ? v : q)) });
  const addPoint = () => {
    const s2 = { ...spec, points: [...spec.points, ''], lines: spec.lines.map((l) => ({ ...l, values: [...l.values, ''] })) };
    save(s2);
    setSel({ li: 0, i: s2.points.length - 1 });
  };
  const delPoint = (i: number) => {
    save({ ...spec, points: spec.points.filter((_p, k) => k !== i), lines: spec.lines.map((l) => ({ ...l, values: l.values.filter((_v, k) => k !== i) })) });
    setSel(null);
  };
  const addLine = () => {
    const s2 = { ...spec, lines: [...spec.lines, { id: 'l' + rid(), name: 'Reihe ' + (spec.lines.length + 1), color: spec.lines.length % COLORS.length, values: spec.points.map(() => '') }] };
    save(s2);
    setSel({ li: s2.lines.length - 1, i: -1 });
  };
  const delLine = (li: number) => {
    save({ ...spec, lines: spec.lines.filter((_l, k) => k !== li) });
    setSel(null);
  };
  const setSource = (src: string) => {
    flush();
    setSel(null);
    // von einer Tabelle zu eigenen Werten: die bisher gezeigten Werte übernehmen
    if (!src && tab) {
      // als Formeln auf die Tabelle („=Tabelle1!B2“), damit Änderungen dort weiter ankommen
      write({
        ...spec,
        source: '',
        points: [...tab.points],
        lines: lines.map((l, li) => ({ id: 'l' + rid(), name: tab.lines[li].name, color: l.color, values: [...tab.lines[li].values] })),
        note: spec.note || `Quelle: „${spec.source}“`
      });
      return;
    }
    write({ ...spec, source: src });
  };

  // Lage des Fensters zum angeklickten Punkt (in Pixeln innerhalb der Abbildung)
  const popAt = (() => {
    if (!sel || !svgRef.current) return null;
    const k = svgRef.current.getBoundingClientRect().width / W;
    if (sel.i < 0) return { left: 0, top: 0, legend: true };
    const v = vals[sel.li]?.[sel.i];
    const yy = v != null && !isNaN(v) ? y(v) : (T + H - B) / 2;
    return { left: Math.min(Math.max(0, x(sel.i) * k - 120), svgRef.current.getBoundingClientRect().width - 250), top: yy * k + 14, legend: false };
  })();

  const cfgBtn = (
    <button className="kb" onClick={() => (cfg ? done() : setCfg(true))} aria-label="Graph einstellen" title="Graph einstellen" aria-expanded={cfg}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="17" r="2" />
      </svg>
    </button>
  );

  const aria = lines.map((l, li) => `${l.name}: ` + labels.map((p, i) => `${p} ${vals[li][i] != null && !isNaN(vals[li][i]!) ? fmt(vals[li][i]!) : '–'}`).join(', ')).join('; ');
  const canEdit = cfg && editable;
  const sl = sel ? lines[sel.li] : null;

  return (
    <NodeViewWrapper className={`kmod${editable ? '' : ' kro'}`} data-block="linechart" contentEditable={false}>
      {editable && <ModBar label="Graph" editor={editor} getPos={getPos} onRemove={deleteNode} extra={cfgBtn} />}
      <figure className="kfig kline" style={{ position: 'relative' }}>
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
            i % every === 0 || i === n - 1 ? (
              <text key={i} x={x(i)} y={H - 10} textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'} fontSize="12" fill="#55524E" fontWeight="500">
                {p}
              </text>
            ) : null
          )}
          {lines.map((l, li) => {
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
            const dim = canEdit && sel && sel.li !== li;
            return (
              <g key={l.id} opacity={dim ? 0.35 : 1}>
                {segs.map((d, k) => (
                  <path key={k} d={d} fill="none" stroke={c} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                ))}
                {vals[li].map((v, i) => {
                  const ok = v != null && !isNaN(v);
                  // beim Einstellen auch leere Punkte zeigen, damit man sie anklicken kann
                  if (!ok && !(canEdit && own)) return null;
                  const cy = ok ? y(v!) : y(lo);
                  const on = canEdit && sel?.li === li && sel.i === i;
                  return (
                    <g key={i}>
                      <circle cx={x(i)} cy={cy} r={on ? 5 : n > 24 ? 2.2 : 3.4} fill={on ? c : '#F2F3F1'} stroke={c} strokeWidth="2" strokeDasharray={ok ? undefined : '2 2'}>
                        <title>{`${l.name} · ${labels[i]}: ${ok ? de(v!, 2) : 'kein Wert'}`}</title>
                      </circle>
                      {canEdit && (
                        <circle
                          className="klc-hit"
                          cx={x(i)}
                          cy={cy}
                          r={11}
                          fill="transparent"
                          style={{ cursor: 'pointer' }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setSel({ li, i });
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
              {editable ? (cfg ? (own ? 'Punkt anklicken, um den Wert einzutragen' : 'Die Tabelle hat noch keine Zahlen') : 'Noch keine Werte – über das Regler-Symbol einstellen') : 'Noch keine Werte'}
            </text>
          )}
        </svg>

        {/* Punkt oder Linie bearbeiten: kleines Fenster am Punkt, wie beim Diagramm */}
        {canEdit && sel && sl && popAt && !popAt.legend && (
          <div className="kpop kctx klc-pop" style={{ position: 'absolute', left: popAt.left, top: popAt.top, width: 250 }}>
            <span className="kctx-t" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="klegdot" style={{ background: COLORS[sl.color] }} />
              {sl.name}
            </span>
            {own ? (
              <>
                <label className="kfx-l">
                  Beschriftung (für alle Linien)
                  <input className="kfx" value={spec.points[sel.i] ?? ''} placeholder={'Punkt ' + (sel.i + 1)} onChange={(e) => setPoint(sel.i, e.target.value)} />
                </label>
                <label className="kfx-l">
                  Wert
                  <input
                    className="kfx"
                    autoFocus
                    value={spec.lines[sel.li]?.values[sel.i] ?? ''}
                    placeholder="Zahl oder =Tabelle!B3"
                    inputMode="decimal"
                    onChange={(e) => setVal(sel.li, sel.i, e.target.value)}
                    onKeyDown={(e) => {
                      // Enter: zum nächsten Punkt dieser Linie
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (sel.i < spec.points.length - 1) setSel({ li: sel.li, i: sel.i + 1 });
                        else setSel(null);
                      }
                    }}
                    style={{ textAlign: 'right' }}
                  />
                </label>
                <button className="ki" onClick={() => setSel({ li: sel.li, i: -1 })}>
                  Linie bearbeiten
                </button>
                {spec.points.length > 1 && (
                  <button className="ki" style={{ color: '#A33A2B' }} onClick={() => delPoint(sel.i)}>
                    Punkt löschen
                  </button>
                )}
              </>
            ) : (
              <>
                <span style={{ padding: '2px 10px 6px', fontSize: 13 }}>
                  {labels[sel.i]}: <b>{vals[sel.li][sel.i] != null && !isNaN(vals[sel.li][sel.i]!) ? de(vals[sel.li][sel.i]!, 2) : 'kein Wert'}</b>
                </span>
                <button
                  className="ki"
                  onClick={() => {
                    if (tab) flashRow(spec.source, tab.rowsK[spec.byRow ? sel.li : sel.i]);
                    setSel(null);
                  }}
                >
                  In Tabelle zeigen
                </button>
              </>
            )}
          </div>
        )}
        {canEdit && sel && sl && sel.i < 0 && (
          <div className="kpop kctx klc-pop" style={{ position: 'absolute', left: 0, bottom: 40, width: 250 }}>
            <span className="kctx-t">Linie</span>
            {own && (
              <label className="kfx-l">
                Name
                <input className="kfx" autoFocus value={spec.lines[sel.li]?.name ?? ''} onChange={(e) => setLine(sel.li, { name: e.target.value })} />
              </label>
            )}
            <span style={{ display: 'flex', gap: 6, padding: '6px 10px' }}>
              {COLORS.map((c, k) => (
                <button key={c} className="klc-dot" aria-label={'Farbe ' + COLNAMES[k]} title={COLNAMES[k]} aria-pressed={sl.color === k} onClick={() => setLine(sel.li, { color: k })} style={{ background: c, outline: sl.color === k ? '2px solid #1F1E1D' : 'none', outlineOffset: 2 }} />
              ))}
            </span>
            {own && spec.lines.length > 1 && (
              <button className="ki" style={{ color: '#A33A2B' }} onClick={() => delLine(sel.li)}>
                Linie entfernen
              </button>
            )}
          </div>
        )}

        {canEdit && (
          <div className="knp kbelow" onClick={(e) => e.stopPropagation()}>
            {/* Woher die Werte kommen */}
            <span style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <button className="ki kbelow-o" aria-pressed={own} onClick={() => setSource('')} style={{ background: own ? '#E0DFDA' : 'transparent' }}>
                Eigene Werte
              </button>
              {names.map((nm) => (
                <button key={nm} className="ki kbelow-o" aria-pressed={spec.source === nm} onClick={() => setSource(nm)} style={{ background: spec.source === nm ? '#E0DFDA' : 'transparent' }} title={'Werte aus der Tabelle „' + nm + '“'}>
                  {nm}
                </button>
              ))}
            </span>
            {!own && (
              <>
                <span aria-hidden="true" className="kbelow-sep" />
                {/* Linien aus den Spalten (Legende = Kopfzeile) oder aus den Zeilen (Legende = Spalte A) */}
                <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <span style={{ fontSize: 12, color: '#8A867F', marginRight: 4 }}>Legende aus</span>
                  {(
                    [
                      [false, 'Kopfzeile'],
                      [true, 'Spalte A']
                    ] as const
                  ).map(([v, l]) => (
                    <button key={l} className="ki kbelow-o" aria-pressed={!!spec.byRow === v} onClick={() => (setSel(null), save({ ...spec, byRow: v }))} style={{ background: !!spec.byRow === v ? '#E0DFDA' : 'transparent' }}>
                      {l}
                    </button>
                  ))}
                </span>
              </>
            )}
            {own && (
              <>
                <span aria-hidden="true" className="kbelow-sep" />
                <button className="kb" onClick={addPoint} style={{ padding: '6px 8px', borderRadius: 8, fontSize: 13 }}>
                  + Punkt
                </button>
                <button className="kb" onClick={addLine} style={{ padding: '6px 8px', borderRadius: 8, fontSize: 13 }}>
                  + Linie
                </button>
              </>
            )}
            <span aria-hidden="true" className="kbelow-sep" />
            <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {(
                [
                  [true, 'Ab 0'],
                  [false, 'Passend zu den Werten']
                ] as const
              ).map(([v, l]) => (
                <button key={l} className="ki kbelow-o" aria-pressed={spec.zero === v} onClick={() => save({ ...spec, zero: v })} style={{ background: spec.zero === v ? '#E0DFDA' : 'transparent' }}>
                  {l}
                </button>
              ))}
            </span>
            <span aria-hidden="true" className="kbelow-sep" />
            <button className="kbelow-sw" role="switch" aria-checked={spec.legend} onClick={() => save({ ...spec, legend: !spec.legend })}>
              Legende
              <span aria-hidden="true" className="kchsw" style={{ background: spec.legend ? '#1F1E1D' : '#DCD9D4' }}>
                <span style={{ left: spec.legend ? 16 : 2 }} />
              </span>
            </button>
            <button className="kd" onClick={done} style={{ marginLeft: 'auto', minHeight: 32, borderRadius: 8, padding: '0 14px', fontSize: 13, fontWeight: 600 }}>
              Fertig
            </button>
          </div>
        )}

        <div className="kmodfoot" style={{ marginTop: 10 }}>
          {spec.legend && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: '#55524E' }}>
              {lines.map((l, li) =>
                canEdit ? (
                  <button key={l.id} className="ki klc-hit klc-leg" onMouseDown={(e) => (e.preventDefault(), setSel({ li, i: -1 }))} title="Linie bearbeiten">
                    <span aria-hidden="true" className="klegdot" style={{ background: COLORS[l.color] }} />
                    {l.name}
                  </button>
                ) : (
                  <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span aria-hidden="true" className="klegdot" style={{ background: COLORS[l.color] }} />
                    {l.name}
                  </span>
                )
              )}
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
