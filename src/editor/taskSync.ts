// Keeps the tasks table in step with the checklists of a document and the lines of minutes.
import { useCallback, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { rid } from '../lib/ids';
import { syncTasks, type TaskItem } from '../lib/tasks';
import type { Props } from './usePageDoc';

/** Where a node keeps the ID of its task. */
const ID_ATTR: Record<string, string> = { taskItem: 'cid', line: 'id' };

/** Alle Aufgaben einer Seite: Punkte mit Person oder Termin, Aufgaben im Protokoll. */
export function tasksOf(doc: PMNode): TaskItem[] {
  const out: TaskItem[] = [];
  doc.descendants((n) => {
    const a = n.attrs;
    if (n.type.name === 'taskItem' && a.cid && (a.who || a.due))
      out.push({ id: a.cid, text: (n.firstChild?.textContent ?? '').trim(), done: !!a.checked, assignee: a.who ?? null, due: a.due ?? null });
    if (n.type.name === 'line' && a.id && a.kind === 'task') out.push({ id: a.id, text: n.textContent.trim(), done: !!a.done, assignee: a.assignee ?? null });
  });
  return out;
}

/** For pasting: a copy is a task of its own. */
export function withNewIds(slice: Slice): Slice {
  const renew = (content: Fragment): Fragment => {
    const nodes: PMNode[] = [];
    content.forEach((n) => {
      const attr = ID_ATTR[n.type.name];
      const inner = renew(n.content);
      nodes.push(attr && n.attrs[attr] ? n.type.create({ ...n.attrs, [attr]: rid() }, inner, n.marks) : n.copy(inner));
    });
    return Fragment.from(nodes);
  };
  return new Slice(renew(slice.content), slice.openStart, slice.openEnd);
}

function renewIds(editor: Editor, ids: string[]) {
  if (editor.isDestroyed || !editor.isEditable) return;
  const { doc, tr } = editor.state;
  doc.descendants((n, pos) => {
    const attr = ID_ATTR[n.type.name];
    if (attr && ids.includes(n.attrs[attr])) tr.setNodeAttribute(pos, attr, rid());
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false));
}

/** Saves the tasks of a page shortly after a change, or when the page is closed. */
export function useTaskSync(ids: Props): (editor: Editor) => void {
  const latest = useRef(ids);
  latest.current = ids;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changed = useRef<Editor | null>(null);

  const save = useCallback(() => {
    clearTimeout(timer.current);
    const editor = changed.current;
    if (!editor) return;
    changed.current = null;
    const { pageId, workspaceId, userId } = latest.current;
    syncTasks(pageId, workspaceId, userId, tasksOf(editor.state.doc)).then(
      (taken) => taken.length && renewIds(editor, taken),
      (e) => console.error('Aufgaben abgleichen', e)
    );
  }, []);
  useEffect(() => save, [save]);

  return useCallback(
    (editor) => {
      changed.current = editor;
      clearTimeout(timer.current);
      timer.current = setTimeout(save, 800);
    },
    [save]
  );
}
