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

/**
 * Kleiner Rechner für die fertig eingesetzte Formel (nur Zahlen, + - * / ^, Klammern).
 * Ersetzt das frühere Function(): kein Ausführen von Code, und „^“ geht wie in Excel (links gebunden,
 * Vorzeichen zuerst: -2^2 = 4). Fehler oder Unendlich → NaN.
 */
export function arith(src: string): number {
  const t = src.replace(/\s+/g, '');
  let i = 0;
  const num1 = (): number => {
    const m = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(t.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const primary = (): number => {
    if (t[i] === '(') {
      i++;
      const v = expr();
      if (t[i] !== ')') throw 0;
      i++;
      return v;
    }
    return num1();
  };
  const unary = (): number => {
    if (t[i] === '-') return i++, -unary();
    if (t[i] === '+') return i++, unary();
    return primary();
  };
  const power = (): number => {
    let v = unary();
    while (t[i] === '^') {
      i++;
      v = Math.pow(v, unary());
    }
    return v;
  };
  const term = (): number => {
    let v = power();
    while (t[i] === '*' || t[i] === '/') {
      const op = t[i++];
      const r = power();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (t[i] === '+' || t[i] === '-') {
      const op = t[i++];
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  try {
    if (!t) return NaN;
    const v = expr();
    return i === t.length && isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

/** Zahl als Text für den Rechner, ohne Exponent („1e-7“ würde sonst wie ein Zellbezug „E7“ aussehen). */
const js = (n: number) => (String(n).includes('e') ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : String(n));

/** Platzhalter für einen Bezug, dessen Zeile oder Spalte gelöscht wurde (Anzeige „#BEZUG“). */
export const BAD_REF = '§BEZUG';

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
  /** Wert einer Zelle für Vergleiche (WENN): Zahl oder Text, NaN bei Fehler */
  valueAt: (ci: number, row: number) => number | string;
  fmtOf: (ri: number, ci: number, isFoot: boolean) => Fmt;
  alOf: (ri: number, ci: number, isFoot: boolean) => Align;
  stOf: (ri: number, ci: number, isFoot: boolean) => NonNullable<Style> | Record<string, never>;
};

// ── WENN ──────────────────────────────────────────────────────────────────

/** Index der passenden schließenden Klammer (Text in Anführungszeichen zählt nicht), -1 wenn keine. */
function closeParen(s: string, open: number): number {
  let d = 0;
  let q = false;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') q = !q;
    else if (!q && ch === '(') d++;
    else if (!q && ch === ')' && --d === 0) return i;
  }
  return -1;
}
/** An einem Zeichen auf oberster Ebene teilen (nicht in Klammern, nicht in Anführungszeichen). */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let d = 0;
  let q = false;
  let cur = '';
  for (const ch of s) {
    if (ch === '"') q = !q;
    else if (!q && ch === '(') d++;
    else if (!q && ch === ')') d--;
    if (ch === sep && !q && d === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
/** Vergleich auf oberster Ebene finden: >=, <=, <>, >, <, = */
function splitCmp(s: string): [string, string, string] | null {
  let d = 0;
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') q = !q;
    else if (!q && ch === '(') d++;
    else if (!q && ch === ')') d--;
    else if (!q && d === 0 && (ch === '<' || ch === '>' || ch === '=')) {
      const two = s.slice(i, i + 2);
      const op = two === '>=' || two === '<=' || two === '<>' ? two : ch;
      return [s.slice(0, i), op, s.slice(i + op.length)];
    }
  }
  return null;
}
/** letzter Aufruf „WENN(“ außerhalb von Anführungszeichen – das ist immer ein innerster */
function lastWenn(s: string): number {
  let q = false;
  let at = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') q = !q;
    else if (!q && /^WENN\(/i.test(s.slice(i, i + 5)) && !/[A-Za-z0-9_ÄÖÜäöüß]/.test(s[i - 1] ?? '')) at = i;
  }
  return at;
}
const hasWenn = (s: string) => lastWenn(s) >= 0;

/**
 * Kreisbezüge erkennen statt die Tiefe zu begrenzen: welche Zellen (über alle Tabellen) gerade
 * berechnet werden. Trifft eine Rechnung wieder auf eine davon, ist es ein Kreis → #FEHLER.
 */
const visiting = new Set<string>();
/** nur gegen einen Überlauf des Aufrufstapels bei extrem langen Ketten */
const MAX_CHAIN = 1500;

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
  // Ergebnisse je Zelle merken: die Tabelle ändert sich nicht, solange es diese Berechnung gibt
  const memo = new Map<number, number>();
  // Einmal von oben nach unten vorrechnen: fortlaufende Ketten (=B2+A3, =B3+A4 …) bleiben so flach,
  // egal welche Zelle zuerst gefragt wird
  let warmed = false;
  const warm = (depth: number) => {
    warmed = true;
    for (let row = 2; row <= footRow; row++)
      for (let ci = 0; ci < g.cols.length; ci++) if (rawAt(ci, row).trim().startsWith('=')) evalCell(ci, row, depth);
  };
  const evalCell = (ci: number, row: number, depth = 0): number => {
    const raw = rawAt(ci, row).trim();
    if (!raw.startsWith('=')) return num(raw);
    // nur ganz oben (nichts in Arbeit): sonst könnte das Vorrechnen fremde Zellen fälschlich als Kreis werten
    if (!warmed && nR > 8 && visiting.size === 0) warm(depth);
    const k = row * 64 + ci;
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    const key = g.name + '\u0000' + k;
    // Kreisbezug: diese Zelle wird gerade schon berechnet
    if (visiting.has(key) || depth > MAX_CHAIN) return NaN;
    visiting.add(key);
    let v: number;
    try {
      let body = raw.slice(1);
      if (hasWenn(body)) {
        const r = resolveWenn(body, depth);
        body = r ?? '';
        if (r == null) v = NaN;
        // WENN mit Text als Ergebnis: zählt in Summen wie Text, also 0
        else if (/^\s*"[^"]*"\s*$/.test(r)) v = 0;
        else v = /["&]/.test(r) ? 0 : evalExpr(r, depth);
      } else {
        // Textformel (mit "…" oder &): zählt in Summen wie Text, also 0
        v = /["&]/.test(raw) ? 0 : evalExpr(body, depth);
      }
    } catch (e) {
      // extrem lange Kette: Aufrufstapel voll → Fehler in dieser Zelle statt Absturz der Ansicht
      if (!(e instanceof RangeError)) throw e;
      v = NaN;
    } finally {
      visiting.delete(key);
    }
    memo.set(k, v);
    return v;
  };
  /** Wert für Vergleiche: Zahl, wo es eine ist, sonst der Text (ohne Fußnoten-Zeichen). */
  const valueAt = (ci: number, row: number): number | string => {
    const raw = rawAt(ci, row).trim();
    if (!raw.startsWith('=')) {
      if (!raw) return '';
      return looksNum(raw) ? num(raw) : raw.replace(FN, '').trim();
    }
    let body = raw.slice(1);
    if (hasWenn(body)) {
      const r = resolveWenn(body, 0);
      if (r == null) return NaN;
      const lit = /^\s*"([^"]*)"\s*$/.exec(r);
      if (lit) return lit[1];
      body = r;
    }
    if (/["&]/.test(body)) return display(ci, row);
    return evalCell(ci, row);
  };
  /**
   * Alle WENN(Bedingung; dann; sonst) von innen nach außen auflösen. Ergebnis ist der Rest der Formel,
   * in dem jedes WENN durch seine Zahl „(…)“ oder seinen Text „"…"“ ersetzt ist; null bei Fehler.
   */
  function resolveWenn(body0: string, depth: number): string | null {
    let body = noStrayEq(body0);
    for (let guard = 0; guard < 100; guard++) {
      const at = lastWenn(body);
      if (at < 0) return body;
      const open = at + 4;
      const close = closeParen(body, open);
      if (close < 0) return null;
      const args = splitTop(body.slice(open + 1, close), ';');
      if (args.length < 2 || args.length > 3) return null;
      const cond = evalCond(args[0], depth);
      if (cond == null) return null;
      const pick = cond ? args[1] : (args[2] ?? '""');
      const v = argValue(pick, depth);
      if (typeof v === 'number' && Number.isNaN(v)) return null;
      const out = typeof v === 'number' ? `(${js(v)})` : `"${v.replace(/"/g, '')}"`;
      body = body.slice(0, at) + out + body.slice(close + 1);
    }
    return null;
  }
  /** Wert eines Arguments: Text in Anführungszeichen, eine Zelle (Zahl oder Text) oder eine Rechnung. */
  function argValue(t0: string, depth: number): number | string {
    const t = t0.trim();
    if (!t) return '';
    const lit = /^"([^"]*)"$/.exec(t);
    if (lit) return lit[1];
    const one = new RegExp(`^(?:(${NM})!)?([A-Za-z])(\\d+)$`).exec(t);
    if (one) {
      const [, nm, c, r] = one;
      const T = !nm || nm.toLowerCase() === g.name.toLowerCase() ? self : ext?.byName(nm);
      return T ? T.valueAt(colIdx(c.toUpperCase()), +r) : NaN;
    }
    // schon aufgelöstes inneres WENN mit Text: „"ja"“ steht dann allein da
    if (/["&]/.test(t)) {
      const txt = textFormula(t);
      return txt ?? NaN;
    }
    return evalExpr(t, depth + 1);
  }
  /** Bedingung: „A2>3“, „B2="ja"“, „C2<>D2“; ohne Vergleich zählt eine Zahl ungleich 0 als erfüllt. */
  function evalCond(c: string, depth: number): boolean | null {
    const parts = splitCmp(c);
    if (!parts) {
      const v = argValue(c, depth);
      if (typeof v === 'number') return Number.isNaN(v) ? null : v !== 0;
      const u = v.trim().toUpperCase();
      return u === 'WAHR' ? true : u === 'FALSCH' || u === '' ? false : null;
    }
    const [l, op, r] = parts;
    // „B2>“ ohne zweite Seite ist ein Tippfehler, kein Vergleich mit leer
    if (!l.trim() || !r.trim()) return null;
    let a = argValue(l, depth);
    let b = argValue(r, depth);
    if ((typeof a === 'number' && Number.isNaN(a)) || (typeof b === 'number' && Number.isNaN(b))) return null;
    // leere Zelle gegen Zahl: wie 0
    if (a === '' && typeof b === 'number') a = 0;
    if (b === '' && typeof a === 'number') b = 0;
    let cmp: number;
    if (typeof a === 'number' && typeof b === 'number') cmp = a === b ? 0 : a < b ? -1 : 1;
    else cmp = String(a).localeCompare(String(b), 'de', { sensitivity: 'base' });
    return op === '=' ? cmp === 0 : op === '<>' ? cmp !== 0 : op === '<' ? cmp < 0 : op === '>' ? cmp > 0 : op === '<=' ? cmp <= 0 : cmp >= 0;
  }
  /** Rechenausdruck ohne „=“ auswerten (Bezüge, SUMME/MIN/MAX/MITTELWERT/ANZAHL, Grundrechenarten). */
  function evalExpr(body0: string, depth = 0): number {
    let body = noStrayEq(body0);
    if (hasWenn(body)) {
      const r = resolveWenn(body, depth);
      if (r == null || /"/.test(r)) return NaN;
      body = r;
    }
    let ex = body.toUpperCase();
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
      // Formel mit Text als Ergebnis (z. B. WENN(…;"ja";…)) zählt bei MIN, MAX, MITTELWERT, ANZAHL nicht mit
      if (!all && r.startsWith('=') && /["&]/.test(r) && typeof (T ?? self).valueAt(x, y) === 'string') return null;
      const v = at(nm, x, y);
      if (Number.isNaN(v)) {
        bad = true;
        return null;
      }
      return v || 0;
    };
    if (ex.includes(BAD_REF.toUpperCase())) return NaN;
    // innerste Funktion zuerst, so lange, bis keine mehr übrig ist (auch verschachtelt: SUMME(B2;MAX(C2:C4)))
    // Inhalt ohne Klammern – außer schon ausgerechneten Ergebnissen innerer Funktionen wie „(9)“
    const FNRE = /(SUMME|MIN|MAX|MITTELWERT|ANZAHL)\(((?:[^()]|\([-0-9.E]+\))*)\)/g;
    for (let guard = 0; guard < 50 && FNRE.test(ex); guard++) {
      FNRE.lastIndex = 0;
      ex = ex.replace(FNRE, (_m, fn: string, args: string) => {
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
        } else if (/^[-+]?[0-9.,]+%?$/.test(t)) {
          vals.push(num(t));
        } else {
          // Rechnung oder Ergebnis einer inneren Funktion: wie eine eigene Formel auswerten
          const v = evalExpr(t, depth + 1);
          if (Number.isNaN(v)) bad = true;
          else vals.push(v);
        }
      }
      let r = 0;
      if (fn === 'SUMME') r = vals.reduce((x, y) => x + y, 0);
      else if (fn === 'ANZAHL') r = vals.length;
      else if (!vals.length) r = 0;
      else if (fn === 'MIN') r = Math.min(...vals);
      else if (fn === 'MAX') r = Math.max(...vals);
      else r = vals.reduce((x, y) => x + y, 0) / vals.length;
      return `(${js(r)})`;
      });
    }
    ex = ex.replace(new RegExp(`(?:(${NM})!)?([A-Z])(\\d+)`, 'g'), (_m, nm, c, r) => {
      const v = at(nm, colIdx(c), +r);
      if (Number.isNaN(v)) bad = true;
      return `(${js(v || 0)})`;
    });
    // „10 %“ ist ein Hundertstel: „=B2*10%“
    ex = ex.replace(/,/g, '.').replace(/%/g, '/100');
    if (bad || !/^[0-9+\-*/^(). E]*$/.test(ex)) return NaN;
    return arith(ex);
  }
  const display = (ci: number, row: number) => {
    const raw = rawAt(ci, row);
    if (row === 1) return raw;
    const isF = raw.trim().startsWith('=');
    if (isF && raw.includes(BAD_REF)) return '#BEZUG';
    const isFoot = row === footRow;
    const f = fmtOf(row - 2, ci, isFoot);
    // WENN: Text als Ergebnis direkt zeigen, sonst wie eine Zahl formatieren
    const wenn = isF && hasWenn(raw);
    if (wenn) {
      const r = resolveWenn(raw.trim().slice(1), 0);
      if (r == null) return '#FEHLER';
      const lit = /^\s*"([^"]*)"\s*$/.exec(r);
      if (lit) return lit[1];
      if (/["&]/.test(r)) return textFormula(r) ?? '#FEHLER';
    }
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
          const key = 'd\u0000' + g.name + '\u0000' + (row * 64 + ci);
          if (visiting.has(key) || visiting.size > MAX_CHAIN) return '#FEHLER';
          visiting.add(key);
          try {
            return (T ?? self).display(x, y);
          } finally {
            visiting.delete(key);
          }
        }
      }
    }
    // Text zusammensetzen: =A2&" m²", =Anbieter!A2 + "Telekom" (mit „+“ steht ein Leerzeichen dazwischen)
    if (isF && !wenn && /["&]/.test(raw)) {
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
        const key = 't\u0000' + T.name + '\u0000' + (+r * 64 + colIdx(c.toUpperCase()));
        if (visiting.has(key) || visiting.size > MAX_CHAIN) return '#FEHLER';
        visiting.add(key);
        try {
          return T.display(colIdx(c.toUpperCase()), +r);
        } finally {
          visiting.delete(key);
        }
      }
      // Rechnung in einem Teil: wie eine Formel auswerten
      const v = evalExpr(t);
      return isNaN(v) ? '#FEHLER' : de(v, 2);
    });
    return out.join(sep === '+' ? ' ' : '');
  }
  const self: Calc = { name: g.name, nR, footRow, rowsK: g.rows.map((r) => r.k), rawAt, evalCell, display, valueAt, fmtOf, alOf, stOf };
  return self;
}

// ── Ändern, mit Mitziehen der Bezüge ───────────────────────────────────────

/**
 * Verschiebung von Bezügen. cell: neuer Text für „C3“ (oder BAD_REF, wenn die Zelle weg ist).
 * range: neuer Text für „B2:B5“; ohne range werden beide Enden einzeln verschoben.
 */
export type Shift = {
  cell: (c: string, r: number) => string;
  range?: (c1: string, r1: number, c2: string, r2: number) => string;
};
/** frühere Bezeichnung, für bestehende Aufrufer */
export type RefMap = Shift;

const REFTOK = new RegExp(`(?:(${NM})!)?([A-Za-z])(\\d+|@|#)(?:\\s*:\\s*([A-Za-z])(\\d+|@|#))?`, 'g');

/**
 * Bezüge in einer Formel umschreiben. sel(name) entscheidet, ob ein Bezug (ohne Name: undefined) betroffen ist.
 * Text in Anführungszeichen bleibt unberührt, ebenso Teile von Namen („SPALTE1“ ist kein Bezug).
 */
export function mapRefs(raw: string, sh: Shift, sel: (nm: string | undefined) => boolean): string {
  if (typeof raw !== 'string' || !raw.trim().startsWith('=')) return raw;
  // an Anführungszeichen teilen: gerade Teile sind Formel, ungerade Text
  return raw
    .split('"')
    .map((part, k) => {
      if (k % 2) return part;
      return part.replace(REFTOK, (m, nm: string | undefined, c1: string, r1: string, c2: string | undefined, r2: string | undefined, off: number, whole: string) => {
        const prev = off > 0 ? whole[off - 1] : '';
        if (prev && /[A-Za-z0-9_ÄÖÜäöüß!§.]/.test(prev)) return m;
        if (!sel(nm)) return m;
        const pre = nm ? nm + '!' : '';
        const n1 = /^\d+$/.test(r1) ? +r1 : NaN;
        const n2 = r2 && /^\d+$/.test(r2) ? +r2 : NaN;
        if (c2) {
          if (sh.range && !isNaN(n1) && !isNaN(n2)) return pre + sh.range(c1.toUpperCase(), n1, c2.toUpperCase(), n2);
          const a = isNaN(n1) ? c1.toUpperCase() + r1 : sh.cell(c1.toUpperCase(), n1);
          const b = isNaN(n2) ? c2.toUpperCase() + r2 : sh.cell(c2.toUpperCase(), n2);
          return a === BAD_REF || b === BAD_REF ? pre + BAD_REF : pre + a + ':' + b;
        }
        if (isNaN(n1)) return m;
        return pre + sh.cell(c1.toUpperCase(), n1);
      });
    })
    .join('"');
}

const mineOf = (G: Grid) => (nm: string | undefined) => !nm || nm.toLowerCase() === G.name.toLowerCase();
const mapAll = (G: Grid, sh: Shift) => {
  const f = (v: string | null) => (v == null ? v : mapRefs(String(v), sh, mineOf(G)));
  G.rows.forEach((r) => (r.cells = r.cells.map(f)));
  G.foot = G.foot.map(f);
  return G;
};

export function insertRow(G: Grid, at: number): [Grid, Shift] {
  G = clone(G);
  const d = at + 2;
  const sh: Shift = { cell: (c, r) => c + (r >= d ? r + 1 : r) };
  mapAll(G, sh);
  G.rows.splice(at, 0, { k: rid(), cells: G.cols.map(() => ''), st: G.cols.map(() => null) });
  return [G, sh];
}
export function deleteRow(G: Grid, at: number): [Grid, Shift] {
  G = clone(G);
  const d = at + 2;
  const sh: Shift = {
    // Bezug genau auf die gelöschte Zeile: „#BEZUG“ statt still auf die nächste Zeile zu zeigen
    cell: (c, r) => (r === d ? BAD_REF : c + (r > d ? r - 1 : r)),
    // Bereiche werden kürzer; ganz gelöscht → „#BEZUG“
    range: (c1, r1, c2, r2) => {
      const lo = Math.min(r1, r2);
      const hi = Math.max(r1, r2);
      const a = lo > d ? lo - 1 : lo;
      const b = hi >= d ? hi - 1 : hi;
      return b < a ? BAD_REF : `${c1}${a}:${c2}${b}`;
    }
  };
  G.rows.splice(at, 1);
  mapAll(G, sh);
  return [G, sh];
}
export function insertCol(G: Grid, at: number): [Grid, Shift] | null {
  if (G.cols.length >= 26) return null;
  G = clone(G);
  const sh: Shift = { cell: (c, r) => (colIdx(c) >= at ? LET(colIdx(c) + 1) : c) + r };
  mapAll(G, sh);
  G.cols.splice(at, 0, { name: 'Neue Spalte', align: 'right', fmt: 'number' });
  G.rows.forEach((r) => {
    r.cells.splice(at, 0, '');
    r.st.splice(at, 0, null);
  });
  G.foot.splice(at, 0, null);
  G.footSt.splice(at, 0, null);
  G.headSt.splice(at, 0, null);
  return [G, sh];
}
export function deleteCol(G: Grid, at: number): [Grid, Shift] | null {
  if (G.cols.length <= 1) return null;
  G = clone(G);
  const sh: Shift = {
    cell: (c, r) => (colIdx(c) === at ? BAD_REF : (colIdx(c) > at ? LET(colIdx(c) - 1) : c) + r),
    range: (c1, r1, c2, r2) => {
      const lo = Math.min(colIdx(c1), colIdx(c2));
      const hi = Math.max(colIdx(c1), colIdx(c2));
      const a = lo > at ? lo - 1 : lo;
      const b = hi >= at ? hi - 1 : hi;
      return b < a ? BAD_REF : `${LET(a)}${r1}:${LET(b)}${r2}`;
    }
  };
  G.cols.splice(at, 1);
  G.rows.forEach((r) => {
    r.cells.splice(at, 1);
    r.st.splice(at, 1);
  });
  G.foot.splice(at, 1);
  G.footSt.splice(at, 1);
  G.headSt.splice(at, 1);
  mapAll(G, sh);
  return [G, sh];
}
/**
 * Nach einer Spalte sortieren. Bezüge auf Datenzeilen wandern mit ihrer Zeile mit (in dieser Tabelle
 * und – über die zurückgegebene Verschiebung – in anderen Modulen), auch Bereiche innerhalb einer Zeile
 * wie „=SUMME(B2:D2)“. Bereiche über mehrere Zeilen („B2:B9“) bleiben stehen.
 * ext: die anderen Tabellen, damit auch Formeln mit Bezügen dorthin richtig sortiert werden.
 */
export function sortCol(G: Grid, ci: number, dir: 1 | -1, ext?: Registry): [Grid, Shift] {
  const C = calc(G, ext);
  G = clone(G);
  const keyed = G.rows.map((r, i) => ({ r, i, v: C.evalCell(ci, i + 2), t: C.display(ci, i + 2) }));
  const text = isTextCol(G, ci);
  keyed.sort((x, y) => {
    const nx = text || isNaN(x.v) || C.rawAt(ci, x.i + 2).trim() === '';
    const ny = text || isNaN(y.v) || C.rawAt(ci, y.i + 2).trim() === '';
    // leere Zellen und Text immer nach den Zahlen
    if (!text && nx !== ny) return nx ? 1 : -1;
    const a = nx ? x.t.toLowerCase() : x.v,
      b = ny ? y.t.toLowerCase() : y.v;
    if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, 'de') * dir;
    return (a > b ? 1 : a < b ? -1 : 0) * dir;
  });
  const newPos = new Map<number, number>();
  keyed.forEach((k, j) => newPos.set(k.i + 2, j + 2));
  const at = (r: number) => newPos.get(r) ?? r;
  const sh: Shift = { cell: (c, r) => c + at(r), range: (c1, r1, c2, r2) => (r1 === r2 ? `${c1}${at(r1)}:${c2}${at(r2)}` : `${c1}${r1}:${c2}${r2}`) };
  G.rows = keyed.map((k) => k.r);
  mapAll(G, sh);
  return [G, sh];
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

/** Bezüge „Alt!…“ in Formeln umbenennen (nur ganze Namen, nicht in Text in Anführungszeichen). */
export const renameRefs = (v: string, oldName: string, newName: string) => {
  if (typeof v !== 'string' || !v.trim().startsWith('=')) return v;
  const re = new RegExp('(^|[^A-Za-z0-9_ÄÖÜäöüß])' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '!', 'gi');
  return v
    .split('"')
    .map((part, k) => (k % 2 ? part : part.replace(re, (_m, pre: string) => pre + newName + '!')))
    .join('"');
};

/** Bezüge auf eine Tabelle („Name!C3“, „Name!B2:B5“; mit first auch Bezüge ohne Namen) verschieben. */
export const shiftNamedRefs = (v: string, name: string, sh: Shift, first = false) =>
  mapRefs(v, sh, (nm) => (nm ? nm.toLowerCase() === name.toLowerCase() : first));

// ── Formeln außerhalb einer Tabelle (Diagramme): Bezüge mit Tabellenname ──

export const REFRE = () => /(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)(?:\s*:\s*([A-Za-z])(\d+))?/g;

export type Registry = { byName: (nm?: string) => Calc | null };

/**
 * Formel außerhalb einer Tabelle (Diagramm, Graph) mit demselben Rechenkern wie in der Tabelle auswerten:
 * alle Funktionen, „%“, „^“, Text mit & oder +. Bezüge ohne Tabellennamen gelten für die erste Tabelle.
 */
function fxCell(s: string, R: Registry): Calc {
  const first = R.byName(undefined)?.name;
  let raw = s.trim();
  // Bezüge ohne Namen auf die erste Tabelle beziehen (nicht in Text in Anführungszeichen)
  if (first) raw = mapRefs(raw, { cell: (c, r) => `${first}!${c}${r}`, range: (c1, r1, c2, r2) => `${first}!${c1}${r1}:${c2}${r2}` }, (nm) => !nm);
  const g: Grid = { name: '__fx', cols: [{ name: '', align: 'right', fmt: 'number' }], rows: [{ k: 'x', cells: [raw], st: [null] }], foot: [''], footSt: [null], headSt: [null] };
  return calc(g, R);
}

export function fxNum(s: string | null | undefined, R: Registry): number | null {
  const str = String(s ?? '').trim();
  if (!str) return null;
  if (!str.startsWith('=')) {
    const isP = /%\s*$/.test(str);
    const t = str.replace(/%\s*$/, '').replace(FN, '').replace(/€/g, '').trim();
    if (!/^[-+]?[0-9.,]+$/.test(t)) return NaN;
    const v = num(t);
    return isP ? v / 100 : v;
  }
  if (str.includes(BAD_REF)) return NaN;
  return fxCell(str, R).evalCell(0, 2);
}

/** Text-Formel: „=Flächen!A2“, „=Flächen!B2&" m²"“, „=A2+"Telekom"“ – wie in der Tabelle. */
export function fxText(s: string | null | undefined, R: Registry): string {
  const str = String(s ?? '');
  if (!str.trim().startsWith('=')) return str;
  const out = fxCell(str, R).display(0, 2);
  return out;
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
