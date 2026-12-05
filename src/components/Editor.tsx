import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { caretOf } from '../editor/live';
import { docExtensions } from '../editor/docSchema';
import { usePageDoc, type Props } from '../editor/usePageDoc';

export function Editor(props: Props) {
  const { ydoc, loaded, awareness } = usePageDoc(props);
  if (!loaded) return <div className="kbody" aria-busy="true" />;
  return <LoadedEditor key={props.pageId} ydoc={ydoc} awareness={awareness} readOnly={!!props.readOnly} />;
}

function LoadedEditor({ ydoc, awareness, readOnly }: { ydoc: Y.Doc; awareness: Awareness; readOnly: boolean }) {
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [...docExtensions(), Collaboration.configure({ document: ydoc }), caretOf(CollaborationCaret, awareness)],
      editorProps: { attributes: { class: 'kbody', spellcheck: 'true', lang: 'de' } }
    },
    [ydoc, readOnly]
  );

  if (!editor) return null;
  const B = ({ on, label, title, run }: { on: boolean; label: string; title: string; run: () => void }) => (
    <button type="button" aria-pressed={on} title={title} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {label}
    </button>
  );
  return (
    <>
      {!readOnly && (
        <BubbleMenu editor={editor} options={{ placement: 'top' }}>
          <div className="fmt">
            <B on={editor.isActive('bold')} label="B" title="Fett (Strg B)" run={() => editor.chain().focus().toggleBold().run()} />
            <B on={editor.isActive('italic')} label="I" title="Kursiv (Strg I)" run={() => editor.chain().focus().toggleItalic().run()} />
            <B
              on={editor.isActive('heading', { level: 2 })}
              label="Ü1"
              title="Überschrift"
              run={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            />
            <B
              on={editor.isActive('heading', { level: 3 })}
              label="Ü2"
              title="Zwischenüberschrift"
              run={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            />
            <B on={editor.isActive('bulletList')} label="•" title="Liste" run={() => editor.chain().focus().toggleBulletList().run()} />
            <B on={editor.isActive('taskList')} label="☐" title="Checkliste" run={() => editor.chain().focus().toggleTaskList().run()} />
            <B
              on={editor.isActive('orderedList')}
              label="1."
              title="Nummerierte Liste"
              run={() => editor.chain().focus().toggleOrderedList().run()}
            />
            <B on={editor.isActive('blockquote')} label="„“" title="Zitat" run={() => editor.chain().focus().toggleBlockquote().run()} />
          </div>
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
    </>
  );
}
