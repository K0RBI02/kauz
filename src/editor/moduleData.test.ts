import { describe, expect, it } from 'vitest';
import { barsFromGrid, barsAxis, barsUnit, unitOf } from './moduleData';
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
    const marks = (max: number, unit: 'eur' | 'number' = 'number') => barsAxis('auto', unit, max).marks.map((m) => m.text);
    expect(barsAxis('auto', 'eur', 1000).value(890)).toBe('890,00 €');
    expect(barsAxis('auto', 'number', 1000).value(890)).toBe('890');
    expect(barsAxis('pct', 'number', 1).value(0.5)).toBe('50 %');
    // Round steps, and the highest bar still fits
    expect(marks(1369.49, 'eur')).toEqual(['0 €', '500 €', '1.000 €', '1.500 €']);
    expect(marks(1000)).toEqual(['0', '250', '500', '750', '1.000']);
    expect(marks(0.7)).toEqual(['0', '0,2', '0,4', '0,6', '0,8']);
    expect(marks(0).length).toBeGreaterThan(1);
    for (const max of [3, 7.5, 99, 100, 101, 4321]) expect(barsAxis('auto', 'number', max).top).toBeGreaterThanOrEqual(max);
  });
  it('is found for lines as well', () => {
    expect(unitOf({}, ['=Kosten!C2', '=Kosten!B2'], reg)).toBe('eur');
    expect(unitOf({ unit: 'number' }, ['5 €'], reg)).toBe('number');
  });
});
