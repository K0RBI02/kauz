// Diagramm als Modul im Dokument, wie im Prototyp: waagerechte Balken, jeder mit Titel, Untertitel,
// Wert (dunkel) und optional „bis“ (hell). Werte sind Zahlen oder Formeln auf Tabellen („=Flächen!D2/Flächen!C2“).
// Einstellungen: + Balken, Skala, Reihenfolge, Legende; Rechtsklick auf einen Balken: In Tabelle zeigen, Farbe.
import { useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { colIdx, de, fxNum, fxText, LET, parseGrid, pct, refScan, rid, type Registry } from './sheetEngine';
import { getActiveFx, ModBar, setActiveFx, trackFx, useActiveFx, useCtxMenu, useEditable, useRegistry } from './modules';
import { flashRow, Note } from './sheet';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    chart: { insertChart: () => ReturnType };
  }
}

export type Bar = { id: string; title: string; sub: string; v1: string; v2: string; color: number };
export type Spec = { bars: Bar[]; scale: 'pct' | 'auto'; sort: 'table' | 'desc' | 'asc'; legend: boolean; lg1: string; lg2: string; note: string };

const BARCOL: [string, string, string][] = [
  ['Blau', '#2E62B8', '#DDE8F4'],
  ['Grün', '#3E9B62', '#D5EBDD'],
  ['Amber', '#C98A1E', '#F3E3C3'],
  ['Lila', '#8A5CC2', '#E6DCF3'],
  ['Rot', '#C0504D', '#F3D9D8'],
  ['Grau', '#55524E', '#D7D6D1']
];

const blankBar = (): Bar => ({ id: 'b' + rid(), title: '', sub: '', v1: '', v2: '', color: 0 });

export function parseSpec(s: unknown): Spec | null {
  if (typeof s !== 'string' || !s) return null;
  try {
    const o = JSON.parse(s);
    return {
      bars: Array.isArray(o.bars) ? o.bars : [],
      scale: o.scale === 'auto' ? 'auto' : 'pct',
      sort: o.sort === 'desc' || o.sort === 'asc' ? o.sort : 'table',
      legend: o.legend !== false,
      lg1: o.lg1 ?? 'Wert',
      lg2: o.lg2 ?? 'Zusatz',
      note: o.note ?? ''
    };
  } catch {
    return null;
  }
}

/** Neues Diagramm: wenn es schon eine Tabelle gibt, ein Balken je Zeile (Titel aus Spalte A, Wert aus Spalte B). */
export function defaultSpec(editor: Editor): Spec {
  let grid: ReturnType<typeof parseGrid> = null;
  editor.state.doc.descendants((n) => {
    if (!grid && n.type.name === 'sheet') grid = parseGrid(n.attrs.grid as string);
    return !grid;
  });
  const g = grid as ReturnType<typeof parseGrid>;
  if (!g || g.cols.length < 2) return { bars: [blankBar()], scale: 'pct', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: '' };
  const vc = Math.max(1, g.cols.findIndex((c, i) => i > 0 && c.fmt !== 'text'));
  const T = g.name + '!';
  return {
    bars: g.rows.map((r, ri) => ({ id: 'b' + rid(), title: `=${T}A${ri + 2}`, sub: '', v1: `=${T}${LET(vc)}${ri + 2}`, v2: '', color: 0 })),
    scale: g.cols[vc].fmt === 'percent' ? 'pct' : 'auto',
    sort: 'table',
    legend: true,
    lg1: g.cols[vc].name || 'Wert',
    lg2: 'Zusatz',
    note: `Quelle: „${g.name}“`
  };
}

const okN = (v: number | null): v is number => v != null && !isNaN(v);
const clamp = (x: number) => Math.max(0, Math.min(100, x));

function ChartView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const spec = parseSpec(node.attrs.spec) ?? { bars: [], scale: 'pct', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: '' };
  const { reg, names } = useRegistry(editor);
  const editable = useEditable(editor);
  const [cfg, setCfg] = useState(false);
  const [openBar, setOpenBar] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const fx = useActiveFx(editor);
  const menu = useCtxMenu<{ id: string }>();

  const save = (patch: Partial<Spec>) => {
    const p = getPos();
    if (p == null || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'spec', JSON.stringify({ ...spec, ...patch })));
  };
  const setBar = (id: string, patch: Partial<Bar>) => save({ bars: spec.bars.map((b) => (b.id === id ? { ...b, ...patch } : b)) });

  const auto = spec.scale === 'auto';
  const vals = spec.bars.map((b) => ({ a: fxNum(b.v1, reg), b: fxNum(b.v2, reg) }));
  const maxV = auto ? Math.max(0, ...vals.map((v) => Math.max(okN(v.a) ? v.a : 0, okN(v.b) ? v.b : 0))) : 1;
  const toPct = (v: number | null) => (!okN(v) || maxV <= 0 ? 0 : clamp((v / maxV) * 100));
  const fmtV = (v: number) => (auto ? de(v, 2) : pct(v * 100));

  const firstRef = (b: Bar) => {
    const m = /(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)/.exec(String(b.v1 || '').trim().startsWith('=') ? b.v1 : '');
    const T = m ? reg.byName(m[1]) : null;
    if (!T || !m) return null;
    const r = +m[3];
    return r >= 2 && r <= T.nR + 1 ? { rowK: T.rowsK[r - 2], name: T.name, ri: r - 2 } : null;
  };

  const rows0 = spec.bars.map((b, i) => {
    const bc = BARCOL[b.color || 0] ?? BARCOL[0];
    const v = vals[i];
    const a = toPct(v.a);
    const bb = okN(v.b) ? Math.max(a, toPct(v.b)) : a;
    const has = okN(v.a);
    const err = v.a != null && isNaN(v.a);
    const inside = bb > 78;
    const name = fxText(b.title, reg) || 'Ohne Titel';
    const sub = fxText(b.sub, reg);
    return {
      b,
      fr: firstRef(b),
      sortA: has ? v.a! : -Infinity,
      sortB: okN(v.b) ? v.b : has ? v.a! : -Infinity,
      c1: bc[1],
      c2: bc[2],
      name,
      sub,
      darkW: a,
      lightW: bb - a,
      inside,
      bb,
      a,
      v1: err ? '#FEHLER' : has ? fmtV(v.a!) : '–',
      v2: has && okN(v.b) && bb > a ? ' bis ' + fmtV(v.b) : '',
      aria: name + ': ' + (has ? fmtV(v.a!) + (okN(v.b) && bb > a ? ', bis ' + fmtV(v.b) : '') : 'kein Wert')
    };
  });
  const rows = cfg || spec.sort === 'table' ? rows0 : rows0.slice().sort((x, y) => (spec.sort === 'desc' ? y.sortA - x.sortA || y.sortB - x.sortB : x.sortA - y.sortA || x.sortB - y.sortB));
  const axis = auto ? [0, 0.25, 0.5, 0.75, 1].map((f) => de(maxV * f, maxV * f < 10 ? 1 : 0)) : ['0 %', '25 %', '50 %', '75 %', '100 %'];
  const hasAdd = vals.some((v) => okN(v.b));
  const dot = BARCOL[spec.bars[0]?.color ?? 0] ?? BARCOL[0];
  const defName = names[0] ?? 'Tabelle1';

  const toggleCfg = () => {
    if (!editable && !cfg) return;
    setCfg(!cfg);
    setOpenBar(null);
    setField(null);
  };
  const addBar = () => {
    const b = blankBar();
    save({ bars: [...spec.bars, b] });
    setOpenBar(b.id);
  };

  const field$ = (b: Bar, key: 'title' | 'sub' | 'v1' | 'v2', label: string, ph: string) => {
    const id = b.id + ':' + key;
    const raw = String(b[key] ?? '');
    const isF = raw.trim().startsWith('=');
    const foc = field === id;
    const scan = foc && isF && fx && fx.el === document.activeElement ? refScan(raw, fx.caret, () => false) : null;
    const track = (el: HTMLInputElement) =>
      trackFx(editor, el, null, (t) => {
        const s = el.selectionStart ?? el.value.length;
        const e2 = el.selectionEnd ?? s;
        setBar(b.id, { [key]: el.value.slice(0, s) + t + el.value.slice(e2) });
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(s + t.length, s + t.length);
          track(el);
        });
      });
    return (
      <label key={key} className="kfx-l">
        {label}
        <span style={{ position: 'relative', display: 'block' }}>
          <input
            className="kfx"
            type="text"
            value={raw}
            placeholder={ph}
            spellCheck={false}
            onChange={(e) => {
              setBar(b.id, { [key]: e.target.value });
              track(e.target);
            }}
            onFocus={(e) => {
              setField(id);
              track(e.currentTarget);
            }}
            onSelect={(e) => track(e.currentTarget)}
            onBlur={(e) => {
              setField(null);
              if (getActiveFx(editor)?.el === e.currentTarget) setActiveFx(editor, null);
            }}
            style={{ fontFamily: isF ? 'var(--mono)' : 'inherit', fontSize: isF ? 12 : 13, color: scan ? 'transparent' : '#1F1E1D' }}
          />
          {scan && (
            <span aria-hidden="true" className="kfxov">
              <span style={{ fontSize: 12 }}>
                {scan.segs.map((s, i) => (
                  <span key={i} style={{ color: s.ink }}>
                    {s.t}
                  </span>
                ))}
              </span>
            </span>
          )}
        </span>
      </label>
    );
  };

  const cfgBtn = (
    <button className="kb" onClick={toggleCfg} aria-label="Diagramm einstellen" title="Diagramm einstellen" aria-expanded={cfg}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="17" r="2" />
      </svg>
    </button>
  );

  const scales: [Spec['scale'], string][] = [
    ['pct', '0–100 %'],
    ['auto', 'Bis größter Wert']
  ];
  const sorts: [Spec['sort'], string][] = [
    ['table', 'Wie angelegt'],
    ['desc', 'Höchste zuerst'],
    ['asc', 'Niedrigste zuerst']
  ];
  const Check = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12l5 5L19 7" />
    </svg>
  );
  const Sw = () => (
    <span aria-hidden="true" className="kchsw" style={{ background: spec.legend ? '#1F1E1D' : '#DCD9D4' }}>
      <span style={{ left: spec.legend ? 16 : 2 }} />
    </span>
  );

  const bx = menu.m ? rows0.find((r) => r.b.id === menu.m!.id) : null;

  return (
    <NodeViewWrapper className={`kmod${editable ? '' : ' kro'}`} data-block="chart" contentEditable={false}>
      {editable && <ModBar label="Diagramm" editor={editor} getPos={getPos} onRemove={deleteNode} extra={cfgBtn} />}
      {bx && menu.m && (
        <div className="kpop kctx" role="menu" aria-label="Balken" style={{ position: 'fixed', left: menu.m.x, top: menu.m.y, width: 230 }}>
          <span className="kctx-t">{bx.name}</span>
          {bx.fr && (
            <button
              className="ki"
              role="menuitem"
              onClick={() => {
                const fr = bx.fr!;
                menu.close();
                flashRow(fr.name, fr.rowK);
                const el = editor.view.dom.querySelector<HTMLInputElement>(`[data-block="table"] [data-cell="${fr.ri + 2}:0"]`);
                if (el) {
                  const hd = document.querySelector('.khdr');
                  const off = (hd ? hd.getBoundingClientRect().height : 64) + 80;
                  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off), behavior: 'smooth' });
                }
              }}
            >
              In Tabelle zeigen
            </button>
          )}
          <button
            className="ki"
            role="menuitem"
            onClick={() => {
              const id = menu.m!.id;
              menu.close();
              setCfg(true);
              setOpenBar(id);
            }}
          >
            Balken bearbeiten
          </button>
          <span aria-hidden="true" className="kctx-sep" />
          <span style={{ display: 'flex', gap: 8, padding: '6px 10px' }}>
            {BARCOL.map(([l, c1], i) => (
              <button
                key={l}
                onClick={() => {
                  setBar(bx.b.id, { color: i });
                  menu.close();
                }}
                aria-label={'Balken ' + l}
                title={'Balken ' + l}
                className="kdotbtn"
                style={{ background: c1, boxShadow: (bx.b.color || 0) === i ? `0 0 0 2px #F2F3F1, 0 0 0 4px ${c1}` : 'none' }}
              />
            ))}
          </span>
        </div>
      )}
      <figure className={cfg ? 'kfig kcfg' : 'kfig'}>
        {cfg && editable && (
          <div className="kside knp">
            <div className="kside-in">
              <span className="kside-h">Diagramm</span>
              <p>Balken anklicken, um Titel, Werte und Farbe einzustellen.</p>
              <button className="ki" onClick={addBar}>
                + Balken
              </button>
              <span aria-hidden="true" className="kside-sep" />
              <span className="kside-h">Skala</span>
              {scales.map(([v, l]) => (
                <button key={v} className="ki kside-o" aria-pressed={spec.scale === v} onClick={() => save({ scale: v })} style={{ background: spec.scale === v ? '#E0DFDA' : 'transparent' }}>
                  {l}
                  {spec.scale === v && <Check />}
                </button>
              ))}
              <span aria-hidden="true" className="kside-sep" />
              <span className="kside-h">Reihenfolge</span>
              {sorts.map(([v, l]) => (
                <button key={v} className="ki kside-o" aria-pressed={spec.sort === v} onClick={() => save({ sort: v })} style={{ background: spec.sort === v ? '#E0DFDA' : 'transparent' }}>
                  {l}
                  {spec.sort === v && <Check />}
                </button>
              ))}
              <span aria-hidden="true" className="kside-sep" />
              <button className="kside-o" role="switch" aria-checked={spec.legend} onClick={() => save({ legend: !spec.legend })}>
                Legende
                <Sw />
              </button>
              <button className="kd kside-done" onClick={toggleCfg}>
                Fertig
              </button>
            </div>
          </div>
        )}
        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
            <div aria-hidden="true" className="kgridl">
              <span style={{ borderLeft: '1px solid #CFCBC5' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4', borderRight: '1px solid #CFCBC5' }} />
            </div>
            {rows.map((r) => {
              const sel = cfg && openBar === r.b.id;
              return (
                <div key={r.b.id}>
                  <div
                    className="kcrow"
                    onContextMenu={(e) => editable && menu.open(e, { id: r.b.id }, 240, 200)}
                    onClick={(e) => {
                      if (!cfg) return;
                      e.stopPropagation();
                      setOpenBar(openBar === r.b.id ? null : r.b.id);
                    }}
                    style={{
                      zIndex: sel ? 3 : 1,
                      opacity: cfg && !sel ? 0.5 : 1,
                      background: sel ? '#EAEAE6' : 'transparent',
                      borderRadius: sel ? '8px 8px 0 0' : 8,
                      cursor: cfg ? 'pointer' : 'default',
                      boxShadow: 'none'
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.35 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: '#1F1E1D' }}>{r.name}</span>
                      <span style={{ fontSize: 12, color: '#6B6863' }}>{r.sub}</span>
                    </div>
                    <span role="img" aria-label={r.aria} className="ktrack">
                      <span className="kbar" style={{ width: r.darkW + '%', background: r.c1 }} />
                      <span className="kbar" style={{ width: r.lightW + '%', background: r.c2 }} />
                      <span
                        className="kblab"
                        style={{
                          left: r.inside ? 'auto' : `calc(${r.bb}% + 10px)`,
                          right: r.inside ? `calc(${100 - r.a}% + 8px)` : 'auto',
                          color: r.inside ? '#F2F3F1' : '#1F1E1D',
                          textAlign: r.inside ? 'right' : 'left'
                        }}
                      >
                        <strong style={{ fontWeight: 600 }}>{r.v1}</strong>
                        <span style={{ opacity: 0.75 }}>{r.v2}</span>
                      </span>
                    </span>
                  </div>
                  {sel && (
                    <div className="kbarcfg" onClick={(e) => e.stopPropagation()}>
                      <div className="kbarcfg-f">
                        {field$(r.b, 'title', 'Titel', `Text oder =${defName}!A2`)}
                        {field$(r.b, 'sub', 'Untertitel', 'optional')}
                        {field$(r.b, 'v1', 'Wert (dunkel)', auto ? `z. B. 25 oder =${defName}!B2` : `z. B. 62,5 % oder =${defName}!B2/${defName}!C2`)}
                        {field$(r.b, 'v2', 'bis (hell)', 'optional')}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 16px' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: '#55524E' }}>
                          Farbe
                          <span style={{ display: 'flex', gap: 8 }}>
                            {BARCOL.map(([l, c1], ci) => (
                              <button
                                key={l}
                                onClick={() => setBar(r.b.id, { color: ci })}
                                aria-label={'Farbe ' + l}
                                title={l}
                                className="kdotbtn"
                                style={{ width: 18, height: 18, background: c1, boxShadow: (r.b.color || 0) === ci ? `0 0 0 2px #F2F3F1, 0 0 0 4px ${c1}` : 'none' }}
                              />
                            ))}
                          </span>
                        </span>
                        <button
                          className="kb"
                          onClick={() => {
                            save({ bars: spec.bars.filter((x) => x.id !== r.b.id) });
                            setOpenBar(null);
                          }}
                          style={{ marginLeft: 'auto', padding: '6px 8px', fontSize: 12, color: '#A33A2B', borderRadius: 8 }}
                        >
                          Balken entfernen
                        </button>
                      </div>
                      <p style={{ margin: 0, fontSize: 12, color: '#6B6863' }}>
                        Zahl oder Formel mit „=“. Während du eine Formel schreibst, fügt ein Klick auf eine Tabellenzelle ihren Bezug ein, z. B.{' '}
                        <span style={{ fontFamily: 'var(--mono)' }}>{defName}!D3</span>.
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
            {!rows.length && <p style={{ margin: '12px 0', fontSize: 13, color: '#6B6863' }}>Noch keine Balken.</p>}
            <div aria-hidden="true" className="kgridl" style={{ zIndex: 2 }}>
              {[0, 1, 2, 3].map((i) => (
                <span key={i} style={{ borderLeft: '1px solid rgba(242, 243, 241,0.45)', borderRight: i === 3 ? '1px solid rgba(242, 243, 241,0.45)' : undefined }} />
              ))}
            </div>
          </div>
          <div aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: '150px minmax(0, 1fr)', columnGap: 18, marginTop: 6 }}>
            <span />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--mono)', fontSize: 11, color: '#6B6863' }}>
              {axis.map((t, i) => (
                <span key={i}>{t}</span>
              ))}
            </div>
          </div>
        </div>
        {cfg && editable && (
          <div className="knp kbelow" onClick={(e) => e.stopPropagation()}>
            <button className="kb" onClick={addBar} style={{ padding: '6px 8px', borderRadius: 8, fontSize: 13 }}>
              + Balken
            </button>
            <span aria-hidden="true" className="kbelow-sep" />
            <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {scales.map(([v, l]) => (
                <button key={v} className="ki kbelow-o" aria-pressed={spec.scale === v} onClick={() => save({ scale: v })} style={{ background: spec.scale === v ? '#E0DFDA' : 'transparent' }}>
                  {l}
                </button>
              ))}
            </span>
            <span aria-hidden="true" className="kbelow-sep" />
            <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {sorts.map(([v, l]) => (
                <button key={v} className="ki kbelow-o" aria-pressed={spec.sort === v} onClick={() => save({ sort: v })} style={{ background: spec.sort === v ? '#E0DFDA' : 'transparent' }}>
                  {l}
                </button>
              ))}
            </span>
            <span aria-hidden="true" className="kbelow-sep" />
            <button className="kbelow-sw" role="switch" aria-checked={spec.legend} onClick={() => save({ legend: !spec.legend })}>
              Legende
              <Sw />
            </button>
            <button className="kd" onClick={toggleCfg} style={{ marginLeft: 'auto', minHeight: 32, borderRadius: 8, padding: '0 14px', fontSize: 13, fontWeight: 600 }}>
              Fertig
            </button>
          </div>
        )}
        <div className="kmodfoot" style={{ marginTop: 14 }}>
          {spec.legend && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: '#55524E' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span aria-hidden="true" className="klegdot" style={{ background: dot[1] }} />
                {cfg && editable ? <input className="klegin" value={spec.lg1} onChange={(e) => save({ lg1: e.target.value })} aria-label="Beschriftung dunkel" /> : spec.lg1}
              </span>
              {hasAdd && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span aria-hidden="true" className="klegdot" style={{ background: dot[2] }} />
                  {cfg && editable ? <input className="klegin" value={spec.lg2} onChange={(e) => save({ lg2: e.target.value })} aria-label="Beschriftung hell" /> : spec.lg2}
                </span>
              )}
            </div>
          )}
          <Note value={spec.note} editable={editable} onSave={(v) => save({ note: v })} placeholder="Quelle: …" />
        </div>
      </figure>
    </NodeViewWrapper>
  );
}

// ── Umzug alter Inhalte ─────────────────────────────────────────────────────

type OldAttrs = { table: string; label: number; values: string; ref: number };

/** Diagramm im alten Format (Tabelle + Spalten) in Balken mit Formeln umrechnen. */
export function specFromOld(a: OldAttrs, reg: Registry, tableNames: string[]): Spec {
  const T = reg.byName(a.table) ?? reg.byName(tableNames[0]);
  const vals: number[] = (() => {
    try {
      return JSON.parse(a.values || '[]');
    } catch {
      return [];
    }
  })();
  if (!T) return { bars: [blankBar()], scale: 'auto', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: '' };
  const N = T.name + '!';
  const pctMode = a.ref >= 0;
  const c1 = vals[0] ?? 1;
  const c2 = vals[1];
  const v = (c: number, r: number) => (pctMode ? `=${N}${LET(c)}${r}/${N}${LET(a.ref)}${r}` : `=${N}${LET(c)}${r}`);
  const bars: Bar[] = [];
  for (let r = 2; r <= T.nR + 1; r++) {
    if (/^(gesamt|summe|total|insgesamt)\b/i.test(T.rawAt(a.label ?? 0, r))) continue;
    bars.push({
      id: 'b' + rid(),
      title: `=${N}${LET(a.label ?? 0)}${r}`,
      sub: '',
      v1: v(c1, r),
      v2: c2 != null ? (pctMode ? `=(${N}${LET(c1)}${r}+${N}${LET(c2)}${r})/${N}${LET(a.ref)}${r}` : `=${N}${LET(c1)}${r}+${N}${LET(c2)}${r}`) : '',
      color: 0
    });
  }
  return { bars, scale: pctMode ? 'pct' : 'auto', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: `Quelle: „${T.name}“` };
}
void colIdx;

export const Chart = Node.create({
  name: 'chart',
  group: 'block',
  atom: true,
  draggable: false,
  selectable: true,
  addAttributes() {
    const js = (k: string, d: string | number) => ({
      default: d,
      parseHTML: (el: HTMLElement) => el.getAttribute('data-' + k) ?? d,
      renderHTML: (a: Record<string, unknown>) => ({ ['data-' + k]: a[k] })
    });
    return {
      spec: js('spec', ''),
      // altes Format, nur noch zum Umrechnen
      table: js('table', ''),
      label: { ...js('label', 0), parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-label') ?? 0) },
      values: js('values', '[]'),
      ref: { ...js('ref', -1), parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-ref') ?? -1) },
      colors: js('colors', '[]')
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-chart]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-chart': '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ChartView, { stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop') });
  },
  addCommands() {
    return {
      insertChart:
        () =>
        ({ editor, commands }) =>
          commands.insertContent([{ type: this.name, attrs: { spec: JSON.stringify(defaultSpec(editor)) } }, { type: 'paragraph' }])
    };
  }
});
