// Diagramm als Modul im Dokument, wie im Prototyp: waagerechte Balken, jeder mit Titel, Untertitel,
// Wert (dunkel) und optional „bis“ (hell). Werte sind Zahlen oder Formeln auf Tabellen („=Flächen!D2/Flächen!C2“).
// Einstellungen: + Balken, Skala, Reihenfolge, Legende; Rechtsklick auf einen Balken: In Tabelle zeigen, Farbe.
import { useEffect, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { colIdx, de, isTextCol, fxNum, fxText, LET, parseGrid, pct, refScan, rid, type Registry } from './sheetEngine';
import { CtxMenu, DataOverlay, getActiveFx, IC, ModBar, setActiveFx, trackFx, useActiveFx, useCtxMenu, useEditable, useRegistry, type MenuItem } from './modules';
import { flashRow, Note } from './sheet';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    chart: { insertChart: () => ReturnType };
  }
}

export type Bar = { id: string; title: string; sub: string; v1: string; v2: string; color: number };
/** source: leer = eigene Werte, sonst Tabelle (dark/light = Spalten für Wert und „bis“, tcol = Farben je Zeile) */
export type Spec = {
  bars: Bar[];
  scale: 'pct' | 'auto';
  sort: 'table' | 'desc' | 'asc';
  legend: boolean;
  lg1: string;
  lg2: string;
  note: string;
  source?: string;
  dark?: number;
  light?: number | null;
  tcol?: Record<string, number>;
};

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
      note: o.note ?? '',
      source: o.source ?? '',
      dark: typeof o.dark === 'number' ? o.dark : 1,
      light: typeof o.light === 'number' ? o.light : null,
      tcol: o.tcol ?? {}
    };
  } catch {
    return null;
  }
}

/** Neues Diagramm: gibt es schon eine Tabelle, kommen die Werte aus ihr (umstellbar im Daten-Menü der Leiste). */
export function defaultSpec(editor: Editor): Spec {
  let grid: ReturnType<typeof parseGrid> = null;
  editor.state.doc.descendants((n) => {
    if (!grid && n.type.name === 'sheet') grid = parseGrid(n.attrs.grid as string);
    return !grid;
  });
  const g = grid as ReturnType<typeof parseGrid>;
  if (!g || g.cols.length < 2) return { bars: [blankBar()], scale: 'pct', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: '' };
  const vc = Math.max(1, g.cols.findIndex((_c, i) => i > 0 && !isTextCol(g, i)));
  const T = g.name + '!';
  return {
    bars: [],
    source: g.name,
    dark: vc,
    light: null,
    tcol: {},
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

/** Balken aus einer Tabelle: eine Zeile je Balken, Titel aus Spalte A, Werte aus den gewählten Spalten. */
function tableBars(editor: Editor, s: Spec): { bars: Bar[]; cols: { ci: number; name: string }[] } | null {
  let g: ReturnType<typeof parseGrid> = null;
  editor.state.doc.descendants((n) => {
    if (g) return false;
    if (n.type.name === 'sheet') {
      const x = parseGrid(n.attrs.grid as string);
      if (x && x.name.toLowerCase() === (s.source ?? '').toLowerCase()) g = x;
    }
  });
  const G = g as ReturnType<typeof parseGrid>;
  if (!G) return null;
  const T = G.name + '!';
  const cols = G.cols.map((c, ci) => ({ ci, name: c.name || 'Spalte ' + LET(ci), fmt: c.fmt })).filter((c) => c.ci > 0 && !isTextCol(G, c.ci));
  const dark = Math.min(Math.max(1, s.dark ?? 1), G.cols.length - 1);
  return {
    cols,
    bars: G.rows.map((r, ri) => ({
      id: 't' + r.k,
      title: `=${T}A${ri + 2}`,
      sub: '',
      v1: `=${T}${LET(dark)}${ri + 2}`,
      v2: s.light != null && s.light < G.cols.length ? `=${T}${LET(s.light)}${ri + 2}` : '',
      color: s.tcol?.[r.k] ?? 0
    }))
  };
}

function ChartView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const stored = parseSpec(node.attrs.spec) ?? { bars: [], scale: 'pct', sort: 'table', legend: true, lg1: 'Wert', lg2: 'Zusatz', note: '' };
  const { reg, names } = useRegistry(editor);
  const tb = stored.source ? tableBars(editor, stored) : null;
  const own = !tb;
  // bei einer Tabelle als Quelle sind die Balken aus ihr abgeleitet
  const spec: Spec = tb ? { ...stored, bars: tb.bars } : stored;
  const editable = useEditable(editor);
  const [openBar, setOpenBar] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const fx = useActiveFx(editor);
  const [draft, setDraft] = useState<{ id: string; v: string } | null>(null);
  const menu = useCtxMenu<{ id: string }>();
  // Klick neben einen geöffneten Balken schließt ihn wieder
  useEffect(() => {
    if (!openBar) return;
    const off = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('.kbarcfg, .kcrow, .kctx')) setOpenBar(null);
    };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [openBar]);

  const save = (patch: Partial<Spec>) => {
    const p = getPos();
    if (p == null || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(p, 'spec', JSON.stringify({ ...stored, ...patch })));
  };
  const setBar = (id: string, patch: Partial<Bar>) => {
    // Tabelle als Quelle: nur die Farbe je Zeile merken
    if (!own) {
      if (patch.color != null) save({ tcol: { ...stored.tcol, [id.slice(1)]: patch.color } });
      return;
    }
    save({ bars: stored.bars.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  };
  const setSource = (src: string) => {
    setOpenBar(null);
    // von der Tabelle zu eigenen Werten: Formeln übernehmen
    if (!src && tb) return save({ source: '', bars: tb.bars.map((b) => ({ ...b, id: 'b' + rid() })), note: stored.note || `Quelle: „${stored.source}“` });
    save({ source: src, note: stored.note || (src ? `Quelle: „${src}“` : '') });
  };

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
  const rows = openBar || spec.sort === 'table' ? rows0 : rows0.slice().sort((x, y) => (spec.sort === 'desc' ? y.sortA - x.sortA || y.sortB - x.sortB : x.sortA - y.sortA || x.sortB - y.sortB));
  const axis = auto ? [0, 0.25, 0.5, 0.75, 1].map((f) => de(maxV * f, maxV * f < 10 ? 1 : 0)) : ['0 %', '25 %', '50 %', '75 %', '100 %'];
  const hasAdd = vals.some((v) => okN(v.b));
  const dot = BARCOL[spec.bars[0]?.color ?? 0] ?? BARCOL[0];
  const defName = names[0] ?? 'Tabelle1';

  const addBar = () => {
    const b = blankBar();
    save({ bars: [...stored.bars, b] });
    setOpenBar(b.id);
  };

  const field$ = (b: Bar, key: 'title' | 'sub' | 'v1' | 'v2', label: string, ph: string) => {
    const id = b.id + ':' + key;
    // beim Tippen die eigene Kopie zeigen (sonst springt der Cursor, wie früher in der Tabelle)
    const raw = draft?.id === id ? draft.v : String(b[key] ?? '');
    const isF = raw.trim().startsWith('=');
    const foc = field === id;
    const scan = foc && isF && fx && fx.el === document.activeElement ? refScan(raw, fx.caret, () => false) : null;
    const track = (el: HTMLInputElement) =>
      trackFx(editor, el, null, (t) => {
        const s = el.selectionStart ?? el.value.length;
        const e2 = el.selectionEnd ?? s;
        const nv = el.value.slice(0, s) + t + el.value.slice(e2);
        setDraft({ id, v: nv });
        setBar(b.id, { [key]: nv });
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
              setDraft({ id, v: e.target.value });
              setBar(b.id, { [key]: e.target.value });
              track(e.target);
            }}
            onFocus={(e) => {
              setField(id);
              setDraft({ id, v: String(b[key] ?? '') });
              track(e.currentTarget);
            }}
            onSelect={(e) => {
              e.currentTarget.parentElement?.style.setProperty('--sx', `${-e.currentTarget.scrollLeft}px`);
              track(e.currentTarget);
            }}
            onScroll={(e) => e.currentTarget.parentElement?.style.setProperty('--sx', `${-e.currentTarget.scrollLeft}px`)}
            onKeyUp={(e) => e.currentTarget.parentElement?.style.setProperty('--sx', `${-e.currentTarget.scrollLeft}px`)}
            onBlur={(e) => {
              setField(null);
              setDraft(null);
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

  const scales: [Spec['scale'], string][] = [
    ['pct', '0–100 %'],
    ['auto', 'Bis größter Wert']
  ];
  const sorts: [Spec['sort'], string][] = [
    ['table', 'Wie angelegt'],
    ['desc', 'Höchste zuerst'],
    ['asc', 'Niedrigste zuerst']
  ];
  const insBar = (at: number) => {
    const b = blankBar();
    save({ bars: [...stored.bars.slice(0, at), b, ...stored.bars.slice(at)] });
    setOpenBar(b.id);
  };
  const showInTable = (fr: NonNullable<(typeof rows0)[number]['fr']>) => {
    flashRow(fr.name, fr.rowK);
    const el = editor.view.dom.querySelector<HTMLInputElement>(`[data-block="table"] [data-cell="${fr.ri + 2}:0"]`);
    if (el) {
      const hd = document.querySelector('.khdr');
      const off = (hd ? hd.getBoundingClientRect().height : 64) + 80;
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off), behavior: 'smooth' });
    }
  };
  // Rechtsklick: oben Symbole für den Balken, Farbe, dann Skala, Reihenfolge, Legende
  const menuItems = (r: (typeof rows0)[number] | null | undefined): MenuItem[] => {
    const out: MenuItem[] = [];
    if (r) {
      const at = stored.bars.findIndex((x) => x.id === r.b.id);
      if (own)
        out.push({
          icons: [
            { label: 'Balken darüber einfügen', d: IC.rowAbove, run: () => insBar(at) },
            { label: 'Balken darunter einfügen', d: IC.rowBelow, run: () => insBar(at + 1) },
            { label: 'Balken löschen', d: IC.trash, danger: true, run: () => save({ bars: stored.bars.filter((x) => x.id !== r.b.id) }) }
          ]
        });
      else if (r.fr) {
        const fr = r.fr;
        out.push({ label: 'In Tabelle zeigen', run: () => showInTable(fr) });
      }
      out.push({ swatches: BARCOL.map(([l, c1], i) => ({ color: c1, label: 'Farbe ' + l, on: (r.b.color || 0) === i })), pick: (i) => setBar(r.b.id, { color: i }) });
      out.push({ sep: true });
    } else if (own) out.push({ label: 'Neuer Balken', run: addBar }, { sep: true });
    out.push({ head: 'Skala' }, ...scales.map(([v, l]) => ({ label: l, on: spec.scale === v, run: () => save({ scale: v }) })));
    out.push(
      { sep: true },
      { head: 'Reihenfolge' },
      {
        icons: [
          { label: 'Wie angelegt', text: '1 2 3', on: spec.sort === 'table', run: () => save({ sort: 'table' }) },
          { label: 'Höchste zuerst', d: IC.barsDesc, on: spec.sort === 'desc', run: () => save({ sort: 'desc' }) },
          { label: 'Niedrigste zuerst', d: IC.barsAsc, on: spec.sort === 'asc', run: () => save({ sort: 'asc' }) }
        ]
      }
    );
    out.push({ sep: true }, { label: 'Legende', on: spec.legend, run: () => save({ legend: !spec.legend }) });
    return out;
  };
  // Menü in der Leiste: nur woher die Daten kommen
  const dataItems = (): MenuItem[] => {
    const out: MenuItem[] = [{ label: 'Eigene Werte', on: own, run: () => setSource('') }];
    for (const nm of names) out.push({ label: 'Aus „' + nm + '“', on: !own && stored.source?.toLowerCase() === nm.toLowerCase(), run: () => setSource(nm) });
    if (tb && tb.cols.length) {
      out.push({ sep: true }, { head: 'Wert (dunkel)' }, ...tb.cols.map((c) => ({ label: c.name, on: (stored.dark ?? 1) === c.ci, run: () => save({ dark: c.ci, lg1: c.name }) })));
      out.push(
        { sep: true },
        { head: 'bis (hell)' },
        { label: 'Keiner', on: stored.light == null, run: () => save({ light: null }) },
        ...tb.cols.map((c) => ({ label: c.name, on: stored.light === c.ci, run: () => save({ light: c.ci, lg2: c.name }) }))
      );
    }
    return out;
  };

  const bx = menu.m && menu.m.id ? rows0.find((r) => r.b.id === menu.m!.id) : null;

  return (
    <NodeViewWrapper className={`kmod${editable ? '' : ' kro'}`} data-block="chart" contentEditable={false}>
      {editable && (
        <ModBar
          label="Diagramm"
          editor={editor}
          getPos={getPos}
          onRemove={deleteNode}
          extra={
            <button
              className="kb"
              aria-label="Daten des Diagramms"
              title="Daten: woher die Werte kommen"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                menu.openAt(r.left, r.bottom, { id: '#data' });
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={IC.table} />
              </svg>
            </button>
          }
        />
      )}
      {menu.m && menu.m.id === '#data' && <DataOverlay label="Daten des Diagramms" items={dataItems()} onClose={menu.close} />}
      {menu.m && menu.m.id !== '#data' && (
        <CtxMenu x={menu.m.x} y={menu.m.y} label="Diagramm" title={bx ? bx.name : 'Diagramm'} items={menuItems(bx)} onClose={menu.close} />
      )}
      <figure className="kfig" onContextMenu={(e) => editable && menu.open(e, { id: '' }, 260, 520)}>
        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
            <div aria-hidden="true" className="kgridl">
              <span style={{ borderLeft: '1px solid #CFCBC5' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4' }} />
              <span style={{ borderLeft: '1px solid #DCD9D4', borderRight: '1px solid #CFCBC5' }} />
            </div>
            {rows.map((r) => {
              const sel = editable && openBar === r.b.id;
              return (
                <div key={r.b.id}>
                  <div
                    className="kcrow"
                    onContextMenu={(e) => {
                      if (!editable) return;
                      e.stopPropagation();
                      menu.open(e, { id: r.b.id }, 260, 560);
                    }}
                    onClick={(e) => {
                      if (!editable) return;
                      e.stopPropagation();
                      // aus einer Tabelle: dort zeigen, wo die Werte stehen
                      if (!own) return r.fr && showInTable(r.fr);
                      setOpenBar(openBar === r.b.id ? null : r.b.id);
                    }}
                    style={{
                      zIndex: sel ? 3 : 1,
                      opacity: openBar && !sel ? 0.5 : 1,
                      background: sel ? '#EAEAE6' : 'transparent',
                      borderRadius: sel ? '8px 8px 0 0' : 8,
                      cursor: editable ? 'pointer' : 'default',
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
        <div className="kmodfoot" style={{ marginTop: 14 }}>
          {editable && own && (
            <span className="knp" style={{ display: 'flex', gap: 4, marginLeft: -10 }}>
              <button className="kb kaddrc" onClick={addBar}>
                + Balken
              </button>
            </span>
          )}
          {spec.legend && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: '#55524E' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span aria-hidden="true" className="klegdot" style={{ background: dot[1] }} />
                {editable ? <input className="klegin" value={spec.lg1} onChange={(e) => save({ lg1: e.target.value })} aria-label="Beschriftung dunkel" /> : spec.lg1}
              </span>
              {hasAdd && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span aria-hidden="true" className="klegdot" style={{ background: dot[2] }} />
                  {editable ? <input className="klegin" value={spec.lg2} onChange={(e) => save({ lg2: e.target.value })} aria-label="Beschriftung hell" /> : spec.lg2}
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
