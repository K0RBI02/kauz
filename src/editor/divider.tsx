// Trenner: teilt ein Dokument in Teile („Abschnitte“), z. B. Auswertung oben, Rohdaten („RAW“) darunter.
// Aussehen: feine graue Linie über die ganze Breite, in der Mitte der Name. Beim Drucken und beim
// PDF lassen sich die Teile einzeln abwählen (siehe lib/printParts).
import { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    divider: { insertDivider: (name?: string) => ReturnType };
  }
}

function DividerView({ node, updateAttributes, editor, selected }: ReactNodeViewProps) {
  const editable = editor.isEditable;
  const name = (node.attrs.name as string) || '';
  const [v, setV] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  // frisch eingefügt: gleich den Namen eintippen
  useEffect(() => {
    if (editable && node.attrs.fresh) {
      updateAttributes({ fresh: false });
      setTimeout(() => ref.current?.select(), 30);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const val = v ?? name;
  return (
    <NodeViewWrapper className="kdiv" data-divider="" data-name={name} contentEditable={false} data-sel={selected || undefined}>
      <span className="kdiv-line" aria-hidden="true" />
      {editable ? (
        <input
          ref={ref}
          className="kdiv-name"
          value={val}
          placeholder="Abschnitt"
          size={Math.max(4, val.length || 9)}
          aria-label="Name des Abschnitts"
          onChange={(e) => setV(e.target.value)}
          onBlur={() => {
            if (v != null && v.trim() !== name) updateAttributes({ name: v.trim() });
            setV(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
              editor.commands.focus();
            }
          }}
        />
      ) : (
        <span className="kdiv-name">{name || 'Abschnitt'}</span>
      )}
      <span className="kdiv-line" aria-hidden="true" />
    </NodeViewWrapper>
  );
}

export const Divider = Node.create({
  name: 'divider',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      name: { default: '', parseHTML: (el) => el.getAttribute('data-name') ?? '', renderHTML: (a) => ({ 'data-name': a.name }) },
      fresh: { default: false, rendered: false }
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-divider]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-divider': '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(DividerView, { stopEvent: ({ event }) => (event.target as HTMLElement)?.tagName === 'INPUT' });
  },
  addCommands() {
    return {
      insertDivider:
        (name = '') =>
        ({ commands }) =>
          commands.insertContent([{ type: this.name, attrs: { name, fresh: true } }, { type: 'paragraph' }])
    };
  }
});
