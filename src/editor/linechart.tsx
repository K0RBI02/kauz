// Graph (Liniendiagramm) als Modul im Dokument. Die Werte stehen im Graph selbst: Punkte auf der
// X-Achse (z. B. Monate) und eine oder mehrere Linien. Ein Wert ist eine Zahl oder eine Formel auf
// eine Tabelle („=Anbieter!B3“). Einstellen über das Regler-Symbol: Werte-Tabelle, Legende, Quelle.
import { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { de, fxNum, fxText, rid } from './sheetEngine';
import { ModBar, useEditable, useRegistry } from './modules';
import { Note } from './sheet';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linechart: { insertLineChart: () => ReturnType };
  }
}

type Line = { id: string; name: string; color: number; values: string[] };
type LSpec = { points: string[]; lines: Line[]; legend: boolean; zero: boolean; note: string };

const COLORS = ['#2E62B8', '#3E9B62', '#C98A1E', '#8A5CC2', '#C0504D', '#55524E'];
const COLNAMES = ['Blau', 'Grün', 'Amber', 'Lila', 'Rot', 'Grau'];

const blank = (): LSpec => ({
  points: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun'],
  lines: [{ id: 'l' + rid(), name: 'Reihe 1', color: 0, values: ['', '', '', '', '', ''] }],
  legend: true,
  zero: true,
  note: ''
});

function parse(s: unknown): LSpec {
  if (typeof s !== 'string' || !s) return blank();
  try {
    const o = JSON.parse(s);
    const points: string[] = Array.isArray(o.points) ? o.points.map(String) : [];
    const lines: Line[] = Array.isArray(o.lines) ? o.lines : [];
    return { points, lines: lines.map((l) => ({ ...l, values: points.map((_p, i) => String(l.values?.[i] ?? '')) })), legend: o.legend !== false, zero: o.zero !== false, note: o.note ?? '' };
  } catch {
    return blank();
  }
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
  const { reg } = useRegistry(editor);
  const editable = useEditable(editor);
  const [cfg, setCfg] = useState(false);
  // eigene Kopie beim Bearbeiten, damit der Cursor in den Feldern nicht springt
  const [loc, setLoc] = useState<LSpec | null>(null);
  const spec = loc ?? stored;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // frisch eingefügt: gleich die Werte zeigen
  useEffect(() => {
    if (editable && node.attrs.fresh) {
      setCfg(true);
      const p = getPos();
      if (p != null) editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'fresh', false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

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
  const done = () => {
    clearTimeout(timer.current);
    if (loc) write(loc);
    setLoc(null);
    setCfg(false);
  };

  // Werte ausrechnen
  const vals = spec.lines.map((l) => l.values.map((v) => fxNum(v, reg)));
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
  const n = spec.points.length;
  const x = (i: number) => (n <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const fmt = (v: number) => de(v, Math.abs(step) < 1 ? 2 : Math.abs(v) >= 1000 ? 0 : 1);
  const labels = spec.points.map((p) => fxText(p, reg));
  // nicht jede Beschriftung zeigen, wenn es eng wird
  const every = Math.max(1, Math.ceil(n / 12));

  const setLine = (id: string, patch: Partial<Line>) => save({ ...spec, lines: spec.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
  const setVal = (id: string, i: number, v: string) => setLine(id, { values: spec.lines.find((l) => l.id === id)!.values.map((x0, k) => (k === i ? v : x0)) });
  const addPoint = () => save({ ...spec, points: [...spec.points, ''], lines: spec.lines.map((l) => ({ ...l, values: [...l.values, ''] })) });
  const delPoint = (i: number) => save({ ...spec, points: spec.points.filter((_p, k) => k !== i), lines: spec.lines.map((l) => ({ ...l, values: l.values.filter((_v, k) => k !== i) })) });
  const addLine = () =>
    save({
      ...spec,
      lines: [...spec.lines, { id: 'l' + rid(), name: 'Reihe ' + (spec.lines.length + 1), color: spec.lines.length % COLORS.length, values: spec.points.map(() => '') }]
    });
  const delLine = (id: string) => save({ ...spec, lines: spec.lines.filter((l) => l.id !== id) });

  const cfgBtn = (
    <button className="kb" onClick={() => (cfg ? done() : setCfg(true))} aria-label="Graph einstellen" title="Graph einstellen" aria-expanded={cfg}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="17" r="2" />
      </svg>
    </button>
  );

  const aria = spec.lines.map((l, li) => `${l.name}: ` + labels.map((p, i) => `${p} ${vals[li][i] != null && !isNaN(vals[li][i]!) ? fmt(vals[li][i]!) : '–'}`).join(', ')).join('; ');

  return (
    <NodeViewWrapper className={`kmod${editable ? '' : ' kro'}`} data-block="linechart" contentEditable={false}>
      {editable && <ModBar label="Graph" editor={editor} getPos={getPos} onRemove={deleteNode} extra={cfgBtn} />}
      <figure className="kfig kline">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={'Graph. ' + aria} style={{ display: 'block', overflow: 'visible' }}>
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
              <text key={i} x={x(i)} y={H - 10} textAnchor="middle" fontSize="12" fill="#55524E" fontWeight="500">
                {p}
              </text>
            ) : null
          )}
          {spec.lines.map((l, li) => {
            const c = COLORS[l.color] ?? COLORS[0];
            // Linie in Stücken: fehlende Werte unterbrechen sie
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
                {segs.map((d, k) => (
                  <path key={k} d={d} fill="none" stroke={c} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                ))}
                {vals[li].map((v, i) =>
                  v == null || isNaN(v) ? null : (
                    <circle key={i} cx={x(i)} cy={y(v)} r={n > 24 ? 2.2 : 3.4} fill="#F2F3F1" stroke={c} strokeWidth="2">
                      <title>{`${l.name} · ${labels[i]}: ${fmt(v)}`}</title>
                    </circle>
                  )
                )}
              </g>
            );
          })}
          {!has && (
            <text x={(L + W - R) / 2} y={(T + H - B) / 2} textAnchor="middle" fontSize="13" fill="#8A867F">
              {editable ? 'Noch keine Werte – über das Regler-Symbol eintragen' : 'Noch keine Werte'}
            </text>
          )}
        </svg>

        {cfg && editable && (
          <>
            {/* Werte wie im Modul „Tabelle“: Kopfzeile grau, Zeilen mit Linie, Felder ohne Rahmen */}
            <div className="kgrid klc-grid" onClick={(e) => e.stopPropagation()}>
              <table style={{ borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                <thead>
                  <tr style={{ background: '#E8E8E4' }}>
                    <th style={{ width: 150, padding: '2px 4px', fontWeight: 500 }}>
                      <span className="kcell khead klc-hlab">Punkt</span>
                    </th>
                    {spec.lines.map((l) => (
                      <th key={l.id} style={{ width: 130, padding: '2px 4px', fontWeight: 500 }}>
                        <span className="klc-lh">
                          <button
                            className="klc-dot"
                            title={'Farbe: ' + COLNAMES[l.color] + ' – klicken zum Wechseln'}
                            aria-label={'Farbe von ' + l.name + ' wechseln'}
                            onClick={() => setLine(l.id, { color: (l.color + 1) % COLORS.length })}
                            style={{ background: COLORS[l.color] }}
                          />
                          <input className="kcell khead" value={l.name} onChange={(e) => setLine(l.id, { name: e.target.value })} aria-label="Name der Linie" style={{ textAlign: 'right' }} />
                          {spec.lines.length > 1 && (
                            <button className="kdel klc-x" onClick={() => delLine(l.id)} aria-label={'Linie ' + l.name + ' entfernen'} title="Linie entfernen">
                              ×
                            </button>
                          )}
                        </span>
                      </th>
                    ))}
                    <th style={{ width: 36, padding: 0, background: '#F2F3F1' }} />
                  </tr>
                </thead>
                <tbody>
                  {spec.points.map((p, i) => (
                    <tr key={i} className="krow" style={{ borderTop: '1px solid #DFDED9' }}>
                      <td style={{ padding: '2px 4px' }}>
                        <input
                          className="kcell"
                          value={p}
                          placeholder={'Punkt ' + (i + 1)}
                          onChange={(e) => save({ ...spec, points: spec.points.map((q, k) => (k === i ? e.target.value : q)) })}
                          aria-label={'Beschriftung Punkt ' + (i + 1)}
                          style={{ textAlign: 'left' }}
                        />
                      </td>
                      {spec.lines.map((l) => (
                        <td key={l.id} style={{ padding: '2px 4px' }}>
                          <input
                            className="kcell"
                            value={l.values[i] ?? ''}
                            inputMode="decimal"
                            onChange={(e) => setVal(l.id, i, e.target.value)}
                            aria-label={`${l.name}, ${p || 'Punkt ' + (i + 1)}`}
                            style={{ fontFamily: (l.values[i] ?? '').startsWith('=') ? 'var(--mono)' : undefined }}
                          />
                        </td>
                      ))}
                      <td style={{ padding: 0, textAlign: 'center' }}>
                        {spec.points.length > 1 && (
                          <button className="kdel klc-x" onClick={() => delPoint(i)} aria-label={'Punkt ' + (p || i + 1) + ' entfernen'} title="Punkt entfernen">
                            ×
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Einstell-Leiste wie beim Diagramm */}
            <div className="knp kbelow" onClick={(e) => e.stopPropagation()}>
              <button className="kb" onClick={addPoint} style={{ padding: '6px 8px', borderRadius: 8, fontSize: 13 }}>
                + Punkt
              </button>
              <button className="kb" onClick={addLine} style={{ padding: '6px 8px', borderRadius: 8, fontSize: 13 }}>
                + Linie
              </button>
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
          </>
        )}

        <div className="kmodfoot" style={{ marginTop: 10 }}>
          {spec.legend && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: '#55524E' }}>
              {spec.lines.map((l) => (
                <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span aria-hidden="true" className="klegdot" style={{ background: COLORS[l.color] }} />
                  {l.name}
                </span>
              ))}
            </div>
          )}
          <Note value={spec.note} editable={editable} onSave={(v) => save({ ...spec, note: v })} placeholder="Quelle: …" />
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
