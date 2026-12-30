import { describe, expect, it } from 'vitest';
import { barsFromGrid, barsText, barsUnit } from './moduleData';
import { calc, newGrid, type Registry } from './sheetEngine';

const g = newGrid('Kosten');
g.cols[1].fmt = 'eur';
g.rows[0].cells = ['Zaun', '890', '3'];
const c = calc(g);
const reg: Registry = { byName: (n) => (!n || n.toLowerCase() === 'kosten' ? c : null) };
const own = (v1: string) => barsUnit({ scale: 'auto' }, [{ v1, v2: '' }], reg);

describe('unit of a bar chart', () => {
  it('comes from the table', () => {
    expect(barsUnit({ scale: 'auto' }, barsFromGrid(g, { dark: 1 }).bars, reg)).toBe('eur');
    expect(barsUnit({ scale: 'auto' }, barsFromGrid(g, { dark: 2 }).bars, reg)).toBe('number');
  });
  it('comes from own values, but a share is no amount', () => {
    expect(['25 €', '=Kosten!B2', '=Kosten!B2*2', '25', '=Kosten!C2', '=Kosten!B2/Kosten!B3', '=Weg!B2'].map(own)).toEqual(['eur', 'eur', 'eur', 'number', 'number', 'number', 'number']);
  });
  it('can be chosen, except for a share', () => {
    expect(barsUnit({ scale: 'auto', unit: 'number' }, [{ v1: '25 €', v2: '' }], reg)).toBe('number');
    expect(barsUnit({ scale: 'auto', unit: 'eur' }, [{ v1: '25', v2: '' }], reg)).toBe('eur');
    expect(barsUnit({ scale: 'pct', unit: 'eur' }, [{ v1: '25 €', v2: '' }], reg)).toBe('number');
  });
  it('is written at values and axis', () => {
    const t = barsText('auto', 'eur', 1000);
    expect([t.value(890), t.axis.at(-1)]).toEqual(['890,00 €', '1.000 €']);
    expect(barsText('auto', 'number', 1000).value(890)).toBe('890');
    expect(barsText('pct', 'number', 1).value(0.5)).toBe('50 %');
  });
});
