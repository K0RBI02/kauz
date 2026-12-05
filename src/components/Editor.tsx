import { useEffect, useMemo, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { db } from '../lib/db';
import { fromBase64, saveUpdate } from '../lib/pages';

const REMOTE = Symbol('remote');
const FLUSH_MS = 400;

type Props = { pageId: string; workspaceId: string; userId: string; readOnly?: boolean };

/** Lädt das Yjs-Dokument einer Seite aus `page_updates` und hält es live synchron. */
function usePageDoc({ pageId, workspaceId, userId }: Props) {
  const ydoc = useMemo(() => new Y.Doc(), [pageId]);
  const [loaded, setLoaded] = useState(false);

  // Eingehende Updates (lokal gespeicherte und vom Server) anwenden.
  useEffect(() => {
    setLoaded(false);
    const applied = new Set<string>();
    const abort = new AbortController();
    db.watch(
      'SELECT id, data FROM page_updates WHERE page_id = ?',
      [pageId],
      {
        onResult: (res) => {
          const rows = (res.rows?._array ?? []) as { id: string; data: string }[];
          for (const r of rows) {
            if (applied.has(r.id)) continue;
            applied.add(r.id);
            Y.applyUpdate(ydoc, fromBase64(r.data), REMOTE);
          }
          setLoaded(true);
        },
        onError: (e) => console.error('watch page_updates', e)
      },
      { signal: abort.signal }
    );
    return () => abort.abort();
  }, [pageId, ydoc]);

  // Lokale Änderungen sammeln und gebündelt speichern (nicht jeden Tastendruck einzeln).
  useEffect(() => {
    let pending: Uint8Array[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      if (!pending.length) return;
      const merged = Y.mergeUpdates(pending);
      pending = [];
      saveUpdate(pageId, workspaceId, userId, merged).catch((e) =>
        console.error('Speichern fehlgeschlagen', e)
      );
    };

    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      pending.push(update);
      timer ??= setTimeout(flush, FLUSH_MS);
    };

    ydoc.on('update', onUpdate);
    return () => {
      ydoc.off('update', onUpdate);
      if (timer) clearTimeout(timer);
      flush(); // Beim Seitenwechsel nichts verlieren
    };
  }, [ydoc, pageId, workspaceId, userId]);

  useEffect(() => () => ydoc.destroy(), [ydoc]);

  return { ydoc, loaded };
}

export function Editor(props: Props) {
  const { ydoc, loaded } = usePageDoc(props);
  if (!loaded) return <div className="kbody" aria-busy="true" />;
  return <LoadedEditor key={props.pageId} ydoc={ydoc} readOnly={!!props.readOnly} />;
}

function LoadedEditor({ ydoc, readOnly }: { ydoc: Y.Doc; readOnly: boolean }) {
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        StarterKit.configure({ undoRedo: false, heading: { levels: [2, 3] } }), // Undo übernimmt Yjs
        Collaboration.configure({ document: ydoc }),
        Placeholder.configure({ placeholder: 'Hier schreiben …' })
      ],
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
