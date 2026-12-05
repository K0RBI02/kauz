import { useEffect, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor as TEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { caretOf } from '../editor/live';
import { docExtensions } from '../editor/docSchema';
import { usePageDoc, type Props } from '../editor/usePageDoc';
import { currentTableName, setTableName, tablesOf } from '../editor/chart';

type EProps = Props & { onReady?: (e: TEditor | null) => void };

export function Editor(props: EProps) {
  const { ydoc, loaded, awareness } = usePageDoc(props);
  if (!loaded) return <div className="kbody" aria-busy="true" />;
  return <LoadedEditor key={props.pageId} ydoc={ydoc} awareness={awareness} readOnly={!!props.readOnly} onReady={props.onReady} />;
}

const ALIGNS = [
  ['left', 'Linksbündig', 'M4 6h16M4 10h10M4 14h16M4 18h10'],
  ['center', 'Zentriert', 'M4 6h16M7 10h10M4 14h16M7 18h10'],
  ['right', 'Rechtsbündig', 'M4 6h16M10 10h10M4 14h16M10 18h10'],
  ['justify', 'Blocksatz', 'M4 6h16M4 10h16M4 14h16M4 18h16']
] as const;

function LoadedEditor({
  ydoc,
  awareness,
  readOnly,
  onReady
}: {
  ydoc: Y.Doc;
  awareness: Awareness;
  readOnly: boolean;
  onReady?: (e: TEditor | null) => void;
}) {
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [...docExtensions(), Collaboration.configure({ document: ydoc }), caretOf(CollaborationCaret, awareness)],
      editorProps: { attributes: { class: 'kbody', spellcheck: 'true', lang: 'de' } }
    },
    [ydoc]
  );
  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly);
  }, [editor, readOnly]);
  useEffect(() => {
    onReady?.(editor);
    return () => onReady?.(null);
  }, [editor, onReady]);

  if (!editor) return null;
  return (
    <>
      {!readOnly && <FmtBar editor={editor} />}
      {!readOnly && <TableBar editor={editor} />}
      <EditorContent editor={editor} />
    </>
  );
}

/** Dunkle Formatleiste über der Auswahl, wie im Prototyp: Textart · B I U S · Ausrichtung · Markieren. */
function FmtBar({ editor }: { editor: TEditor }) {
  const [menu, setMenu] = useState(false);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      blk: (e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3' : 'p') as 'p' | 'h2' | 'h3',
      b: e.isActive('bold'),
      i: e.isActive('italic'),
      u: e.isActive('underline'),
      s: e.isActive('strike'),
      hl: e.isActive('highlight'),
      al: (['center', 'right', 'justify'] as const).find((a) => e.isActive({ textAlign: a })) ?? 'left',
      inTable: e.isActive('table')
    })
  });
  const run = (f: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    f();
  };
  const L = { p: 'Text', h2: 'Titel', h3: 'Überschrift' } as const;
  const on = (x: boolean) => ({ background: x ? 'rgba(255,255,255,0.18)' : 'transparent' });
  return (
    <BubbleMenu editor={editor} options={{ placement: 'top', offset: 10 }} shouldShow={({ editor: e, from, to, state }) => from !== to && e.isEditable && !('node' in state.selection)}>
      <div className="kfmt" role="toolbar" aria-label="Formatierung" onMouseLeave={() => setMenu(false)}>
        {!s.inTable && (
          <>
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              <button className="kfmt-type" aria-haspopup="menu" aria-expanded={menu} title="Textart" onMouseDown={run(() => setMenu(!menu))}>
                {L[s.blk]}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {menu && (
                <div role="menu" className="kfmt-menu">
                  {(
                    [
                      ['h2', 'Titel', 'var(--serif)', '20px', 400],
                      ['h3', 'Überschrift', 'var(--sans)', '14px', 600],
                      ['p', 'Normaler Text', 'var(--sans)', '14px', 400]
                    ] as const
                  ).map(([k, l, ff, fz, fw]) => (
                    <button
                      key={k}
                      role="menuitemradio"
                      aria-checked={s.blk === k}
                      style={{ fontFamily: ff, fontSize: fz, fontWeight: fw, ...on(s.blk === k) }}
                      onMouseDown={run(() => {
                        const c = editor.chain().focus();
                        if (k === 'p') c.setParagraph().run();
                        else c.setHeading({ level: k === 'h2' ? 2 : 3 }).run();
                        setMenu(false);
                      })}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              )}
            </span>
            <span className="kfmt-sep" aria-hidden="true" />
          </>
        )}
        {(
          [
            ['b', 'Fett', 'B', { fontWeight: 700 }, () => editor.chain().focus().toggleBold().run()],
            ['i', 'Kursiv', 'I', { fontStyle: 'italic' }, () => editor.chain().focus().toggleItalic().run()],
            ['u', 'Unterstrichen', 'U', { textDecoration: 'underline' }, () => editor.chain().focus().toggleUnderline().run()],
            ['s', 'Durchgestrichen', 'S', { textDecoration: 'line-through' }, () => editor.chain().focus().toggleStrike().run()]
          ] as const
        ).map(([k, label, t, st, f]) => (
          <button key={k} className="kfmt-b" aria-label={label} aria-pressed={s[k]} title={label} style={{ ...st, ...on(s[k]) }} onMouseDown={run(f)}>
            {t}
          </button>
        ))}
        {!s.inTable && (
          <>
            <span className="kfmt-sep" aria-hidden="true" />
            {ALIGNS.map(([k, label, d]) => (
              <button
                key={k}
                className="kfmt-b"
                aria-label={label}
                aria-pressed={s.al === k}
                title={label}
                style={on(s.al === k)}
                onMouseDown={run(() => editor.chain().focus().setTextAlign(k).run())}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d={d} />
                </svg>
              </button>
            ))}
          </>
        )}
        <span className="kfmt-sep" aria-hidden="true" />
        <button className="kfmt-b" aria-label="Markieren" aria-pressed={s.hl} title="Markieren" style={on(s.hl)} onMouseDown={run(() => editor.chain().focus().toggleHighlight().run())}>
          <span className="kfmt-mark">A</span>
        </button>
      </div>
    </BubbleMenu>
  );
}

/** Unter einer Tabelle: „+ Zeile“, „+ Spalte“ und Löschen, solange der Cursor in der Tabelle steht. */
function TableBar({ editor }: { editor: TEditor }) {
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableBar"
      options={{ placement: 'bottom-start', offset: 8 }}
      shouldShow={({ editor: e, from, to }) => e.isEditable && e.isActive('table') && from === to}
      getReferencedVirtualElement={() => {
        const { $from } = editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === 'table') {
            const dom = editor.view.nodeDOM($from.before(d)) as HTMLElement | null;
            const el = dom?.closest?.('.tableWrapper') ?? dom;
            if (el) return { getBoundingClientRect: () => el.getBoundingClientRect(), getClientRects: () => el.getClientRects() };
          }
        }
        return null;
      }}
    >
      <div className="ktblbar">
        <TableName editor={editor} />
        <button className="kb" onMouseDown={(e) => (e.preventDefault(), editor.chain().focus().addRowAfter().run())}>
          + Zeile
        </button>
        <button className="kb" onMouseDown={(e) => (e.preventDefault(), editor.chain().focus().addColumnAfter().run())}>
          + Spalte
        </button>
        <span style={{ flex: 1 }} />
        <button className="kb" onMouseDown={(e) => (e.preventDefault(), editor.chain().focus().deleteRow().run())}>
          Zeile löschen
        </button>
        <button className="kb" onMouseDown={(e) => (e.preventDefault(), editor.chain().focus().deleteColumn().run())}>
          Spalte löschen
        </button>
        <button className="kb" style={{ color: '#B3261E' }} onMouseDown={(e) => (e.preventDefault(), editor.chain().focus().deleteTable().run())}>
          Tabelle löschen
        </button>
      </div>
    </BubbleMenu>
  );
}

function TableName({ editor }: { editor: TEditor }) {
  const cur = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const n = currentTableName(e);
      if (n) return n;
      // Ohne Namen: so, wie Diagramme sie nennen („Tabelle 2“)
      const { $from } = e.state.selection;
      let idx = 0;
      let found = 0;
      e.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'table') return true;
        idx++;
        if (pos < $from.pos && pos + node.nodeSize > $from.pos) found = idx;
        return false;
      });
      return found ? `Tabelle ${found}` : '';
    }
  });
  const [draft, setDraft] = useState<string | null>(null);
  void tablesOf;
  return (
    <label className="ktname">
      Tabellenname
      <input
        className="kname"
        value={draft ?? cur}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() && draft.trim() !== cur) setTableName(editor, draft);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') (setDraft(null), (e.target as HTMLInputElement).blur());
        }}
        aria-label="Tabellenname für Diagramme"
        title="So heißt die Tabelle als Quelle für Diagramme"
      />
    </label>
  );
}
