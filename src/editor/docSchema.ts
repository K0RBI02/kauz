import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-list';
import { ChecklistChips, DocTaskItem } from './checklist';
import { Placeholder } from '@tiptap/extensions';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { Chart } from './chart';
import { Sheet } from './sheet';
import { Divider } from './divider';
import { LineChart } from './linechart';
import { Footnotes } from './footnotes';

/** Alte einfache Tabelle (nur noch zum Lesen und Umbauen in ein Tabellen-Modul). */
const NamedTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      name: { default: '', parseHTML: (el) => el.getAttribute('data-name') ?? '', renderHTML: (a) => (a.name ? { 'data-name': a.name } : {}) }
    };
  }
});

/** Erweiterungen des Dokument-Editors (ohne Collaboration, die hängt am jeweiligen Y.Doc). */
export function docExtensions() {
  return [
    // Undo übernimmt Yjs, opening links `listenLinks`
    StarterKit.configure({ undoRedo: false, heading: { levels: [2, 3] }, link: { openOnClick: false } }),
    TaskList,
    DocTaskItem.configure({ nested: true }),
    ChecklistChips,
    NamedTable.configure({ resizable: false, HTMLAttributes: { class: 'ktable' } }),
    TableRow,
    TableHeader,
    TableCell,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Highlight,
    Sheet,
    Chart,
    Divider,
    LineChart,
    Footnotes,
    Placeholder.configure({ placeholder: 'Schreiben …' })
  ];
}

/** Schema des Dokuments, z. B. um aus einem Protokoll ein Dokument zu erzeugen. */
export const docSchema = () => getSchema(docExtensions());
