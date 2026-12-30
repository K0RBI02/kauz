// Daten von Balkendiagramm und Graph aus einer Tabelle – ohne Oberfläche, damit App und die
// öffentliche Leseseite (web/s.html) dasselbe rechnen.
import { colIdx, de, eur, isTextCol, LET, pct, REFRE, type Grid, type Registry } from './sheetEngine';

export type BarData = { id: string; title: string; sub: string; v1: string; v2: string; color: number };
export type LineData = { id: string; name: string; color: number; values: string[] };

/** Balken aus einer Tabelle: eine Zeile je Balken, Titel aus Spalte A, Werte aus den gewählten Spalten. */
export function barsFromGrid(G: Grid, s: { dark?: number; light?: number | null; tcol?: Record<string, number> }) {
  const T = G.name + '!';
  const cols = G.cols.map((c, ci) => ({ ci, name: c.name || 'Spalte ' + LET(ci) })).filter((c) => c.ci > 0 && !isTextCol(G, c.ci));
  const dark = Math.min(Math.max(1, s.dark ?? 1), G.cols.length - 1);
  const bars: BarData[] = G.rows.map((r, ri) => ({
    id: 't' + r.k,
    title: `=${T}A${ri + 2}`,
    sub: '',
    v1: `=${T}${LET(dark)}${ri + 2}`,
    v2: s.light != null && s.light < G.cols.length ? `=${T}${LET(s.light)}${ri + 2}` : '',
    color: s.tcol?.[r.k] ?? 0
  }));
  return { cols, bars };
}

/**
 * Graph-Daten aus einer Tabelle. Standard: Spalte A = Punkte, jede Zahlenspalte = eine Linie.
 * byRow: jede Zeile eine Linie, die Zahlenspalten sind die Punkte (Beschriftung aus der Kopfzeile).
 */
export function linesFromGrid(G: Grid, byRow: boolean, ncolors: number) {
  const N = G.name + '!';
  const rows = G.rows.map((_r, ri) => ri + 2);
  if (byRow) {
    const cols = G.cols.map((_c, ci) => ci).filter((ci) => ci > 0 && !isTextCol(G, ci));
    return {
      points: cols.map((ci) => `=${N}${LET(ci)}1`),
      lines: rows.map((r, k): LineData => ({ id: 'r' + G.rows[k].k, name: `=${N}A${r}`, color: k % ncolors, values: cols.map((ci) => `=${N}${LET(ci)}${r}`) })),
      rowsK: G.rows.map((r) => r.k)
    };
  }
  const lines: LineData[] = [];
  G.cols.forEach((c, ci) => {
    if (ci === 0 || isTextCol(G, ci)) return;
    lines.push({ id: 't' + ci, name: c.name || 'Spalte ' + (ci + 1), color: lines.length % ncolors, values: rows.map((r) => `=${N}${LET(ci)}${r}`) });
  });
  return { points: rows.map((r) => `=${N}A${r}`), lines, rowsK: G.rows.map((r) => r.k) };
}

/** Runde Achsenschritte (1, 2, 2,5, 5 × 10ⁿ). */
export function niceStep(range: number, n = 4) {
  const raw = range / n || 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/** Written with € or taken from a cell in that format? */
function isEuro(raw: string, R: Registry): boolean {
  const v = String(raw ?? '').trim();
  if (!v.startsWith('=')) return /€\s*$/.test(v);
  // A share of two amounts is no amount
  if (v.includes('/')) return false;
  return Array.from(v.matchAll(REFRE())).some(([, name, col, row]) => {
    const T = R.byName(name);
    const r = Number(row);
    return !!T && r >= 2 && r <= T.footRow && T.fmtOf(r - 2, colIdx(col), r === T.footRow) === 'eur';
  });
}

/** Unit of a chart: the user's choice, otherwise euros as soon as one of the values is an amount. */
export function unitOf(s: { unit?: string }, values: string[], R: Registry): 'eur' | 'number' {
  if (s.unit === 'eur' || s.unit === 'number') return s.unit;
  return values.some((v) => isEuro(v, R)) ? 'eur' : 'number';
}
export const barsUnit = (s: { unit?: string; scale?: string }, bars: Pick<BarData, 'v1' | 'v2'>[], R: Registry) =>
  s.scale === 'auto' ? unitOf(s, bars.flatMap((b) => [b.v1, b.v2]), R) : 'number';

/** Values and axis of a bar chart. `top` is the end of the axis, `at` the place of a mark from 0 to 1. */
export function barsAxis(scale: string | undefined, unit: 'eur' | 'number', max: number) {
  if (scale !== 'auto') return { value: (v: number) => pct(v * 100), top: 1, marks: [0, 0.25, 0.5, 0.75, 1].map((at) => ({ at, text: `${at * 100} %` })) };
  const euro = unit === 'eur';
  const step = niceStep(max > 0 ? max : 1);
  const n = Math.max(1, Math.ceil(max / step - 1e-9));
  const digits = Number.isInteger(step) ? 0 : 2;
  return {
    value: (v: number) => (euro ? eur(v) : de(v, 2)),
    top: n * step,
    marks: Array.from({ length: n + 1 }, (_, i) => ({ at: i / n, text: de(i * step, digits) + (euro ? ' €' : '') }))
  };
}
