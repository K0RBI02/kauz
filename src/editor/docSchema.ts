import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';

/** Erweiterungen des Dokument-Editors (ohne Collaboration, die hängt am jeweiligen Y.Doc). */
export function docExtensions() {
  return [
    StarterKit.configure({ undoRedo: false, heading: { levels: [2, 3] } }), // Undo übernimmt Yjs
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false, HTMLAttributes: { class: 'ktable' } }),
    TableRow,
    TableHeader,
    TableCell,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Highlight,
    Placeholder.configure({ placeholder: 'Schreiben …' })
  ];
}

/** Schema des Dokuments, z. B. um aus einem Protokoll ein Dokument zu erzeugen. */
export const docSchema = () => getSchema(docExtensions());
