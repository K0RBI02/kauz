// A comment belongs to a block of the document. The block is found by its ID in the shared document, however much its text
// changes. If it got a new ID, for example because it was moved, the start of its text has to do.
import type { Editor } from '@tiptap/core';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { XmlFragment } from 'yjs';
import { tables } from './tables';

export type Block = { id: string; pos: number };

const SEPARATOR = '\u2063'; // invisible, older versions compare the start of the text only

export function blocksOf(editor: Editor): Block[] {
  const shared = (ySyncPluginKey.getState(editor.state)?.type as XmlFragment | undefined)?.toArray() ?? [];
  const list: Block[] = [];
  editor.state.doc.forEach((_node, pos, i) => {
    const id = shared[i]?._item?.id;
    if (id) list.push({ id: `${id.client}.${id.clock}`, pos });
  });
  return list;
}

export const domOf = (editor: Editor, block: Block) => editor.view.nodeDOM(block.pos) as HTMLElement | null;

/** What a block is called where it is not visible itself. Empty for an empty paragraph. */
export function blockText(editor: Editor, block: Block): string {
  const node = editor.state.doc.nodeAt(block.pos)!;
  const names: Record<string, string> = { sheet: 'Tabelle', chart: 'Diagramm', linechart: 'Graph', divider: 'Trenner' };
  const table = node.type.name === 'sheet' && tables(editor).find((t) => t.pos === block.pos)?.grid.name;
  return table || node.textContent.trim() || node.attrs.name || names[node.type.name] || '';
}

export const anchorOf = (editor: Editor, block: Block) => blockText(editor, block).slice(0, 60) + SEPARATOR + block.id;
export const anchorText = (anchor: string) => anchor.split(SEPARATOR)[0];

export function findBlock(editor: Editor, anchor: string, blocks = blocksOf(editor)): Block | undefined {
  const [start, id] = anchor.split(SEPARATOR);
  const same = blocks.find((b) => b.id === id);
  if (!start || (same && blockText(editor, same).includes(start))) return same;
  // With a new paragraph right above, the old ID can end up there. Anchors from older versions have none, only the text as shown.
  const texts = blocks.map((b) => (id ? blockText(editor, b) : (domOf(editor, b)?.textContent ?? '').trim()));
  const exact = blocks.filter((_b, i) => texts[i].slice(0, 60) === start);
  if (same) return exact.length === 1 ? exact[0] : same;
  return exact[0] ?? blocks[texts.findIndex((t) => t.startsWith(start.slice(0, 24)))];
}
