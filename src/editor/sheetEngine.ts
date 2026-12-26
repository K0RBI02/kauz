// Rechenkern der Tabellen im Dokument (nach dem Prototyp):
// Zellen mit Zahlen, Text oder Formeln („=D2/C2“, „=SUMME(B2:B4)“), eine Gesamt-Zeile,
// Formate je Spalte/Zelle und Bezüge aus anderen Tabellen und Diagrammen („Flächen!D3“).

/** eur: Buchhaltung – immer zwei Nachkommastellen und „€“ dahinter */
export type Fmt = 'number' | 'percent' | 'eur' | 'text';
export type Align = 'left' | 'center' | 'right';
export type Style = { bg?: string; fmt?: Fmt; al?: Align } | null;
export type Col = { name: string; align: Align; fmt: Fmt; w?: number };
export type Row = { k: string; cells: (string | null)[]; st: Style[] };
export type Grid = {
  name: string;
  cols: Col[];
  rows: Row[];
  foot: (string | null)[];
  footSt: Style[];
  headSt: Style[];
  note?: string;
};

/** Spalte mit Text statt Zahlen: „Text“ ist seit dem gemeinsamen Format „123 / Abc“ kein eigener Modus mehr,
 *  daher am Inhalt erkennen (ein Wert ohne Zahl und keiner mit Zahl → Textspalte). */
/** Sieht der Eintrag wie eine Zahl aus? („1.060“, „-62,5 %“, „3,5 €“) – „1&1“, „O2“ oder „08150“ sind Text. */
export const looksNum = (raw: string) => {
  const v = raw.replace(FN, '').replace(/€/g, '').trim();
  return /^[-+]?(0|[1-9]\d{0,2}(\.\d{3})+|[1-9]\d*)(,\d+)?\s*%?$/.test(v) || /^[-+]?0?,\d+\s*%?$/.test(v);
};

export function isTextCol(G: Grid, ci: number): boolean {
  if (G.cols[ci]?.fmt === 'text') return true;
  let txt = false;
  for (const r of G.rows) {
    const v = String(r.cells[ci] ?? '').trim();
    if (!v.replace(FN, '').trim()) continue;
    if (v.startsWith('=') || looksNum(v)) return false;
    txt = true;
  }
  return txt;
}

/** „=A1/24+=B2“: ein weiteres „=“ hinter einem Rechenzeichen ist ein Tippfehler und wird ignoriert
 *  (nicht in Anführungszeichen, damit Text wie "a=b" bleibt). */
export const noStrayEq = (body: string) => {
  let out = '';
  let q = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') q = !q;
    if (!q && ch === '=') {
      const prev = out.trimEnd().slice(-1);
      if (prev === '' || '+-*/(;&'.includes(prev)) continue;
    }
    out += ch;
  }
  return out;
};

/** Manche Tastaturen (z. B. Linux mit deutscher Belegung) machen aus „^“ + „1“ gleich „¹“.
 *  Für Fußnoten „[^1]“ die hochgestellten Ziffern hinter „[“ wieder in „^1“ zurückverwandeln. */
const SUPD = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export const unSup = (t: string) => [...t].map((ch) => (SUPD.includes(ch) ? String(SUPD.indexOf(ch)) : ch)).join('');
export const fixFnSup = (v: string) => v.replace(/\[\^?([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_m, d: string) => '[^' + unSup(d));

export const LET = (i: number) => String.fromCharCode(65 + i);
export const colIdx = (L: string) => L.toUpperCase().charCodeAt(0) - 65;

/** „1.060“, „62,5 %“ → Zahl (Prozent als Anteil). Nicht lesbar → 0, wie im Prototyp. */
export const num = (v: unknown) => {
  // Fußnoten-Zeichen („[^1]“) und ein „€“ gehören nicht zur Zahl
  let s = String(v ?? '').replace(FN, '').replace(/€/g, '').trim();
  const isP = /%\s*$/.test(s);
  s = s.replace(/%\s*$/, '').trim();
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : isP ? n / 100 : n;
};
/** Tabellenname in Formeln (großgeschrieben verglichen) */
const NM = '[A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*';
const FN = /\s*\[\^\d{1,3}\]/g;
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Fußnoten-Zeichen eines Zellwerts als hochgestellte Ziffern (für die Anzeige hinter der Zahl). */
const fnMarks = (raw: string) => (raw.match(FN) ?? []).map((m) => m.replace(/\D/g, '').replace(/\d/g, (d) => SUP[+d])).join(' ');
export const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
export const de = (n: number, d?: number) => n.toLocaleString('de-DE', { maximumFractionDigits: d ?? 0 });
export const pct = (n: number) => de(Math.round(n * 10) / 10, 1) + ' %';

let seq = 0;
export const rid = () => Date.now().toString(36) + (seq++).toString(36);

export function newGrid(name: string): Grid {
  const k = rid();
  return {
    name,
    cols: [
      { name: 'Spalte A', align: 'left', fmt: 'text' },
      { name: 'Spalte B', align: 'right', fmt: 'number' },
      { name: 'Spalte C', align: 'right', fmt: 'number' }
    ],
    rows: [0, 1, 2].map((i) => ({ k: k + 'r' + i, cells: ['', '', ''], st: [null, null, null] })),
    foot: ['Gesamt', null, null],
    footSt: [null, null, null],
    headSt: [null, null, null],
    note: ''
  };
}

/** Lücken auffüllen, damit alle Listen gleich lang sind. */
export function norm(G: Grid): Grid {
  const n = G.cols.length;
  const fill = <T>(a: T[] | undefined, v: T) => {
    const b = (a ?? []).slice(0, n);
    while (b.length < n) b.push(v);
    return b;
  };
  G.rows.forEach((r) => {
    r.cells = fill(r.cells, '');
    r.st = fill(r.st, null);
  });
  G.foot = fill(G.foot, null);
  G.footSt = fill(G.footSt, null);
  G.headSt = fill(G.headSt, null);
  return G;
}

export const clone = (G: Grid): Grid => norm(JSON.parse(JSON.stringify(G)));

export function parseGrid(s: string | null | undefined): Grid | null {
  if (!s) return null;
  try {
    const g = JSON.parse(s) as Grid;
    return g && Array.isArray(g.cols) && Array.isArray(g.rows) ? norm(g) : null;
  } catch {
    return null;
  }
}

/** Auswertung einer Tabelle: Rohwert, Zahl und Anzeige je Zelle. Zeile 1 = Kopf, 2… = Daten, letzte = Gesamt. */
export type Calc = {
  name: string;
  nR: number;
  footRow: number;
  rowsK: string[];
  rawAt: (ci: number, row: number) => string;
  evalCell: (ci: number, row: number, depth?: number) => number;
  display: (ci: number, row: number) => string;
  fmtOf: (ri: number, ci: number, isFoot: boolean) => Fmt;
  alOf: (ri: number, ci: number, isFoot: boolean) => Align;
  stOf: (ri: number, ci: number, isFoot: boolean) => NonNullable<Style> | Record<string, never>;
};

/** ext: die anderen Tabellen im Dokument, für Bezüge wie „=Anbieter!B3“ */
export function calc(g: Grid, ext?: Registry): Calc {
  const nR = g.rows.length;
  const footRow = nR + 2;
  const stOf = (ri: number, ci: number, isFoot: boolean) => ((isFoot ? g.footSt : g.rows[ri]?.st) ?? [])[ci] ?? {};
  const fmtOf = (ri: number, ci: number, isFoot: boolean) => (stOf(ri, ci, isFoot) as NonNullable<Style>).fmt ?? g.cols[ci]?.fmt ?? 'number';
  const alOf = (ri: number, ci: number, isFoot: boolean) => (stOf(ri, ci, isFoot) as NonNullable<Style>).al ?? g.cols[ci]?.align ?? 'right';
  const rawAt = (ci: number, row: number): string => {
    // Zeile 1 = Spaltenköpfe (als Text nutzbar, z. B. für Titel und Untertitel im Diagramm)
    if (row === 1) return String(g.cols[ci]?.name ?? '');
    if (row >= 2 && row <= nR + 1) {
      const s = String(g.rows[row - 2].cells[ci] ?? '');
      return s.trim().startsWith('=') ? s.replace(/@/g, String(row)) : s;
    }
    if (row === footRow) {
      const f = g.foot[ci];
      if (f == null) return ci === 0 ? '' : `=SUMME(${LET(ci)}2:${LET(ci)}${nR + 1})`;
      const s = String(f);
      return s.trim().startsWith('=') ? s.replace(/#/g, String(footRow)) : s;
    }
    return '';
  };
  const evalCell = (ci: number, row: number, depth = 0): number => {
    const raw = rawAt(ci, row).trim();
    if (!raw.startsWith('=')) return num(raw);
    if (depth > 10) return NaN;
    // Textformel (mit "…" oder &): zählt in Summen wie Text, also 0
    if (/["&]/.test(raw)) return 0;
    return evalExpr(raw.slice(1), depth);
  };
  /** Rechenausdruck ohne „=“ auswerten (Bezüge, SUMME/MIN/MAX/MITTELWERT/ANZAHL, Grundrechenarten). */
  function evalExpr(body: string, depth = 0): number {
    let ex = noStrayEq(body).toUpperCase();
    let bad = false;
    // Bezug in diese oder (mit „Name!“) eine andere Tabelle des Dokuments
    const at = (nm: string | undefined, x: number, y: number) => {
      if (!nm || nm.toLowerCase() === g.name.toLowerCase()) return evalCell(x, y, depth + 1);
      const T = ext?.byName(nm);
      return T ? T.evalCell(x, y, depth + 1) : NaN;
    };
    // SUMME, MIN, MAX, MITTELWERT, ANZAHL: Bereiche („B2:B5“, auch „Anbieter!B2:B5“), einzelne Zellen
    // oder Zahlen, getrennt mit „;“. Außer bei SUMME zählen leere Zellen und Text nicht mit.
    const cellVal = (nm: string | undefined, x: number, y: number, all: boolean): number | null => {
      const T = !nm || nm.toLowerCase() === g.name.toLowerCase() ? null : ext?.byName(nm);
      if (nm && !T && nm.toLowerCase() !== g.name.toLowerCase()) {
        bad = true;
        return null;
      }
      const r = String((T ? T.rawAt(x, y) : rawAt(x, y)) ?? '').trim();
      if (!all && !r.startsWith('=')) {
        const bare = r.replace(/\s*\[\^\d{1,3}\]/g, '').replace(/[€%\s]/g, '');
        if (!bare || isNaN(parseFloat(bare.replace(/\./g, '').replace(',', '.')))) return null;
      }
      const v = at(nm, x, y);
      if (Number.isNaN(v)) {
        bad = true;
        return null;
      }
      return v || 0;
    };
    ex = ex.replace(/(SUMME|MIN|MAX|MITTELWERT|ANZAHL)\(([^()]*)\)/g, (_m, fn: string, args: string) => {
      const all = fn === 'SUMME';
      const vals: number[] = [];
      for (const part of args.split(';')) {
        const t = part.trim();
        if (!t) continue;
        const rg = new RegExp(`^(?:(${NM})!)?([A-Z])(\\d+)\\s*:\\s*([A-Z])(\\d+)$`).exec(t);
        const one = new RegExp(`^(?:(${NM})!)?([A-Z])(\\d+)$`).exec(t);
        if (rg) {
          const [, nm, c1, r1, c2, r2] = rg;
          const a = colIdx(c1),
            b = colIdx(c2);
          for (let x = Math.min(a, b); x <= Math.max(a, b); x++)
            for (let y = Math.min(+r1, +r2); y <= Math.max(+r1, +r2); y++) {
              const v = cellVal(nm, x, y, all);
              if (v != null) vals.push(v);
            }
        } else if (one) {
          const v = cellVal(one[1], colIdx(one[2]), +one[3], all);
          if (v != null) vals.push(v);
        } else {
          const v = num(t);
          if (/^[-+]?[0-9.,]+$/.test(t)) vals.push(v);
          else bad = true;
        }
      }
      let r = 0;
      if (fn === 'SUMME') r = vals.reduce((x, y) => x + y, 0);
      else if (fn === 'ANZAHL') r = vals.length;
      else if (!vals.length) r = 0;
      else if (fn === 'MIN') r = Math.min(...vals);
      else if (fn === 'MAX') r = Math.max(...vals);
      else r = vals.reduce((x, y) => x + y, 0) / vals.length;
      return `(${r})`;
    });
    ex = ex.replace(new RegExp(`(?:(${NM})!)?([A-Z])(\\d+)`, 'g'), (_m, nm, c, r) => {
      const v = at(nm, colIdx(c), +r);
      if (Number.isNaN(v)) bad = true;
      return `(${v || 0})`;
    });
    ex = ex.replace(/,/g, '.');
    if (bad || !/^[0-9+\-*/(). ]*$/.test(ex)) return NaN;
    try {
      const v = Function(`return (${ex})`)() as number;
      return isFinite(v) ? v : NaN;
    } catch {
      return NaN;
    }
  }
  const display = (ci: number, row: number) => {
    const raw = rawAt(ci, row);
    if (row === 1) return raw;
    const isF = raw.trim().startsWith('=');
    const isFoot = row === footRow;
    const f = fmtOf(row - 2, ci, isFoot);
    // „=A3“ oder „=Anbieter!B3“ allein: die Zelle 1:1 übernehmen (auch Text, mit ihrem Format)
    if (isF) {
      const one = new RegExp(`^=\\s*(?:(${NM})!)?([A-Za-z])(\\d+)\\s*$`).exec(raw.trim());
      if (one) {
        const [, nm, c, r] = one;
        const T = !nm || nm.toLowerCase() === g.name.toLowerCase() ? null : ext?.byName(nm);
        if (nm && !T && nm.toLowerCase() !== g.name.toLowerCase()) return '#FEHLER';
        const x = colIdx(c.toUpperCase());
        const y = +r;
        if (!(x === ci && y === row && !T)) {
          if (oneDepth > 8) return '#FEHLER';
          oneDepth++;
          try {
            return (T ?? self).display(x, y);
          } finally {
            oneDepth--;
          }
        }
      }
    }
    // Text zusammensetzen: =A2&" m²", =Anbieter!A2 + "Telekom" (mit „+“ steht ein Leerzeichen dazwischen)
    if (isF && /["&]/.test(raw)) {
      const t = textFormula(raw.trim().slice(1));
      if (t != null) return t;
    }
    if (f === 'text' && !isF) return raw;
    // Zahl mit Fußnote („-100 [^1]“): Zahl formatieren, Fußnote hochgestellt dahinter
    const marks = isF ? '' : fnMarks(raw);
    const bare = raw.replace(FN, '').replace(/€/g, '');
    if (!isF && (bare.trim() === '' || !looksNum(raw))) return raw;
    const v = evalCell(ci, row);
    if (isNaN(v)) return isF ? '#FEHLER' : raw;
    const out = f === 'percent' ? pct(v * 100) : f === 'eur' ? eur(v) : de(v, 2);
    return marks ? `${out} ${marks}` : out;
  };
  /** Teile an & (oder, wenn kein & vorkommt, an +) außerhalb von Anführungszeichen trennen und als Text verbinden. */
  function textFormula(body0: string): string | null {
    const body = noStrayEq(body0);
    const sep = body.includes('&') ? '&' : '+';
    const parts: string[] = [];
    let cur = '';
    let q = false;
    for (const ch of body) {
      if (ch === '"') q = !q;
      if (ch === sep && !q) {
        parts.push(cur);
        cur = '';
      } else cur += ch;
    }
    parts.push(cur);
    if (parts.length < 2 && !/^\s*".*"\s*$/.test(body)) return null;
    const out = parts.map((p) => {
      const t = p.trim();
      const lit = /^"(.*)"$/.exec(t);
      if (lit) return lit[1];
      const one = new RegExp(`^(?:(${NM})!)?([A-Za-z])(\\d+)$`).exec(t);
      if (one) {
        const [, nm, c, r] = one;
        const T = !nm || nm.toLowerCase() === g.name.toLowerCase() ? self : ext?.byName(nm);
        if (!T) return '#FEHLER';
        if (oneDepth > 8) return '#FEHLER';
        oneDepth++;
        try {
          return T.display(colIdx(c.toUpperCase()), +r);
        } finally {
          oneDepth--;
        }
      }
      // Rechnung in einem Teil: wie eine Formel auswerten
      const v = evalExpr(t);
      return isNaN(v) ? '#FEHLER' : de(v, 2);
    });
    return out.join(sep === '+' ? ' ' : '');
  }
  const self: Calc = { name: g.name, nR, footRow, rowsK: g.rows.map((r) => r.k), rawAt, evalCell, display, fmtOf, alOf, stOf };
  return self;
}
/** Schutz gegen Kreisbezüge bei „=Zelle“-Übernahmen */
let oneDepth = 0;

// ── Ändern, mit Mitziehen der Bezüge ───────────────────────────────────────

const shiftRefs = (raw: string, map: (c: string, r: string) => string) =>
  String(raw).replace(/([A-Za-z])(\d+|@|#)/g, (m, c: string, r: string, off: number, whole: string) =>
    // Bezüge in andere Tabellen („Name!B3“) nicht verschieben
    off > 0 && /[A-Za-z!]/.test(whole[off - 1]) ? m : map(c.toUpperCase(), r)
  );
const colShift = (at: number, delta: number) => (raw: string | null) =>
  raw == null ? raw : String(raw).startsWith('=') ? shiftRefs(raw, (c, r) => (colIdx(c) >= at ? LET(Math.max(0, colIdx(c) + delta)) : c) + r) : raw;
const rowShift = (at: number, delta: number) => (raw: string | null) =>
  raw == null ? raw : String(raw).startsWith('=') ? shiftRefs(raw, (c, r) => (/^\d+$/.test(r) && +r >= at ? c + Math.max(2, +r + delta) : c + r)) : raw;
const delShift = (del: number) => (raw: string | null) => {
  if (raw == null || !String(raw).startsWith('=')) return raw;
  const s = String(raw).replace(/([A-Za-z])(\d+)\s*:\s*([A-Za-z])(\d+)/g, (_m, c1: string, r1: string, c2: string, r2: string) => {
    let a = +r1,
      b = +r2;
    if (a > del) a--;
    if (b >= del) b--;
    if (b < a) b = a;
    return c1.toUpperCase() + a + ':' + c2.toUpperCase() + b;
  });
  return s.replace(/(^|[^A-Za-z:])([A-Za-z])(\d+)(?!\s*:)/g, (_m, pre: string, c: string, r: string) => pre + c.toUpperCase() + (+r > del ? +r - 1 : +r));
};
const mapAll = (G: Grid, f: (v: string | null) => string | null) => {
  G.rows.forEach((r) => (r.cells = r.cells.map(f)));
  G.foot = G.foot.map(f);
  return G;
};

/** Verschiebung der Bezüge anderer Module auf diese Tabelle („Name!C3“). */
export type RefMap = (c: string, r: number) => string;

export function insertRow(G: Grid, at: number): [Grid, RefMap] {
  G = clone(G);
  mapAll(G, rowShift(at + 2, 1));
  G.rows.splice(at, 0, { k: rid(), cells: G.cols.map(() => ''), st: G.cols.map(() => null) });
  return [G, (c, r) => c + (r >= at + 2 ? r + 1 : r)];
}
export function deleteRow(G: Grid, at: number): [Grid, RefMap] {
  G = clone(G);
  G.rows.splice(at, 1);
  mapAll(G, delShift(at + 2));
  return [G, (c, r) => c + (r > at + 2 ? r - 1 : r)];
}
export function insertCol(G: Grid, at: number): [Grid, RefMap] | null {
  if (G.cols.length >= 26) return null;
  G = clone(G);
  mapAll(G, colShift(at, 1));
  G.cols.splice(at, 0, { name: 'Neue Spalte', align: 'right', fmt: 'number' });
  G.rows.forEach((r) => {
    r.cells.splice(at, 0, '');
    r.st.splice(at, 0, null);
  });
  G.foot.splice(at, 0, null);
  G.footSt.splice(at, 0, null);
  G.headSt.splice(at, 0, null);
  return [G, (c, r) => (colIdx(c) >= at ? LET(colIdx(c) + 1) : c) + r];
}
export function deleteCol(G: Grid, at: number): [Grid, RefMap] | null {
  if (G.cols.length <= 1) return null;
  G = clone(G);
  G.cols.splice(at, 1);
  G.rows.forEach((r) => {
    r.cells.splice(at, 1);
    r.st.splice(at, 1);
  });
  G.foot.splice(at, 1);
  G.footSt.splice(at, 1);
  G.headSt.splice(at, 1);
  mapAll(G, colShift(at + 1, -1));
  return [G, (c, r) => (colIdx(c) > at ? LET(colIdx(c) - 1) : c) + r];
}
export function sortCol(G: Grid, ci: number, dir: 1 | -1): Grid {
  const C = calc(G);
  G = clone(G);
  const keyed = G.rows.map((r, i) => ({ r, v: C.evalCell(ci, i + 2), t: C.rawAt(ci, i + 2) }));
  keyed.sort((x, y) => {
    const nx = isNaN(x.v) || x.t.trim() === '' || G.cols[ci].fmt === 'text';
    const a = nx ? x.t.toLowerCase() : x.v,
      b = nx ? y.t.toLowerCase() : y.v;
    return (a > b ? 1 : a < b ? -1 : 0) * dir;
  });
  G.rows = keyed.map((k) => k.r);
  return G;
}

export type Scope = 'cell' | 'col' | 'row';
/** Stil setzen. r: Tabellenzeile (2…, Gesamt = nR+2), c: Spalte. */
export function applyStyle(G: Grid, cx: { r: number; c: number; scope: Scope }, key: 'bg' | 'fmt' | 'al', val: string | null): Grid {
  G = clone(G);
  const put = (arr: Style[], ci: number) => {
    const o: Record<string, string> = { ...(arr[ci] ?? {}) };
    if (val == null) delete o[key];
    else o[key] = val;
    arr[ci] = Object.keys(o).length ? (o as Style) : null;
  };
  const rowArr = (r: number) => (r === G.rows.length + 2 ? G.footSt : G.rows[r - 2].st);
  if (cx.scope === 'col') {
    if (key === 'fmt') G.cols[cx.c].fmt = (val as Fmt) || 'number';
    if (key === 'al') G.cols[cx.c].align = (val as Align) || 'right';
    const strip = (arr: Style[]) => {
      const o: Record<string, string> = { ...(arr[cx.c] ?? {}) };
      delete o[key];
      if (key === 'bg' && val) o.bg = val;
      arr[cx.c] = Object.keys(o).length ? (o as Style) : null;
    };
    G.rows.forEach((r) => strip(r.st));
    strip(G.footSt);
    if (key === 'bg') put(G.headSt, cx.c);
  } else if (cx.scope === 'row') {
    const arr = rowArr(cx.r);
    G.cols.forEach((_c, ci) => put(arr, ci));
  } else put(rowArr(cx.r), cx.c);
  return G;
}

/** Bezüge „Alt!…“ in Formeln umbenennen. */
export const renameRefs = (v: string, oldName: string, newName: string) =>
  v.replace(new RegExp(oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '!', 'gi'), newName + '!');

/** Bezüge „Name!C3“ mit einer Verschiebung umschreiben. */
export const shiftNamedRefs = (v: string, name: string, map: RefMap) =>
  v.trim().startsWith('=')
    ? v.replace(new RegExp('(' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '!)([A-Za-z])(\\d+)', 'gi'), (_m, pfx: string, c: string, r: string) => pfx + map(c.toUpperCase(), +r))
    : v;

// ── Formeln außerhalb einer Tabelle (Diagramme): Bezüge mit Tabellenname ──

export const REFRE = () => /(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)(?:\s*:\s*([A-Za-z])(\d+))?/g;

export type Registry = { byName: (nm?: string) => Calc | null };

export function fxNum(s: string | null | undefined, R: Registry): number | null {
  const str = String(s ?? '').trim();
  if (!str) return null;
  if (!str.startsWith('=')) {
    const isP = /%\s*$/.test(str);
    const t = str.replace(/%\s*$/, '').trim();
    if (!/^[-+]?[0-9.,]+$/.test(t)) return NaN;
    const v = num(t);
    return isP ? v / 100 : v;
  }
  const flag = { bad: false };
  const refVal = (nm: string | undefined, c1: string, r1: string, c2?: string, r2?: string) => {
    const T = R.byName(nm);
    if (!T) {
      flag.bad = true;
      return 0;
    }
    if (!c2) return T.evalCell(colIdx(c1), +r1) || 0;
    let sum = 0;
    const a = colIdx(c1),
      b = colIdx(c2);
    for (let x = Math.min(a, b); x <= Math.max(a, b); x++) for (let y = Math.min(+r1, +r2!); y <= Math.max(+r1, +r2!); y++) sum += T.evalCell(x, y) || 0;
    return sum;
  };
  let ex = str.slice(1).replace(/SUMME\(([^)]*)\)/gi, (_m, inner: string) => {
    let sum = 0;
    String(inner).replace(REFRE(), (mm, nm, c1, r1, c2, r2) => {
      sum += refVal(nm, c1, r1, c2, r2);
      return mm;
    });
    return `(${sum})`;
  });
  ex = ex.replace(REFRE(), (_m, nm, c1, r1, c2, r2) => `(${refVal(nm, c1, r1, c2, r2)})`);
  ex = ex.replace(/,/g, '.');
  if (flag.bad || !/^[0-9+\-*/(). ]*$/.test(ex)) return NaN;
  try {
    const v = Function(`return (${ex})`)() as number;
    return isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

const splitAmp = (s: string) => {
  const out: string[] = [];
  let cur = '',
    q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (ch === '&' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
};

/** Text-Formel: „=Flächen!A2“, „=Flächen!B2&" m²"“ */
export function fxText(s: string | null | undefined, R: Registry): string {
  const str = String(s ?? '');
  if (!str.trim().startsWith('=')) return str;
  return splitAmp(str.trim().slice(1))
    .map((part) => {
      const t = part.trim();
      if (/^".*"$/.test(t)) return t.slice(1, -1).replace(/""/g, '"');
      const m = /^(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)$/.exec(t);
      if (m) {
        const T = R.byName(m[1]);
        return T ? String(T.display(colIdx(m[2]), +m[3])) : '#BEZUG';
      }
      const v = fxNum('=' + t, R);
      return v == null || isNaN(v) ? '#FEHLER' : de(v, 2);
    })
    .join('');
}

const REFCOL = [
  [46, 98, 184],
  [201, 138, 30],
  [62, 155, 98],
  [138, 92, 194],
  [192, 80, 77]
];

/** Formel einfärben: Teile mit Farbe, und welche Zellen (der eigenen Tabelle) zum Bezug unter dem Cursor gehören. */
export function refScan(raw: string, caret: number, isMine: (nm?: string) => boolean) {
  const out: { ring: Record<string, number[]>; segs: { t: string; ink: string }[] } = { ring: {}, segs: [] };
  const re = REFRE();
  const used: Record<string, number> = {};
  let k = 0,
    last = 0,
    m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const s = m.index,
      e = s + m[0].length;
    if (!m[1] && s > 0 && /[A-Za-z0-9_!ÄÖÜäöüß]/.test(raw[s - 1])) continue;
    const key = m[0].replace(/\s/g, '').toUpperCase();
    if (used[key] == null) used[key] = k++;
    const col = REFCOL[used[key] % REFCOL.length];
    if (s > last) out.segs.push({ t: raw.slice(last, s), ink: '#1F1E1D' });
    out.segs.push({ t: m[0], ink: `rgb(${col.join(',')})` });
    last = e;
    if (caret >= s && caret <= e && isMine(m[1])) {
      const put = (c: number, r: number) => (out.ring[r + ':' + c] = col);
      if (m[4]) {
        const a = colIdx(m[2]),
          b = colIdx(m[4]);
        for (let x = Math.min(a, b); x <= Math.max(a, b); x++) for (let y = Math.min(+m[3], +m[5]); y <= Math.max(+m[3], +m[5]); y++) put(x, y);
      } else put(colIdx(m[2]), +m[3]);
    }
  }
  if (last < raw.length) out.segs.push({ t: raw.slice(last), ink: '#1F1E1D' });
  return out;
}
