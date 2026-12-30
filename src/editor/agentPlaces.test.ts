import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { placesOf, runEnd, spotsOf } from './agentPlaces';

const p = (text: string, name = 'paragraph') => {
  const el = new Y.XmlElement(name);
  if (text) el.insert(0, [new Y.XmlText(text)]);
  return el;
};
/** A page, a change by an agent on a copy, and what that change would be taken back with. */
function change(texts: string[], run: (root: Y.XmlFragment) => void) {
  const doc = new Y.Doc();
  const root = doc.getXmlFragment('default');
  root.insert(0, texts.map((t) => p(t)));
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  const its = copy.getXmlFragment('default');
  const me = Symbol('agent');
  const um = new Y.UndoManager(its, { trackedOrigins: new Set([me]) });
  copy.transact(() => run(its), me);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy));
  const updates: Uint8Array[] = [];
  copy.on('update', (u: Uint8Array) => updates.push(u));
  um.undo();
  return { doc, root, undo: Y.mergeUpdates(updates) };
}

describe('where an agent has changed something', () => {
  it('finds added blocks and changed text', () => {
    const { doc, root, undo } = change(['a', 'b', 'c'], (r) => {
      ((r.get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(1, ' new');
      r.insert(2, [p('x'), p('y')]);
    });
    expect(placesOf(doc, root, undo)).toEqual({ blocks: [0, 2, 3], gone: null });
  });
  it('finds a changed attribute', () => {
    const { doc, root, undo } = change(['a', 'b'], (r) => (r.get(1) as Y.XmlElement).setAttribute('grid', '{}'));
    expect(placesOf(doc, root, undo).blocks).toEqual([1]);
  });
  it('knows where something was removed', () => {
    const mid = change(['a', 'b', 'c'], (r) => r.delete(1, 1));
    expect(placesOf(mid.doc, mid.root, mid.undo)).toEqual({ blocks: [], gone: 0 });
    const first = change(['a', 'b'], (r) => r.delete(0, 1));
    expect(placesOf(first.doc, first.root, first.undo)).toEqual({ blocks: [], gone: -1 });
  });
  it('a replaced block is changed, not removed', () => {
    const { doc, root, undo } = change(['a', 'b', 'c'], (r) => {
      r.delete(1, 1);
      r.insert(1, [p('B', 'heading')]);
    });
    expect(placesOf(doc, root, undo)).toEqual({ blocks: [1], gone: null });
  });
  it('follows when others write above it, and lets go when the block is deleted', () => {
    const { doc, root, undo } = change(['a', 'b'], (r) => r.insert(1, [p('x')]));
    root.insert(0, [p('0')]);
    expect(placesOf(doc, root, undo).blocks).toEqual([2]);
    root.delete(2, 1);
    expect(placesOf(doc, root, undo)).toEqual({ blocks: [], gone: null });
  });
  it('leaves out the empty line that comes along with a table', () => {
    const { doc, root, undo } = change(['a'], (r) => r.insert(1, [p('t', 'sheet'), p('')]));
    expect(placesOf(doc, root, undo).blocks).toEqual([1]);
  });
});

const mark = (id: string, blocks: number[], gone: number | null = null) => ({ edit: { id }, places: { blocks, gone } });

describe('marks at the edge', () => {
  it('one icon per run of blocks, and changes at the same place share it', () => {
    const spots = spotsOf([mark('a', [5, 1, 2]), mark('b', [1])]);
    expect(spots.map((s) => [s.at, s.marks.map((m) => m.edit.id).join()])).toEqual([
      [1, 'a,b'],
      [5, 'a']
    ]);
    expect(runEnd([1, 2, 5], 1)).toBe(2);
  });
  it('something removed is shown at the block before it, nothing if the place is gone', () => {
    expect(spotsOf([mark('a', [], 3), mark('b', [], -1), mark('c', [])]).map((s) => s.at)).toEqual([0, 3]);
  });
});
