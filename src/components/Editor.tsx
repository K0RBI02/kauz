import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor as TEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { caretOf } from '../editor/live';
import { LiveBlocks } from '../editor/liveBlocks';
import { docExtensions } from '../editor/docSchema';
import { usePageDoc, type Props } from '../editor/usePageDoc';
import { migrateDoc } from '../editor/migrate';
import { useTableCopies } from '../editor/tables';
import { useUndo } from '../editor/undo';
import { ChecklistLayer, useChipNames, type Person } from '../editor/checklist';
import { useTaskSync } from '../editor/taskSync';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { AgentMarks } from '../ui/agentMarks';

type EProps = Props & { /** Whoever may change the page can take changes of agents back, also while only reading */ mayUndo?: boolean; onReady?: (e: TEditor | null) => void; people?: Person[] };

export function Editor(props: EProps) {
  const { ydoc, loaded, awareness } = usePageDoc(props);
  if (!loaded) return <div className="kbody" aria-busy="true" />;
  return <LoadedEditor key={props.pageId} ydoc={ydoc} awareness={awareness} readOnly={!!props.readOnly} mayUndo={props.mayUndo ?? !props.readOnly} onReady={props.onReady} people={props.people} ids={props} />;
}

const NOBODY: Person[] = [];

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
  mayUndo,
  onReady,
  people,
  ids
}: {
  ydoc: Y.Doc;
  awareness: Awareness;
  readOnly: boolean;
  mayUndo: boolean;
  onReady?: (e: TEditor | null) => void;
  people?: Person[];
  ids: Props;
}) {
  const saveTasks = useTaskSync(ids);
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [...docExtensions(), Collaboration.configure({ document: ydoc }), caretOf(CollaborationCaret, awareness), LiveBlocks.configure({ awareness })],
      editorProps: { attributes: { class: 'kbody', spellcheck: 'true', lang: 'de', 'aria-label': 'Dokumentinhalt' } },
      onUpdate: ({ editor: e, transaction }) => {
        // Checklisten-Punkte mit Person/Termin als Aufgaben ablegen (nur eigene Änderungen)
        if (!transaction.getMeta(ySyncPluginKey)?.isChangeOrigin) saveTasks(e);
      }
    },
    [ydoc]
  );
  useChipNames(editor, people ?? NOBODY, ids.userId);
  useTableCopies(editor);
  useUndo(editor);
  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly);
  }, [editor, readOnly]);
  // Modus gewechselt (Bearbeiten / Kommentieren / Lesen): sofort umschalten, auch in Tabellen und Diagrammen
  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isEditable === !readOnly) return;
    editor.setEditable(!readOnly, false);
    editor.view.dispatch(editor.state.tr.setMeta('kauzEditable', !readOnly).setMeta('addToHistory', false));
    if (readOnly) (document.activeElement as HTMLElement | null)?.blur?.();
  }, [editor, readOnly]);

  // Ältere Dokumente einmal ins neue Format bringen (Tabellen, Diagramme)
  useEffect(() => {
    if (!editor || readOnly) return;
    const t = setTimeout(() => {
      try {
        migrateDoc(editor);
      } catch (e) {
        console.error('Umbau alter Tabellen', e);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [editor, readOnly]);
  useEffect(() => {
    onReady?.(editor);
    return () => onReady?.(null);
  }, [editor, onReady]);

  if (!editor) return null;
  return (
    <>
      {!readOnly && <FmtBar editor={editor} />}
      <AgentMarks editor={editor} page={{ id: ids.pageId, workspace_id: ids.workspaceId }} userId={ids.userId} mayUndo={mayUndo} />
      <EditorContent editor={editor} />
      {!readOnly && <ChecklistLayer editor={editor} people={people ?? []} me={ids.userId} />}
    </>
  );
}

/** Dunkle Formatleiste über der Auswahl, wie im Prototyp: Textart · B I U S · Ausrichtung · Markieren. */
function FmtBar({ editor }: { editor: TEditor }) {
  const [menu, setMenu] = useState(false);
  // Textart-Menü: schließt bei Klick daneben oder Esc, nicht schon beim Verlassen mit der Maus
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('.kfmt')) setMenu(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [menu]);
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
  const on = (x: boolean) => ({ background: x ? 'rgba(242, 243, 241,0.18)' : 'transparent' });
  return (
    <BubbleMenu className="kfmt-host" editor={editor} options={{ placement: 'top', offset: 10 }} shouldShow={({ editor: e, from, to, state }) => from !== to && e.isEditable && !('node' in state.selection)}>
      <div className="kfmt" role="toolbar" aria-label="Formatierung">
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
