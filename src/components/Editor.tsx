import { useEffect, useMemo, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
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
  if (!loaded) return <p>Lade Seite …</p>;
  return <LoadedEditor key={props.pageId} ydoc={ydoc} readOnly={!!props.readOnly} />;
}

function LoadedEditor({ ydoc, readOnly }: { ydoc: Y.Doc; readOnly: boolean }) {
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [
        StarterKit.configure({ undoRedo: false }), // Undo übernimmt Yjs
        Collaboration.configure({ document: ydoc })
      ]
    },
    [ydoc, readOnly]
  );

  return (
    <div>
      {!readOnly && <div>
        <button onClick={() => editor?.chain().focus().toggleBold().run()}>B</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleItalic().run()}>I</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleBulletList().run()}>• Liste</button>{' '}
      </div>}
      <EditorContent editor={editor} style={{ border: '1px solid gray', minHeight: 300, padding: 4 }} />
    </div>
  );
}
