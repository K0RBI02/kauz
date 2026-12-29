import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, NodeSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { EditorState } from '@tiptap/pm/state';
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

/**
 * Tables, charts and the like have fields of their own. Whoever works in one has no cursor in the text,
 * so the others see a frame with the name around the whole block instead.
 */
const KEY = new PluginKey<DecorationSet>('liveBlocks');
const FIELD = 'block';

type Remote = { user?: { id?: string; name?: string; color?: string }; [FIELD]?: unknown };
export type Frame = { pos: number; names: string[]; color: string };

/** One frame per block, with everybody who is in there. */
export function framesOf(entries: { pos: number | null; name: string; color: string }[]): Frame[] {
  const out = new Map<number, Frame>();
  for (const { pos, name, color } of entries) {
    if (pos === null) continue;
    const f = out.get(pos);
    if (!f) out.set(pos, { pos, names: [name], color });
    else if (!f.names.includes(name)) f.names.push(name);
  }
  return [...out.values()].sort((a, b) => a.pos - b.pos);
}

/** Position of the block the person at this device is working in, null in normal text. */
function ownBlock(view: EditorView): number | null {
  if (!view.editable) return null;
  const el = document.activeElement;
  if (el && el !== view.dom && view.dom.contains(el)) {
    // The nearest block that ProseMirror treats as one piece
    let dom: Element | null = el;
    while (dom && dom !== view.dom && !(dom as { pmViewDesc?: { node?: { isAtom: boolean } } }).pmViewDesc?.node?.isAtom) dom = dom.parentElement;
    if (!dom || dom === view.dom) return null;
    const at = view.posAtDOM(dom.parentNode!, Array.prototype.indexOf.call(dom.parentNode!.childNodes, dom));
    return view.state.doc.nodeAt(at)?.isAtom ? at : null;
  }
  const { selection } = view.state;
  return el === view.dom && selection instanceof NodeSelection && selection.node.isBlock ? selection.from : null;
}

function draw(state: EditorState, awareness: Awareness): DecorationSet {
  const y = ySyncPluginKey.getState(state);
  if (!y?.binding || !y.doc) return DecorationSet.empty;
  const entries: Parameters<typeof framesOf>[0] = [];
  awareness.getStates().forEach((s, client) => {
    const st = s as Remote;
    if (client === awareness.clientID || !st[FIELD] || !st.user) return;
    let pos: number | null = null;
    try {
      pos = relativePositionToAbsolutePosition(y.doc, y.type, Y.createRelativePositionFromJSON(st[FIELD]), y.binding.mapping);
    } catch {
      // The block is gone in the meantime
    }
    if (pos !== null && !state.doc.nodeAt(pos)?.isAtom) pos = null;
    entries.push({ pos, name: (st.user.name || 'Jemand').split(/\s/)[0], color: st.user.color || '#1F3B5C' });
  });
  return DecorationSet.create(
    state.doc,
    framesOf(entries).map((f) =>
      Decoration.node(f.pos, f.pos + state.doc.nodeAt(f.pos)!.nodeSize, {
        class: 'klive',
        style: `--klive: ${f.color}`,
        'data-live': f.names.join(', ')
      })
    )
  );
}

export const LiveBlocks = Extension.create<{ awareness: Awareness | null }>({
  name: 'liveBlocks',
  addOptions: () => ({ awareness: null }),
  addProseMirrorPlugins() {
    const { awareness } = this.options;
    if (!awareness) return [];
    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, old, _, state) => (tr.docChanged || tr.getMeta(KEY) || tr.getMeta(ySyncPluginKey) ? draw(state, awareness) : old)
        },
        props: { decorations: (state) => KEY.getState(state) },
        view: (view) => {
          let sent = '';
          let queued = false;
          const publish = () => {
            queued = false;
            if (view.isDestroyed) return;
            const y = ySyncPluginKey.getState(view.state);
            const pos = ownBlock(view);
            const rel = pos === null || !y?.binding ? null : absolutePositionToRelativePosition(pos, y.type, y.binding.mapping);
            const sig = JSON.stringify(rel);
            if (sig === sent) return;
            sent = sig;
            awareness.setLocalStateField(FIELD, rel);
          };
          // After the event, when the focus has arrived
          const later = () => {
            if (queued) return;
            queued = true;
            setTimeout(publish);
          };
          let seen = '';
          const onChange = () => {
            const sig = JSON.stringify([...awareness.getStates()].filter(([c]) => c !== awareness.clientID).map(([c, s]) => [c, s[FIELD], s.user]));
            if (sig === seen) return;
            seen = sig;
            // Not while another change is being applied
            setTimeout(() => !view.isDestroyed && view.dispatch(view.state.tr.setMeta(KEY, true).setMeta('addToHistory', false)));
          };
          view.dom.addEventListener('focusin', later);
          view.dom.addEventListener('focusout', later);
          awareness.on('change', onChange);
          onChange();
          return {
            update: later,
            destroy: () => {
              view.dom.removeEventListener('focusin', later);
              view.dom.removeEventListener('focusout', later);
              awareness.off('change', onChange);
            }
          };
        }
      })
    ];
  }
});
