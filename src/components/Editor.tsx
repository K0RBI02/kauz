import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { db } from '../lib/db';
import { fromBase64, saveUpdate } from '../lib/notes';

const REMOTE = Symbol('remote');
const FLUSH_MS = 400;

type Props = { noteId: string; workspaceId: string; userId: string };

/** Lädt ein Notiz-Dokument aus `note_updates` und hält es live synchron. */
function useNoteDoc({ noteId, workspaceId, userId }: Props) {
  const ydoc = useMemo(() => new Y.Doc(), [noteId]);
  const [loaded, setLoaded] = useState(false);
  // Aktueller Klartext des Editors (für die Suche). null = Editor noch nicht bereit.
  const textRef = useRef<string | null>(null);

  // Eingehende Updates (lokal gespeicherte und vom Server) anwenden.
  useEffect(() => {
    setLoaded(false);
    const applied = new Set<string>();
    const abort = new AbortController();
    db.watch(
      'SELECT id, data FROM note_updates WHERE note_id = ?',
      [noteId],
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
        onError: (e) => console.error('watch note_updates', e)
      },
      { signal: abort.signal }
    );
    return () => abort.abort();
  }, [noteId, ydoc]);

  // Lokale Änderungen sammeln und gebündelt speichern (nicht jeden Tastendruck einzeln).
  useEffect(() => {
    let pending: Uint8Array[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      if (!pending.length) return;
      const merged = Y.mergeUpdates(pending);
      pending = [];
      saveUpdate(noteId, workspaceId, userId, merged, textRef.current).catch((e) =>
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
      flush(); // Beim Notizwechsel nichts verlieren
    };
  }, [ydoc, noteId, workspaceId, userId]);

  useEffect(() => () => ydoc.destroy(), [ydoc]);

  return { ydoc, loaded, textRef };
}

export function Editor(props: Props) {
  const { ydoc, loaded, textRef } = useNoteDoc(props);
  if (!loaded) return <p>Lade Notiz …</p>;
  return <LoadedEditor key={props.noteId} ydoc={ydoc} textRef={textRef} />;
}

function LoadedEditor({ ydoc, textRef }: { ydoc: Y.Doc; textRef: React.RefObject<string | null> }) {
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ undoRedo: false }), // Undo übernimmt Yjs
        Collaboration.configure({ document: ydoc })
      ],
      onCreate: ({ editor }) => {
        textRef.current = editor.getText({ blockSeparator: '\n' });
      },
      onUpdate: ({ editor }) => {
        textRef.current = editor.getText({ blockSeparator: '\n' });
      }
    },
    [ydoc]
  );

  return (
    <div>
      <div>
        <button onClick={() => editor?.chain().focus().toggleBold().run()}>B</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleItalic().run()}>I</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>{' '}
        <button onClick={() => editor?.chain().focus().toggleBulletList().run()}>• Liste</button>{' '}
      </div>
      <EditorContent editor={editor} style={{ border: '1px solid gray', minHeight: 300, padding: 4 }} />
    </div>
  );
}
