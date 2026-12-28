import { useEffect } from 'react';
import type { Editor } from '@tiptap/core';

/**
 * Undo always means the document, even while a table cell has the focus or, after deleting a row, nothing has it. The
 * browser keeps one history for all fields of the window and would take back typing somewhere else on the page.
 */
export function useUndo(editor: Editor | null) {
  useEffect(() => {
    if (!editor) return;
    const fieldOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('input, textarea, [contenteditable="true"]') : null);

    const run = (what: 'undo' | 'redo') => {
      const field = fieldOf(document.activeElement);
      const cell = field && field !== editor.view.dom ? field.getAttribute('data-cell') : null;
      const block = field?.closest('[data-block]');
      // Leaving the field saves what is typed there and makes it show the document again
      if (field && field !== editor.view.dom) field.blur();
      editor.commands[what]();
      if (cell)
        requestAnimationFrame(() => {
          const again = block?.querySelector<HTMLInputElement>(`[data-cell="${cell}"]`);
          again?.focus();
          again?.setSelectionRange(again.value.length, again.value.length);
        });
    };

    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y') || !editor.isEditable) return;
      const field = fieldOf(e.target);
      // The text itself has its own shortcut; the title, comments and search keep theirs
      if (field && (field === editor.view.dom || !editor.view.dom.contains(field))) return;
      e.preventDefault();
      e.stopPropagation();
      run(key === 'y' || e.shiftKey ? 'redo' : 'undo');
    };

    const onNative = (e: InputEvent) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      const field = fieldOf(e.target);
      if (field && editor.view.dom.contains(field) && field.contains(document.activeElement) && editor.isEditable) {
        // Undo from the context menu
        e.preventDefault();
        run(e.inputType === 'historyUndo' ? 'undo' : 'redo');
      } else if (field !== fieldOf(document.activeElement)) e.preventDefault();
    };

    window.addEventListener('keydown', onKey, true);
    document.addEventListener('beforeinput', onNative, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('beforeinput', onNative, true);
    };
  }, [editor]);
}
