import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { calc, clone, deleteCol, deleteRow, insertCol, insertRow, newGrid, norm, parseGrid, sortCol, type Grid } from './sheetEngine';
import { sealed, SheetStore, withIds } from './sheetStore';

const USER = 'user';

/** One person with the document open: the node with its copy, the store and undo. */
class Person {
  doc = new Y.Doc();
  store = new SheetStore(this.doc);
  node = this.doc.getMap<string>('node');
  undo = new Y.UndoManager([this.store.map], { trackedOrigins: new Set([USER]), captureTimeout: 0 });

  constructor(id: number, start?: Person) {
    this.doc.clientID = id;
    if (start) this.receive(start);
  }
  receive(from: Person) {
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(this.doc)));
  }
  get json() {
    return this.node.get('grid')!;
  }
  set json(v: string) {
    this.node.set('grid', v);
  }
  get grid(): Grid {
    return this.store.read(this.json)!.grid;
  }
  edit(change: (g: Grid) => Grid | void) {
    const { id, grid } = this.store.read(this.json)!;
    const g = clone(grid);
    const after = withIds(change(g) ?? g);
    let tid = id;
    if (!tid) {
      tid = this.store.newId(grid.name, () => false);
      this.json = sealed(after, tid);
    } else if (this.store.wasEdited(this.json)) this.json = this.store.copy(this.json);
    this.store.save(tid, grid, after, USER);
  }
  type(row: number, col: number, text: string) {
    this.edit((g) => void (g.rows[row].cells[col] = text));
  }
  updateCopy() {
    if (!this.store.isCurrent(this.json)) this.json = this.store.copy(this.json);
  }
  /** What an app version without the map does: change the JSON it finds in the node */
  oldEdit(change: (g: Grid) => Grid | void) {
    const g = clone(parseGrid(this.json)!);
    this.json = JSON.stringify(change(g) ?? g);
  }
  cells() {
    return this.grid.rows.map((r) => r.cells);
  }
}

const sync = (...people: Person[]) => {
  for (const a of people) for (const b of people) if (a !== b) b.receive(a);
  for (const a of people) for (const b of people) if (a !== b) b.receive(a);
};

function start(cells: string[][], ids = [1, 2]) {
  const g = norm({
    name: 'Tabelle1',
    cols: cells[0].map((_, i) => ({ name: 'Spalte ' + 'ABCDEF'[i], align: 'right', fmt: 'number' })),
    rows: cells.map((c, i) => ({ k: 'k' + i, cells: [...c], st: [] })),
    foot: [],
    footSt: [],
    headSt: []
  });
  const a = new Person(ids[0]);
  a.json = JSON.stringify(g);
  return { a, b: new Person(ids[1], a) };
}

// Which of two simultaneous changes wins depends on the client IDs, so everything runs both ways round
describe.each([
  [1, 2],
  [2, 1]
])('two people in the same table (%i, %i)', (x, y) => {
  const two = (cells: string[][]) => start(cells, [x, y]);

  it('keep both changes in different cells, also in a table from an older version', () => {
    const { a, b } = two([['1', '2'], ['3', '4']]);
    a.type(0, 0, 'A');
    b.type(1, 1, 'B');
    sync(a, b);
    expect(a.cells()).toEqual([['A', '2'], ['3', 'B']]);
    expect(b.cells()).toEqual(a.cells());
  });

  it('keep both changes when the copies meet as well', () => {
    const { a, b } = two([['1', '2'], ['3', '4']]);
    a.type(0, 0, 'A');
    a.updateCopy();
    b.type(1, 1, 'B');
    b.updateCopy();
    sync(a, b);
    expect(a.cells()).toEqual([['A', '2'], ['3', 'B']]);
    a.updateCopy();
    expect(parseGrid(a.json)!.rows.map((r) => r.cells)).toEqual(a.cells());
  });

  it('insert a row while the other one types below it', () => {
    const { a, b } = two([['1'], ['2']]);
    a.edit((g) => insertRow(g, 0)[0]);
    a.type(0, 0, 'new');
    b.type(1, 0, 'typed');
    sync(a, b);
    expect(a.cells()).toEqual([['new'], ['1'], ['typed']]);
    expect(b.cells()).toEqual(a.cells());
  });

  it('delete a column while the other one adds one', () => {
    const { a, b } = two([['1', '2', '3']]);
    a.edit((g) => deleteCol(g, 1)![0]);
    b.edit((g) => insertCol(g, 3)![0]);
    b.type(0, 3, '4');
    sync(a, b);
    expect(a.cells()).toEqual([['1', '3', '4']]);
    expect(b.cells()).toEqual(a.cells());
  });

  it('sort while the other one types: the text stays with its row', () => {
    const { a, b } = two([['3', 'c'], ['1', 'a'], ['2', 'b']]);
    a.edit((g) => sortCol(g, 0, 1)[0]);
    b.type(0, 1, 'C');
    sync(a, b);
    expect(a.cells()).toEqual([['1', 'a'], ['2', 'b'], ['3', 'C']]);
    expect(b.cells()).toEqual(a.cells());
  });
});

describe('undo', () => {
  it('takes back typing even though the copy already has it', () => {
    const { a } = start([['1', '2']]);
    a.type(0, 0, 'x');
    a.updateCopy();
    a.undo.undo();
    expect(a.cells()).toEqual([['1', '2']]);
    a.undo.redo();
    expect(a.cells()).toEqual([['x', '2']]);
  });

  it('brings back a deleted row and column with everything in them', () => {
    const { a } = start([['1', '=A2*2'], ['3', '4']]);
    a.edit((g) => void (g.rows[0].st[1] = { bg: '#FBE4E1' }));
    const before = clone(a.grid);
    a.edit((g) => deleteRow(g, 0)[0]);
    a.updateCopy();
    a.undo.undo();
    expect(a.grid).toEqual(before);
    a.edit((g) => deleteCol(g, 1)![0]);
    a.updateCopy();
    a.undo.undo();
    expect(a.grid).toEqual(before);
  });

  it('takes back a new row and leaves the other person’s text alone', () => {
    const { a, b } = start([['1'], ['2']]);
    a.edit((g) => insertRow(g, 1)[0]);
    a.updateCopy();
    sync(a, b);
    b.type(2, 0, 'B');
    sync(a, b);
    a.undo.undo();
    sync(a, b);
    expect(b.cells()).toEqual([['1'], ['B']]);
  });
});

describe('together with an older app version', () => {
  it('sees every change it makes in the copy', () => {
    const { a, b } = start([['1', '2'], ['3', '4']]);
    a.type(0, 0, 'A');
    a.updateCopy();
    sync(a, b);
    b.oldEdit((g) => void (g.rows[0].cells[0] = 'old'));
    b.oldEdit((g) => insertRow(g, 1)[0]);
    b.oldEdit((g) => void (g.rows[1].cells[1] = 'old row'));
    sync(a, b);
    expect(a.cells()).toEqual([['old', '2'], ['', 'old row'], ['3', '4']]);
    a.type(2, 1, 'new again');
    a.updateCopy();
    expect(a.cells()).toEqual([['old', '2'], ['', 'old row'], ['3', 'new again']]);
    expect(parseGrid(a.json)!.rows.map((r) => r.cells)).toEqual(a.cells());
    b.receive(a);
    b.oldEdit((g) => deleteRow(g, 0)[0]);
    b.oldEdit((g) => sortCol(g, 0, 1)[0]);
    a.receive(b);
    expect(a.cells()).toEqual([['3', 'new again'], ['', 'old row']]);
  });

  it('keeps a change of its own that the older version has not seen', () => {
    const { a, b } = start([['1', '2'], ['3', '4']]);
    a.type(0, 0, 'A');
    a.updateCopy();
    sync(a, b);
    b.oldEdit((g) => void (g.rows[1].cells[1] = 'old'));
    a.type(1, 0, 'new');
    sync(a, b);
    a.updateCopy();
    expect(a.cells()).toEqual([['A', '2'], ['new', 'old']]);
  });
});

it('grows by a few bytes per keystroke, not by the whole table', () => {
  const { a } = start(Array.from({ length: 15 }, (_, r) => Array.from({ length: 5 }, (_v, c) => `${r}.${c}`)));
  a.type(0, 0, 'x');
  a.updateCopy();
  const before = Y.encodeStateAsUpdate(a.doc).length;
  for (let i = 0; i < 300; i++) a.type(i % 15, 1, 'Text ' + i);
  a.updateCopy();
  expect(Y.encodeStateAsUpdate(a.doc).length - before).toBeLessThan(6000);
});

it('any number of people end up with the same table, whatever they do', () => {
  let seed = 42;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 150; round++) {
    const { a, b } = start([['3', 'a', ''], ['1', 'b', '=A2'], ['2', 'c', '=SUMME(A2:A4)']], [random(1000) + 1, random(1000) + 1001]);
    const people = [a, b, new Person(random(1000) + 2001, a)];
    for (let step = 0; step < 12; step++) {
      const p = people[random(3)];
      const [r, c] = [random(p.grid.rows.length), random(p.grid.cols.length)];
      const what = random(9);
      if (what < 4) p.type(r, c, 't' + step);
      else if (what === 4) p.edit((g) => insertRow(g, r)[0]);
      else if (what === 5 && p.grid.rows.length > 1) p.edit((g) => deleteRow(g, r)[0]);
      else if (what === 6) p.edit((g) => (p.grid.cols.length > 1 && random(2) ? deleteCol(g, c) : insertCol(g, c))![0]);
      else if (what === 7) p.edit((g) => sortCol(g, c, 1)[0]);
      else p.undo.undo();
      if (random(3) === 0) p.updateCopy();
      if (random(2)) people[random(3)].receive(p);
    }
    sync(...people);
    const [first, ...rest] = people.map((p) => p.grid);
    for (const g of rest) expect(g).toEqual(first);
    people[0].updateCopy();
    sync(...people);
    for (const p of people) expect(p.grid).toEqual(first);
    expect(() => calc(people[1].grid).display(0, 2)).not.toThrow();
  }
});

it('a new table can be read before anyone has edited it', () => {
  const store = new SheetStore(new Y.Doc());
  expect(store.read(JSON.stringify(newGrid('Tabelle1')))!.grid.rows).toHaveLength(3);
  expect(store.read('broken')).toBeNull();
});
