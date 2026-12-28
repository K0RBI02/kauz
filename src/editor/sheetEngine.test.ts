import { describe, expect, it } from 'vitest';
import {
  calc,
  type Calc,
  deleteCol,
  deleteRow,
  fxNum,
  fxText,
  type Grid,
  insertCol,
  insertRow,
  looksNum,
  norm,
  num,
  type Registry,
  renameRefs,
  shiftNamedRefs,
  sortCol
} from './sheetEngine';

/** Rows start at table row 2, row 1 holds the column names. */
function table(rows: string[][], name = 'Tabelle1', fmt: Grid['cols'][number]['fmt'] = 'number'): Grid {
  return norm({
    name,
    cols: rows[0].map((_, i) => ({ name: 'Spalte ' + String.fromCharCode(65 + i), align: 'right', fmt })),
    rows: rows.map((cells, i) => ({ k: 'r' + i, cells: [...cells], st: [] })),
    foot: [],
    footSt: [],
    headSt: []
  });
}

function registry(...grids: Grid[]): Registry {
  const all: Calc[] = [];
  const reg: Registry = { byName: (nm) => (nm ? (all.find((c) => c.name.toLowerCase() === nm.toLowerCase()) ?? null) : (all[0] ?? null)) };
  grids.forEach((g) => all.push(calc(g, reg)));
  return reg;
}

/** Shows what a formula in C2 displays next to the values A2:B4. */
const show = (formula: string) =>
  calc(
    table([
      ['10', '4', formula],
      ['20', '', ''],
      ['30', 'Text', '']
    ])
  ).display(2, 2);

describe('reading numbers', () => {
  it.each([
    ['1.060', 1060],
    ['1.234.567,89', 1234567.89],
    ['62,5 %', 0.625],
    ['3,50 €', 3.5],
    ['-100 [^1]', -100],
    ['Text', 0],
    ['', 0]
  ])('%s', (raw, value) => expect(num(raw)).toBeCloseTo(value));

  it('keeps names and codes as text', () => {
    for (const v of ['1&1', 'O2', '08150', '12a']) expect(looksNum(v)).toBe(false);
    for (const v of ['1.060', '-62,5 %', '3,50 €', '0,5', '7 [^2]']) expect(looksNum(v)).toBe(true);
  });
});

describe('calculator', () => {
  const value = (src: string) => calc(table([['=' + src]])).evalCell(0, 2);

  it.each([
    ['2+3*4', 14],
    ['(2+3)*4', 20],
    ['2^3', 8],
    ['-2^2', 4],
    ['10/4', 2.5],
    ['2--3', 5],
    ['100/10%', 1000],
    ['1.000*2', 2000],
    ['1.234,5+1', 1235.5],
    ['0.125*8', 1],
    ['MAX(0;(5-2)*2)', 6],
    ['SUMME (1;2)', 3]
  ])('%s', (src, result) => expect(value(src)).toBe(result));

  it.each(['1/0', '2+', '(1', 'alert(1)', '', '12.05.2026'])('rejects "%s"', (src) => expect(value(src)).toBeNaN());
});

describe('formulas', () => {
  it.each([
    ['=A2+B2', '14'],
    ['=A2/B2', '2,5'],
    ['=A2*10%', '1'],
    ['=SUMME(A2:A4)', '60'],
    ['=SUMME(B2:B4)', '4'],
    ['=MIN(A2:A4)', '10'],
    ['=MAX(A2:A4;99)', '99'],
    ['=MITTELWERT(A2:B4)', '16'],
    ['=ANZAHL(B2:B4)', '1'],
    ['=SUMME(B2;MAX(A2:A4))', '34'],
    ['=A2/2+=B2', '9'],
    ['=A2&" m²"', '10 m²'],
    ['=A2 + "Stück"', '10 Stück'],
    ['=B4', 'Text'],
    ['=A2/0', '#FEHLER'],
    ['=Fehlt!A2', '#FEHLER']
  ])('%s shows %s', (formula, text) => expect(show(formula)).toBe(text));
});

describe('WENN', () => {
  it.each([
    ['=WENN(A2>5;"ja";"nein")', 'ja'],
    ['=WENN(A2<5;"ja";"nein")', 'nein'],
    ['=WENN(A2<5;"ja")', ''],
    ['=WENN(B4="text";1;2)', '1'],
    ['=WENN(B3=0;"leer";"voll")', 'leer'],
    ['=WENN(A2>=10;WENN(B2<>4;1;2);3)+1', '3'],
    ['=WENN(A2>;1;2)', '#FEHLER'],
    ['=WENN(1=1;"ja";1)*2', '#FEHLER'],
    ['=WENN(1=1;B3;1)', ''],
    ['=WENN(1=1;B3;1)+1', '1']
  ])('%s shows %s', (formula, text) => expect(show(formula)).toBe(text));

  it('tells an empty cell from a zero', () => {
    const c = calc(table([['', '=WENN(A2="";"leer";"voll")', '=WENN(A2=0;"null";"nein")'], ['0', '=WENN(A3="";"leer";"voll")', '=WENN(A3=0;"null";"nein")']]));
    expect([c.display(1, 2), c.display(2, 2)]).toEqual(['leer', 'null']);
    expect([c.display(1, 3), c.display(2, 3)]).toEqual(['voll', 'null']);
  });

  it('compares text taken over from another cell', () => {
    expect(calc(table([['O2', '=A2', '=WENN(B2="O2";1;2)']])).display(2, 2)).toBe('1');
  });

  it('counts text results as 0 in sums and skips them elsewhere', () => {
    const c = calc(table([['=WENN(1=1;"ja";1)', '=SUMME(A2:A3)', '=ANZAHL(A2:A3)'], ['5', '', '']]));
    expect(c.display(1, 2)).toBe('5');
    expect(c.display(2, 2)).toBe('1');
  });
});

describe('formats', () => {
  it('percent and accounting', () => {
    expect(calc(table([['0,625']], 'T', 'percent')).display(0, 2)).toBe('62,5 %');
    expect(calc(table([['1234,5']], 'T', 'eur')).display(0, 2)).toBe('1.234,50 €');
  });

  it('shows footnotes behind the number', () => expect(show('-100 [^12]')).toBe('-100 ¹²'));
});

describe('totals row', () => {
  it('sums each column by default', () => {
    const c = calc(table([['Miete', '100'], ['Strom', '50']]));
    expect(c.display(1, c.footRow)).toBe('150');
  });

  const total = (...cells: string[]) => {
    const c = calc(table(cells.map((v) => ['x', v])));
    return c.display(1, c.footRow);
  };

  it('leaves out dates and text', () => {
    expect(total('12.05.2026', '13.05.2026')).toBe('');
    expect(total('3 Stück kaputt', 'ok')).toBe('');
    expect(total('08150', '7')).toBe('7');
    expect(total('-', '4')).toBe('4');
    expect(total('', '')).toBe('0');
  });

  it('adds quantities with the same unit only', () => {
    expect(total('3 Stück', '5 Stück')).toBe('8');
    expect(total('200 m²', '1.060,5 m²')).toBe('1.260,5');
    expect(total('3 Stück', '5 kg')).toBe('');
  });
});

describe('chains and circular references', () => {
  it('calculates long running totals', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ['1', i ? `=A${i + 2}+B${i + 1}` : '=A2']);
    expect(calc(table(rows)).evalCell(1, 1201)).toBe(1200);
  });

  it('reports circles', () => {
    const c = calc(table([['=B2', '=A2'], ['=A3+1', '1']]));
    expect(c.display(0, 2)).toBe('#FEHLER');
    expect(c.display(0, 3)).toBe('#FEHLER');
  });

  it('reports circles in conditions', () => {
    const c = calc(table([['=WENN(B2>1;1;2)', '=WENN(A2>1;1;2)']]));
    expect(c.display(0, 2)).toBe('#FEHLER');
  });

  it('reports circles across tables', () => {
    const reg = registry(table([['=Zwei!A2+1']], 'Eins'), table([['=Eins!A2+1']], 'Zwei'));
    expect(reg.byName('Eins')!.display(0, 2)).toBe('#FEHLER');
  });
});

describe('other tables', () => {
  const reg = registry(table([['=Anbieter!B2*2', '=SUMME(anbieter!B2:B3)', '=Anbieter!A2']]), table([['Netz', '30'], ['Funk', '20']], 'Anbieter'));

  it('uses values, ranges and text', () => {
    const c = reg.byName('Tabelle1')!;
    expect([0, 1, 2].map((ci) => c.display(ci, 2))).toEqual(['60', '50', 'Netz']);
  });

  it('works for charts and graphs', () => {
    expect(fxNum('=Anbieter!B2+1', reg)).toBe(31);
    expect(fxNum('12,5 %', reg)).toBe(0.125);
    expect(fxNum('', reg)).toBeNull();
    expect(fxText('=Anbieter!A3&"!"', reg)).toBe('Funk!');
  });

  it('renames whole table names only, never quoted text', () => {
    expect(renameRefs('=Netz!A2+Netz2!A2&"Netz!"', 'Netz', 'Funk')).toBe('=Funk!A2+Netz2!A2&"Netz!"');
  });
});

describe('references follow edits', () => {
  const base = () => table([['1', '=A2'], ['2', '=A3*10'], ['3', '=SUMME(A2:A4)']]);
  const col = (g: Grid, ci: number) => g.rows.map((r) => r.cells[ci]);

  it('insert row', () => expect(col(insertRow(base(), 1)[0], 1)).toEqual(['=A2', '', '=A4*10', '=SUMME(A2:A5)']));

  it('delete row', () => {
    const g = table([['1', '=A3'], ['2', ''], ['3', '=SUMME(A2:A4)+A4']]);
    const [out] = deleteRow(g, 1);
    expect(col(out, 1)).toEqual(['=§BEZUG', '=SUMME(A2:A3)+A3']);
    expect(calc(out).display(1, 2)).toBe('#BEZUG');
  });

  it('insert and delete column', () => {
    expect(col(insertCol(base(), 0)![0], 2)).toEqual(['=B2', '=B3*10', '=SUMME(B2:B4)']);
    expect(col(deleteCol(base(), 0)![0], 0)).toEqual(['=§BEZUG', '=§BEZUG*10', '=SUMME(§BEZUG)']);
  });

  it('sort keeps each formula on its own row', () => {
    const g = table([['3', '=A2*2'], ['1', '=A3*2'], ['', '=A4*2'], ['2', '=A5*2']]);
    const [out] = sortCol(g, 0, 1);
    const c = calc(out);
    expect(col(out, 0)).toEqual(['1', '2', '3', '']);
    expect([2, 3, 4, 5].map((r) => c.display(1, r))).toEqual(['2', '4', '6', '0']);
  });

  it('sorts dates by date, not by their first digits', () => {
    const g = table([['28.12.2026'], ['offen'], ['3.6.2027'], [''], ['12.05.26'], ['2026-12-27']]);
    expect(col(sortCol(g, 0, 1)[0], 0)).toEqual(['12.05.26', '2026-12-27', '28.12.2026', '3.6.2027', '', 'offen']);
    expect(col(sortCol(g, 0, -1)[0], 0)).toEqual(['3.6.2027', '28.12.2026', '2026-12-27', '12.05.26', 'offen', '']);
    expect(col(sortCol(table([['3.11.'], ['24.2.'], ['10. 4.']]), 0, 1)[0], 0)).toEqual(['24.2.', '10. 4.', '3.11.']);
  });

  it('sort moves a range within a row, a range across rows stays', () => {
    const g = table([['3', '30', '=SUMME(A2:B2)'], ['1', '10', '=SUMME(A3:B3)'], ['2', '20', '=SUMME(A2:A4)']]);
    const [out, shift] = sortCol(g, 0, 1);
    const c = calc(out);
    expect([2, 3, 4].map((r) => c.display(2, r))).toEqual(['11', '6', '33']);
    // A chart that points at the first row keeps pointing at the same data
    expect(shiftNamedRefs('=SUMME(Tabelle1!A2:B2)', 'Tabelle1', shift)).toBe('=SUMME(Tabelle1!A4:B4)');
  });
});
