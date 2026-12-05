// Diagramm im Dokument: Balken, die ihre Werte live aus einer Tabelle im selben Dokument holen.
import { useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type ReactNodeViewProps } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';

export type TableData = { name: string; head: string[]; rows: string[][] };

const COLORS = ['#2E62B8', '#DCE6F4', '#2F7D4F', '#C98A1E', '#8A4FB3', '#B3261E'];
const LIGHT = new Set(['#DCE6F4']);

/** Alle Tabellen im Dokument, in Reihenfolge. Ohne Namen heißen sie „Tabelle 1“, „Tabelle 2“ … */
export function tablesOf(doc: PMNode): TableData[] {
  const out: TableData[] = [];
  doc.descendants((n) => {
    if (n.type.name !== 'table') return true;
    const rows: string[][] = [];
    n.forEach((row) => {
      const cells: string[] = [];
      row.forEach((c) => cells.push(c.textContent.trim()));
      rows.push(cells);
    });
    out.push({ name: (n.attrs.name as string) || `Tabelle ${out.length + 1}`, head: rows[0] ?? [], rows: rows.slice(1) });
    return false;
  });
  return out;
}

/** „1.060“, „62,5 %“, „420 m²“ → Zahl. Nicht lesbar → null. */
export function num(s: string): number | null {
  let t = s.replace(/[\s %€$]|m²|m2/gi, '');
  if (!t) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

const fmt = (v: number, pct: boolean) =>
  pct ? `${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : v.toLocaleString('de-DE', { maximumFractionDigits: 2 });

const isTotal = (label: string) => /^(gesamt|summe|total|insgesamt)\b/i.test(label);

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

type Attrs = { table: string; label: number; values: string; ref: number; colors: string };

function ChartView({ node, editor, updateAttributes, selected, deleteNode }: ReactNodeViewProps) {
  const a = node.attrs as Attrs;
  const tables = useEditorState({ editor, selector: ({ editor: e }) => tablesOf(e.state.doc) });
  const [cfg, setCfg] = useState(false);
  const values: number[] = safeArr(a.values);
  const colors: string[] = safeArr(a.colors);
  const t = tables.find((x) => x.name === a.table) ?? tables[0];
  const editable = editor.isEditable;

  if (!t) {
    return (
      <NodeViewWrapper className="kchart kchart-empty" contentEditable={false} data-drag-handle>
        Für das Diagramm fehlt eine Tabelle. Leg eine an, dann holt es sich die Werte von dort.
        {editable && (
          <button className="kb ktext" onClick={deleteNode} style={{ marginLeft: 8 }}>
            Entfernen
          </button>
        )}
      </NodeViewWrapper>
    );
  }

  const pct = a.ref >= 0 && a.ref < t.head.length;
  // Die Bezugsspalte selbst ist kein Balken
  const cols = values.filter((c) => c >= 0 && c < t.head.length && c !== a.label && !(pct && c === a.ref));
  const data = t.rows
    .filter((r) => r[a.label] && !isTotal(r[a.label]))
    .map((r) => {
      const base = pct ? num(r[a.ref] ?? '') : null;
      const vals = cols.map((c) => {
        const v = num(r[c] ?? '') ?? 0;
        return pct ? (base ? (v / base) * 100 : 0) : v;
      });
      const sub = pct && base !== null ? `${t.head[a.ref]}: ${r[a.ref]}` : '';
      return { label: r[a.label], sub, vals };
    });
  const totals = data.map((d) => d.vals.reduce((x, y) => x + y, 0));
  const max = pct ? 100 : niceMax(Math.max(0, ...totals));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const color = (i: number) => colors[i] || COLORS[i % COLORS.length];

  return (
    <NodeViewWrapper className={`kchart${selected ? ' sel' : ''}`} contentEditable={false} data-drag-handle>
      {editable && (
        <div className="kchart-tools">
          <button className="kb kicon36" title="Diagramm einstellen" aria-label="Diagramm einstellen" aria-expanded={cfg} onClick={() => setCfg(!cfg)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
              <circle cx="16" cy="7" r="2" />
              <circle cx="10" cy="17" r="2" />
            </svg>
          </button>
          <button className="kb kicon36" title="Diagramm entfernen" aria-label="Diagramm entfernen" onClick={deleteNode}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}
      {cfg && editable && (
        <>
          <div className="scrim" onClick={() => setCfg(false)} aria-hidden="true" />
          <div className="kpop kchart-cfg" role="dialog" aria-label="Diagramm einstellen">
            <label className="kpub-line">
              Tabelle
              <select
                className="ksel bordered"
                value={t.name}
                onChange={(e) => {
                  const nt = tables.find((x) => x.name === e.target.value)!;
                  updateAttributes({ table: nt.name, label: 0, values: JSON.stringify(numericCols(nt)), ref: -1 });
                }}
              >
                {tables.map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="kpub-line">
              Beschriftung
              <select className="ksel bordered" value={a.label} onChange={(e) => updateAttributes({ label: Number(e.target.value) })}>
                {t.head.map((h, i) => (
                  <option key={i} value={i}>
                    {h || `Spalte ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <div className="kpub-line" style={{ alignItems: 'flex-start' }}>
              Balken
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                {t.head.map((h, i) =>
                  i === a.label ? null : (
                    <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#1F1E1D' }}>
                      {values.includes(i) && (
                        <input
                          type="color"
                          className="kchart-col"
                          value={color(cols.indexOf(i))}
                          onChange={(e) => {
                            const next = [...colors];
                            next[cols.indexOf(i)] = e.target.value.toUpperCase();
                            updateAttributes({ colors: JSON.stringify(next) });
                          }}
                          aria-label={`Farbe für ${h}`}
                        />
                      )}
                      {h || `Spalte ${i + 1}`}
                      <input
                        type="checkbox"
                        checked={values.includes(i)}
                        onChange={(e) =>
                          updateAttributes({
                            values: JSON.stringify(e.target.checked ? [...values, i].sort((x, y) => x - y) : values.filter((x) => x !== i))
                          })
                        }
                      />
                    </label>
                  )
                )}
              </div>
            </div>
            <label className="kpub-line">
              Skala
              <select className="ksel bordered" value={a.ref} onChange={(e) => updateAttributes({ ref: Number(e.target.value) })}>
                <option value={-1}>Werte</option>
                {t.head.map((h, i) =>
                  i === a.label ? null : (
                    <option key={i} value={i}>
                      in % von {h || `Spalte ${i + 1}`}
                    </option>
                  )
                )}
              </select>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="kd ksmall" onClick={() => setCfg(false)}>
                Fertig
              </button>
            </div>
          </div>
        </>
      )}
      {!cols.length ? (
        <p style={{ margin: 0, fontSize: 13, color: '#6B6863' }}>Wähl über das Einstellungs-Symbol aus, welche Spalten als Balken erscheinen.</p>
      ) : (
        <>
          <div className="kchart-rows">
            {data.map((d, ri) => {
              let acc = 0;
              return (
                <div key={ri} className="kchart-row">
                  <div className="kchart-lab">
                    <b>{d.label}</b>
                    {d.sub && <span>{d.sub}</span>}
                  </div>
                  <div className="kchart-bar">
                    {ticks.slice(1, -1).map((tk) => (
                      <span key={tk} className="kchart-grid" style={{ left: `${(tk / max) * 100}%` }} />
                    ))}
                    {d.vals.map((v, i) => {
                      const left = acc;
                      acc += v;
                      return (
                        <span
                          key={i}
                          className="kchart-seg"
                          title={`${t.head[cols[i]]}: ${fmt(v, pct)}`}
                          style={{ left: `${Math.min(100, (left / max) * 100)}%`, width: `${Math.max(0, Math.min(100 - (left / max) * 100, (v / max) * 100))}%`, background: color(i) }}
                        />
                      );
                    })}
                    <span
                      className="kchart-val"
                      style={{
                        left: `${Math.min(100, (acc / max) * 100)}%`,
                        transform: (acc / max) * 100 > 78 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)',
                        color: (acc / max) * 100 > 78 && !LIGHT.has(color(d.vals.length - 1)) ? '#fff' : '#1F1E1D'
                      }}
                    >
                      <b>{fmt(d.vals[0] ?? 0, pct)}</b>
                      {d.vals.length > 1 && <span style={{ opacity: 0.8 }}> bis {fmt(acc, pct)}</span>}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="kchart-axis">
            <span />
            <div className="kchart-ticks">
              {ticks.map((tk) => (
                <span key={tk} style={{ left: `${(tk / max) * 100}%` }}>
                  {fmt(tk, pct)}
                </span>
              ))}
            </div>
          </div>
          <div className="kchart-foot">
            <span className="kchart-legend">
              {cols.map((c, i) => (
                <span key={c}>
                  <i style={{ background: color(i) }} />
                  {t.head[c]}
                </span>
              ))}
            </span>
            <span>
              Quelle: „{t.name}“, Spalten {[...(pct ? [a.ref] : []), ...cols].map((c) => t.head[c]).join(', ')}
            </span>
          </div>
        </>
      )}
    </NodeViewWrapper>
  );
}

function safeArr<T = number>(s: string): T[] {
  try {
    const v = JSON.parse(s || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Spalten, in denen (fast) nur Zahlen stehen – ohne die erste (Beschriftung). */
export function numericCols(t: TableData): number[] {
  return t.head
    .map((_, i) => i)
    .filter((i) => i > 0 && t.rows.filter((r) => !isTotal(r[0] ?? '')).some((r) => num(r[i] ?? '') !== null));
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    chart: { insertChart: () => ReturnType };
  }
}

export const Chart = Node.create({
  name: 'chart',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      table: { default: '' },
      label: { default: 0 },
      values: { default: '[]' },
      ref: { default: -1 },
      colors: { default: '[]' }
    };
  },
  parseHTML() {
    return [{ tag: 'figure[data-chart]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-chart': '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ChartView);
  },
  addCommands() {
    return {
      insertChart:
        () =>
        ({ editor, chain }) => {
          const ts = tablesOf(editor.state.doc);
          const t = ts[ts.length - 1];
          if (!t) return false;
          return chain()
            .insertContent({ type: 'chart', attrs: { table: t.name, label: 0, values: JSON.stringify(numericCols(t)), ref: -1 } })
            .run();
        }
    };
  }
});

/** Tabellenname setzen (für die Quelle von Diagrammen). */
export function setTableName(editor: Editor, name: string) {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === 'table') {
      const pos = $from.before(d);
      const old = (n.attrs.name as string) || '';
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, name: name.trim() });
      // Diagramme, die auf den alten Namen zeigen, mitnehmen
      if (old) {
        tr.doc.descendants((c, p) => {
          if (c.type.name === 'chart' && c.attrs.table === old) tr.setNodeMarkup(p, undefined, { ...c.attrs, table: name.trim() });
        });
      }
      editor.view.dispatch(tr);
      return;
    }
  }
}

export function currentTableName(editor: Editor): string {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === 'table') return (n.attrs.name as string) || '';
  }
  return '';
}
