import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { Transform } from '@tiptap/pm/transform';
import { initProseMirrorDoc, prosemirrorJSONToYDoc, updateYFragment, ySyncPluginKey, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import * as Y from 'yjs';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { anchorOf, anchorText, blocksOf, blockText, findBlock } from './commentAnchor';
import { docSchema } from './docSchema';

const paragraph = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });

/** Document that can be changed through Yjs. `editor()` shows its current state. */
function open(...texts: string[]) {
  const doc = prosemirrorJSONToYDoc(docSchema(), { type: 'doc', content: texts.map(paragraph) }, 'default');
  const shared = doc.getXmlFragment('default');
  const editor = () => {
    vi.spyOn(ySyncPluginKey, 'getState').mockReturnValue({ type: shared, doc } as never);
    const state = { doc: yXmlFragmentToProseMirrorRootNode(shared, docSchema()) };
    const nodeDOM = (pos: number) => ({ textContent: state.doc.nodeAt(pos)!.textContent });
    return { state, view: { nodeDOM } } as unknown as Editor;
  };
  /** Changes the document like typing does, with the matching of paragraphs from the library. */
  const change = (f: (tr: Transform) => unknown) => {
    const { doc: before, meta } = initProseMirrorDoc(shared, docSchema());
    const tr = new Transform(before);
    f(tr);
    updateYFragment(doc, shared, tr.doc, meta);
  };
  const text = (i: number) => (shared.get(i) as Y.XmlElement).get(0) as Y.XmlText;
  const find = (anchor: string) => {
    const e = editor();
    const block = findBlock(e, anchor);
    return block && blockText(e, block);
  };
  return { shared, editor, change, text, find };
}
afterEach(() => vi.restoreAllMocks());

describe('place of a comment', () => {
  it('stays with its paragraph when the start of the text changes', () => {
    const doc = open('Der Preis liegt bei 500 Euro.', 'Der Preis gilt bis Mai.');
    const e = doc.editor();
    const anchor = anchorOf(e, blocksOf(e)[1]);
    doc.text(1).insert(0, 'Achtung: ');
    doc.shared.insert(0, [new Y.XmlElement('paragraph')]);
    expect(doc.find(anchor)).toBe('Achtung: Der Preis gilt bis Mai.');
  });

  it('stays with its paragraph when Enter is pressed at its start', () => {
    const doc = open('Erstens', 'Zweitens', 'Drittens');
    const e = doc.editor();
    const anchor = anchorOf(e, blocksOf(e)[1]);
    doc.change((tr) => tr.split(10));
    expect(doc.editor().state.doc.toString()).toBe('doc(paragraph("Erstens"), paragraph, paragraph("Zweitens"), paragraph("Drittens"))');
    expect(doc.find(anchor)).toBe('Zweitens');
  });

  it('does not jump to another paragraph that says the same', () => {
    const doc = open('Offen', 'Offen', 'Offen');
    const e = doc.editor();
    const anchor = anchorOf(e, blocksOf(e)[1]);
    doc.text(1).delete(0, 5);
    doc.text(1).insert(0, 'Erledigt');
    expect(doc.find(anchor)).toBe('Erledigt');
  });

  it('is found by its text if the paragraph was moved', () => {
    const doc = open('Erstens', 'Zweitens');
    const e = doc.editor();
    const anchor = anchorOf(e, blocksOf(e)[0]);
    doc.shared.delete(0, 1);
    const moved = new Y.XmlElement('paragraph');
    moved.insert(0, [new Y.XmlText('Erstens')]);
    doc.shared.insert(1, [moved]);
    expect(doc.find(anchor)).toBe('Erstens');
  });

  it('is gone when the paragraph is deleted, but still says what it was about', () => {
    const doc = open('Erstens', 'Zweitens');
    const e = doc.editor();
    const anchor = anchorOf(e, blocksOf(e)[0]);
    doc.shared.delete(0, 1);
    expect(doc.find(anchor)).toBeUndefined();
    expect(anchorText(anchor)).toBe('Erstens');
  });

  it('is still found for comments from older versions', () => {
    const doc = open('Der Preis liegt bei 500 Euro.', 'Zweiter Absatz');
    expect(doc.find('Zweiter Absatz')).toBe('Zweiter Absatz');
    expect(doc.find('Der Preis liegt bei 500 Euro netto')).toBe('Der Preis liegt bei 500 Euro.');
    expect(doc.find('')).toBeUndefined();
  });
});
