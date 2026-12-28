import { describe, expect, it, vi } from 'vitest';
import { Slice } from '@tiptap/pm/model';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { docSchema } from './docSchema';
import { tasksOf, withNewIds } from './taskSync';

const item = (cid: string | null, who: string | null, text: string) => ({
  type: 'taskItem',
  attrs: { cid, who, checked: false },
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
});
const doc = docSchema().nodeFromJSON({ type: 'doc', content: [{ type: 'taskList', content: [item('a', 'anna', 'Anrufen'), item(null, null, 'Einkaufen')] }] });

describe('tasks of a checklist', () => {
  it('are the items with a person or a date', () => {
    expect(tasksOf(doc)).toEqual([{ id: 'a', text: 'Anrufen', done: false, assignee: 'anna', due: null }]);
  });

  it('get an ID of their own when they are pasted', () => {
    const [copy] = tasksOf(doc.type.create(null, withNewIds(new Slice(doc.content, 0, 0)).content));
    expect(copy).toMatchObject({ text: 'Anrufen', assignee: 'anna' });
    expect(copy.id).toMatch(/^[a-z0-9]{16}$/);
  });
});
