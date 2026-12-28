import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { squash } from './squash';

/** Collects every single update, like the rows in page_updates. */
function writer(id: number, start: Uint8Array[] = []) {
  const doc = new Y.Doc();
  doc.clientID = id;
  start.forEach((u) => Y.applyUpdate(doc, u));
  const updates: Uint8Array[] = [];
  doc.on('update', (u: Uint8Array, _origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => tr.local && updates.push(u));
  return { doc, updates };
}
const read = (updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  updates.forEach((u) => Y.applyUpdate(doc, u));
  return { text: doc.getText('text').toString(), map: doc.getMap('map').toJSON() };
};
const size = (updates: Uint8Array[]) => updates.reduce((n, u) => n + u.length, 0);

describe('merging the updates of a page', () => {
  it('drops overwritten content', () => {
    const { doc, updates } = writer(1);
    for (let i = 0; i < 300; i++) doc.getMap('map').set('table', `${i} `.repeat(500));
    const merged = squash(updates, [])!;
    expect(read([merged])).toEqual(read(updates));
    expect(merged.length).toBeLessThan(size(updates) / 100);
  });

  it('leaves the updates of other people alone', () => {
    const anna = writer(1);
    anna.doc.getText('text').insert(0, 'Hello world');
    const bert = writer(2, anna.updates);
    bert.doc.getText('text').insert(5, ' big');
    bert.updates.forEach((u) => Y.applyUpdate(anna.doc, u));
    anna.doc.getText('text').delete(0, 6);
    anna.doc.getText('text').insert(0, 'A ');
    const merged = squash(anna.updates, bert.updates)!;
    expect(read([...bert.updates, merged])).toEqual(read([...anna.updates, ...bert.updates]));
    expect(Y.decodeUpdate(merged).structs.every((s) => s.id.client === 1)).toBe(true);
  });

  it('does nothing while an update is missing', () => {
    const { doc, updates } = writer(1);
    for (const c of 'abc') doc.getText('text').insert(0, c);
    expect(squash([updates[0], updates[2]], [])).toBeNull();
  });
});
