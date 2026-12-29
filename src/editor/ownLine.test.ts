import { describe, expect, it, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { dropEmpty, lineBelow } from './ownLine';
import { protoExtensions } from './proto';

const schema = getSchema(protoExtensions());
const state = (...lines: string[]) =>
  EditorState.create({
    doc: schema.nodeFromJSON({
      type: 'doc',
      content: lines.map((text, i) => ({ type: 'line', attrs: { id: `l${i}`, kind: 'task' }, content: text ? [{ type: 'text', text }] : undefined }))
    })
  });
const texts = (s: EditorState) => s.doc.content.content.map((n) => `${n.attrs.kind}:${n.textContent}`);

describe('a line of my own', () => {
  it('comes below the sentence of somebody else', () => {
    const s = state('Bert schreibt', 'Unten');
    const next = s.apply(lineBelow(s, null, s.doc.child(0).nodeSize));
    expect(texts(next)).toEqual(['task:Bert schreibt', 'note:', 'task:Unten']);
    expect(next.selection.$from.parent).toBe(next.doc.child(1));
  });

  it('uses the empty line that is already there', () => {
    const s = state('Bert schreibt', '');
    const next = s.apply(lineBelow(s, null, s.doc.child(0).nodeSize));
    expect(texts(next)).toEqual(['task:Bert schreibt', 'note:']);
    expect(next.selection.$from.parent.attrs.id).toBe('l1');
  });
});

describe('empty lines', () => {
  const after = (s: EditorState, id: string) => {
    const tr = dropEmpty(s, null, id);
    return tr && texts(s.apply(tr));
  };
  it('go away once they are left', () => {
    expect(after(state('Eins', '', 'Zwei'), 'l1')).toEqual(['task:Eins', 'task:Zwei']);
  });
  it('stay at the end and where something is written', () => {
    expect(after(state('Eins', ''), 'l1')).toBeNull();
    expect(after(state('Eins', 'Zwei'), 'l0')).toBeNull();
  });
  it('stay while the cursor is in them', () => {
    expect(after(state('', 'Eins'), 'l0')).toBeNull();
  });
});
