// A table lives in two places of the document:
//
// - Every change goes into the shared map `sheets`, one key per cell, name, width and so on. Two people in the same
//   table therefore only collide if they edit the very same cell.
// - The node keeps a complete copy as JSON (`grid`). Everything that only reads uses it: the shared page, and app
//   versions that do not know the map yet.
//
// What counts is the copy with the map on top. The copy carries a signature per cell, so a change that an older version
// made in the copy is noticed and moves into the map instead of being hidden by it.
import * as Y from 'yjs';
import { parseGrid, rid, type Col, type Grid, type Row, type Style } from './sheetEngine';

type Fields = Map<string, unknown>;
/** Column and row signatures in the order the copy was written, see `seal` */
type Signature = { t: string; c: [id: string, sig: string][]; r: [key: string, cells: string][] };
type StoredCol = Col & { id?: string; p?: number };
type StoredRow = Row & { p?: number };
type StoredGrid = Omit<Grid, 'cols' | 'rows'> & { cols: StoredCol[]; rows: StoredRow[]; id?: string; sg?: Signature };

/** Keys: t:name, t:note · c:<col> and r:<row> (position, null = removed) · a:<col>:<property> · v|s:<row>:<col> (value, style) */
const SEP = '|';
const COL_PROPS = ['name', 'align', 'fmt', 'w', 'head', 'foot', 'footSt'] as const;
const isPlace = (key: string) => key.startsWith('r:') || key.startsWith('c:');

const SIG = 5;
/** 24 bits are plenty to notice that a value has changed. */
function hash(v: unknown): string {
  const s = JSON.stringify(v) ?? '';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 8).toString(36).padStart(SIG, '0');
}
const same = (a: unknown, b: unknown) => a === b || (a != null && b != null && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

const colValues = (g: Grid, i: number) => {
  const c = g.cols[i];
  return [c.name, c.align, c.fmt, c.w ?? null, g.headSt[i] ?? null, g.foot[i] ?? null, g.footSt[i] ?? null];
};

/**
 * Puts new entries between their neighbours. Only a new order, i.e. sorting, renumbers everything.
 * Two people can add something at the same place, then the ID decides.
 */
function place<T extends { p?: number }>(list: T[], id: (x: T) => string) {
  const known = list.filter((x) => x.p != null);
  let ok = known.length > 0 && known.every((x, i) => i === 0 || x.p! > known[i - 1].p! || (x.p === known[i - 1].p && id(x) > id(known[i - 1])));
  for (let i = 0; ok && i < list.length; i++) {
    if (list[i].p != null) continue;
    const next = list.slice(i).findIndex((x) => x.p != null);
    const before = list[i - 1]?.p;
    const after = next < 0 ? undefined : list[i + next].p!;
    const p = before == null ? after! - next : after == null ? before + 1 : before + (after - before) / (next + 1);
    ok = (before == null || p > before) && (after == null || p < after);
    list[i].p = p;
  }
  if (!ok) list.forEach((x, i) => (x.p = i + 1));
}

/**
 * Adds missing IDs and positions. For tables from older versions the result only depends on the content, so every
 * device comes to the same IDs.
 */
function stamp(grid: Grid, newCol: (i: number, name: string) => string = (i, name) => 'c' + i.toString(36) + hash(name).slice(0, 3)): StoredGrid {
  const g = JSON.parse(JSON.stringify(grid)) as StoredGrid;
  const unique = (id: string | undefined, seen: Set<string>, make: () => string) => {
    let v = id || make();
    while (seen.has(v)) v += '~';
    seen.add(v);
    return v;
  };
  const cols = new Set<string>();
  g.cols.forEach((c, i) => (c.id = unique(c.id, cols, () => newCol(i, c.name))));
  const rows = new Set<string>();
  g.rows.forEach((r, i) => (r.k = unique(r.k, rows, () => 'r' + i)));
  place(g.cols, (c) => c.id!);
  place(g.rows, (r) => r.k);
  return g;
}

function toFields(g: StoredGrid): Fields {
  const f: Fields = new Map<string, unknown>([
    ['t:name', g.name],
    ['t:note', g.note ?? '']
  ]);
  g.cols.forEach((c, i) => {
    f.set('c:' + c.id, c.p);
    colValues(g, i).forEach((v, k) => f.set(`a:${c.id}:${COL_PROPS[k]}`, v));
  });
  for (const r of g.rows) {
    f.set('r:' + r.k, r.p);
    g.cols.forEach((c, i) => {
      f.set(`v:${r.k}:${c.id}`, r.cells[i] ?? '');
      f.set(`s:${r.k}:${c.id}`, r.st[i] ?? null);
    });
  }
  return f;
}

function fromFields(f: Fields): StoredGrid {
  const list = (kind: 'c:' | 'r:', fallback: string) => {
    const out: { id: string; p: number }[] = [];
    for (const [key, p] of f) if (key.startsWith(kind) && typeof p === 'number') out.push({ id: key.slice(2), p });
    out.sort((a, b) => a.p - b.p || (a.id < b.id ? -1 : 1));
    // Two people may have deleted the last rows at the same time
    return out.length ? out : [{ id: fallback, p: 1 }];
  };
  const cols = list('c:', 'c0');
  const prop = <T>(id: string, key: (typeof COL_PROPS)[number], or: T) => (f.get(`a:${id}:${key}`) ?? or) as T;
  return {
    name: f.get('t:name') as string,
    cols: cols.map(({ id, p }) => {
      const w = prop<number | null>(id, 'w', null);
      return { name: prop(id, 'name', ''), align: prop<Col['align']>(id, 'align', 'right'), fmt: prop<Col['fmt']>(id, 'fmt', 'number'), ...(w == null ? {} : { w }), id, p };
    }),
    rows: list('r:', 'r0').map(({ id: k, p }) => ({
      k,
      cells: cols.map((c) => (f.get(`v:${k}:${c.id}`) ?? '') as string),
      st: cols.map((c) => (f.get(`s:${k}:${c.id}`) ?? null) as Style),
      p
    })),
    foot: cols.map((c) => prop<string | null>(c.id, 'foot', null)),
    footSt: cols.map((c) => prop<Style>(c.id, 'footSt', null)),
    headSt: cols.map((c) => prop<Style>(c.id, 'head', null)),
    note: f.get('t:note') as string
  };
}

/** The complete copy for the node, with signatures. */
function seal(g: StoredGrid, id: string): string {
  const sg: Signature = {
    t: hash([g.name, g.note ?? '']),
    c: g.cols.map((c, i) => [c.id!, hash(colValues(g, i))]),
    r: g.rows.map((r) => [r.k, g.cols.map((_c, i) => hash([r.cells[i] ?? '', r.st[i] ?? null])).join('')])
  };
  return JSON.stringify({ ...g, id, sg });
}

/** `edited`: keys an older version changed in the copy after it was written. */
type Copy = { id: string | null; grid: StoredGrid; edited: Set<string> };
const copies = new Map<string, Copy | null>();

function readCopy(json: string): Copy | null {
  let copy = copies.get(json);
  if (copy !== undefined) return copy;
  const raw = parseGrid(json) as StoredGrid | null;
  if (!raw) copy = null;
  else {
    const grid = stamp(raw as Grid);
    copy = { id: raw.id ?? null, grid, edited: raw.id && raw.sg ? editedKeys(grid, raw.sg) : new Set() };
    delete grid.id;
    delete grid.sg;
  }
  if (copies.size > 200) copies.clear();
  copies.set(json, copy);
  return copy;
}

function editedKeys(g: StoredGrid, sg: Signature): Set<string> {
  const out = new Set<string>();
  if (hash([g.name, g.note ?? '']) !== sg.t) out.add('t:name').add('t:note');
  const colSig = new Map(sg.c);
  const at = new Map(sg.c.map(([id], i) => [id, i * SIG]));
  g.cols.forEach((c, i) => {
    if (!colSig.has(c.id!)) out.add('c:' + c.id);
    if (colSig.get(c.id!) !== hash(colValues(g, i))) COL_PROPS.forEach((p) => out.add(`a:${c.id}:${p}`));
  });
  const cols = new Set(g.cols.map((c) => c.id));
  for (const [id] of sg.c) if (!cols.has(id)) out.add('c:' + id);

  const rowSig = new Map(sg.r);
  const now = new Set(g.rows.map((r) => r.k));
  const sorted = g.rows.filter((r) => rowSig.has(r.k)).some((r, i, all) => i > 0 && sg.r.findIndex(([k]) => k === r.k) < sg.r.findIndex(([k]) => k === all[i - 1].k));
  for (const r of g.rows) {
    const sig = rowSig.get(r.k);
    if (sig == null || sorted) out.add('r:' + r.k);
    g.cols.forEach((c, i) => {
      const o = at.get(c.id!);
      if (sig != null && o != null && sig.slice(o, o + SIG) === hash([r.cells[i] ?? '', r.st[i] ?? null])) return;
      out.add(`v:${r.k}:${c.id}`).add(`s:${r.k}:${c.id}`);
    });
  }
  for (const [k] of sg.r) if (!now.has(k)) out.add('r:' + k);
  return out;
}

export type StoredTable = { id: string | null; grid: Grid };

export class SheetStore {
  readonly map: Y.Map<unknown>;
  /** Goes up with every change in the map */
  version = 0;
  private fields = new Map<string, Fields>();
  private versions = new Map<string, number>();
  private merged = new Map<string, { v: number; grid: Grid }>();
  private subs = new Set<(own: boolean) => void>();

  constructor(private doc: Y.Doc) {
    this.map = doc.getMap('sheets');
    this.map.forEach((v, key) => this.put(key, v));
    this.map.observe((e, tr) => {
      for (const key of e.keysChanged) this.put(key, this.map.has(key) ? this.map.get(key) : undefined);
      this.version++;
      this.subs.forEach((f) => f(tr.local));
    });
  }

  subscribe(f: (own: boolean) => void): () => void {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }

  private put(key: string, v: unknown) {
    const cut = key.indexOf(SEP);
    const id = key.slice(0, cut);
    let f = this.fields.get(id);
    if (!f) this.fields.set(id, (f = new Map()));
    if (v === undefined) f.delete(key.slice(cut + 1));
    else f.set(key.slice(cut + 1), v);
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
  }

  /** Current state of a table. `shared: false` for a node whose ID already belongs to another one: only its own copy counts. */
  read(json: string, shared = true): StoredTable | null {
    const copy = readCopy(json);
    if (!copy) return null;
    const id = shared ? copy.id : null;
    const over = id ? this.fields.get(id) : undefined;
    if (!over?.size) return { id, grid: copy.grid as Grid };
    const v = this.versions.get(id!)!;
    const hit = this.merged.get(json);
    if (hit?.v === v) return { id, grid: hit.grid };
    const f = toFields(copy.grid);
    for (const [key, val] of over) if (!copy.edited.has(key)) f.set(key, val);
    const grid = fromFields(f) as Grid;
    if (this.merged.size > 200) this.merged.clear();
    this.merged.set(json, { v, grid });
    return { id, grid };
  }

  /** Has an older version changed the copy? */
  wasEdited(json: string): boolean {
    return !!readCopy(json)?.edited.size;
  }

  /** Does the copy still match, or does it need to be written again? */
  isCurrent(json: string): boolean {
    const copy = readCopy(json);
    if (!copy?.id) return true;
    if (copy.edited.size) return false;
    const now = this.read(json)!.grid as StoredGrid;
    if (now === (copy.grid as Grid)) return true;
    const a = toFields(copy.grid);
    const b = toFields(now);
    return a.size === b.size && [...b].every(([key, v]) => same(a.get(key), v));
  }

  /** New copy of the current state. Takes over what an older version changed. */
  copy(json: string): string {
    const { id, grid } = this.read(json)!;
    this.adoptEdits(json);
    return seal(grid as StoredGrid, id!);
  }

  private adoptEdits(json: string) {
    const { id, grid, edited } = readCopy(json)!;
    const over = id ? this.fields.get(id) : undefined;
    if (!over || !edited.size) return;
    const f = toFields(grid);
    const set = [...edited].filter((key) => over.has(key) && !same(over.get(key), f.get(key) ?? null)).map((key): [string, unknown] => [key, f.get(key) ?? null]);
    this.write(id!, set, BASE);
  }

  /** ID for a table that has none yet. By name, so that devices which start at the same time agree. */
  newId(name: string, taken: (id: string) => boolean): string {
    let id = 'n:' + name.toLowerCase().replaceAll(SEP, '_');
    while (this.fields.get(id)?.size || taken(id)) id += '~';
    return id;
  }

  /**
   * Writes the difference between two states. The previous values go in first, outside of the undo history: that is what
   * undo returns to, because the copy may already contain the new state by then.
   */
  save(id: string, before: Grid, after: Grid, origin: unknown) {
    const a = toFields(before as StoredGrid);
    const b = toFields(after as StoredGrid);
    const over = this.fields.get(id);
    const changed: [string, unknown][] = [];
    for (const [key, v] of b) {
      if (a.has(key) ? !same(a.get(key), v) : isPlace(key) || (v != null && v !== '')) changed.push([key, v]);
    }
    const gone: string[] = [];
    for (const key of a.keys()) if (isPlace(key) && !b.has(key)) (gone.push(key), changed.push([key, null]));
    if (!changed.length) return;

    const base = changed.filter(([key]) => !over?.has(key) && (a.has(key) || isPlace(key))).map(([key]): [string, unknown] => [key, a.get(key) ?? null]);
    // A deleted row or column keeps its content, so that it can come back
    for (const g of gone) {
      const at = g.slice(2);
      const part = g[0] === 'r' ? (key: string) => key.startsWith(`v:${at}:`) || key.startsWith(`s:${at}:`) : (key: string) => key.startsWith(`a:${at}:`) || (/^[vs]:/.test(key) && key.endsWith(':' + at));
      for (const [key, v] of a) if (part(key) && !over?.has(key) && v != null && v !== '') base.push([key, v]);
    }
    this.write(id, base, BASE);
    this.write(id, changed, origin);
  }

  private write(id: string, set: [string, unknown][], origin: unknown) {
    if (set.length) this.doc.transact(() => set.forEach(([key, v]) => this.map.set(id + SEP + key, v)), origin);
  }
}

/** Origin of changes that undo must not touch */
export const BASE = 'sheet-base';

/** IDs for rows and columns that were just added, and the complete copy to put into the node. */
export const withIds = (g: Grid): Grid => stamp(g, () => 'c' + rid() + Math.random().toString(36).slice(2, 5)) as Grid;
export const sealed = (g: Grid, id: string) => seal(g as StoredGrid, id);

/** A new or pasted table gets its own ID and forgets where it came from. */
export function freshTable(json: string): string {
  const copy = readCopy(json);
  return copy ? seal(copy.grid, rid() + Math.random().toString(36).slice(2, 8)) : json;
}

const stores = new WeakMap<Y.Doc, SheetStore>();
export function sheetStore(doc: Y.Doc): SheetStore {
  let s = stores.get(doc);
  if (!s) stores.set(doc, (s = new SheetStore(doc)));
  return s;
}
