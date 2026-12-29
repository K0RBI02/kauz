import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { rid } from '../lib/ids';

/** In a meeting everybody writes at the bottom at the same time. This keeps each of them in a line of their own. */

const isLine = (n: Node | null | undefined): n is Node => n?.type.name === 'line';
const isEmpty = (n: Node) => n.content.size === 0;

/** Is somebody else in here with the cursor? */
export function othersIn(state: EditorState, awareness: Awareness | null, from: number, to: number): boolean {
  const y = ySyncPluginKey.getState(state);
  if (!awareness || !y?.binding) return false;
  return [...awareness.getStates()].some(([client, s]) => {
    const head = (s as { cursor?: { head?: unknown } | null }).cursor?.head;
    if (client === awareness.clientID || !head) return false;
    try {
      const pos = relativePositionToAbsolutePosition(y.doc, y.type, Y.createRelativePositionFromJSON(head), y.binding!.mapping);
      return pos !== null && pos > from && pos < to;
    } catch {
      return false;
    }
  });
}

/** Goes to a new line below the one that ends at `after`, or to the empty one that is already there. */
export function lineBelow(state: EditorState, awareness: Awareness | null, after: number): Transaction {
  const { tr, schema } = state;
  const next = tr.doc.nodeAt(after);
  const t = new Date().toISOString();
  if (isLine(next) && isEmpty(next) && !othersIn(state, awareness, after, after + next.nodeSize))
    tr.setNodeMarkup(after, undefined, { ...next.attrs, kind: 'note', done: false, assignee: null, t });
  else tr.insert(after, schema.nodes.line.create({ id: rid(), kind: 'note', t }));
  return tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
}

type Seen = { taken: string | null };
const KEY = new PluginKey<Seen>('ownLine');

const current = (state: EditorState) => (isLine(state.selection.$from.parent) ? state.selection.$from.parent : null);

/** Whoever waits in an empty line that somebody else starts to write in gets a new one below. */
export const ownLine = (awareness: Awareness | null) =>
  new Plugin<Seen>({
    key: KEY,
    state: {
      init: () => ({ taken: null }),
      apply(tr, seen, old, state) {
        if (tr.getMeta(KEY)) return { taken: null };
        const before = current(old);
        const now = current(state);
        const sync = tr.getMeta(ySyncPluginKey);
        if (sync?.isChangeOrigin && !sync.isUndoRedoOperation) {
          const taken = before && now && before.attrs.id === now.attrs.id && isEmpty(before) && !isEmpty(now);
          return taken ? { taken: now.attrs.id } : seen;
        }
        return tr.docChanged || before?.attrs.id !== now?.attrs.id ? { taken: null } : seen;
      }
    },
    view: () => {
      let queued = false;
      const tidy = (view: EditorView) => {
        queued = false;
        if (view.isDestroyed || !view.editable) return;
        const { state } = view;
        const { taken } = KEY.getState(state)!;
        const { $from } = state.selection;
        const move = taken && taken === current(state)?.attrs.id && view.hasFocus();
        const tr = move ? lineBelow(state, awareness, $from.after()) : state.tr;
        view.dispatch(tr.setMeta(KEY, true).setMeta('addToHistory', false));
      };
      return {
        update: (view) => {
          if (queued || !KEY.getState(view.state)!.taken) return;
          queued = true;
          // Not while the change of the other person is being applied
          setTimeout(() => tidy(view));
        }
      };
    }
  });
