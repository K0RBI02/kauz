import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
vi.mock('./features', () => ({ hasTeamExtras: async () => false }));
import { db } from './db';
import { fromBase64, toBase64 } from './pages';
import { finishTask, syncTasks } from './tasks';
import { add, clear } from '../test/rows';

const ANNA = '11111111-aaaa-0000-0000-000000000001';
const task = (id: string, text = id) => ({ id, text, done: false, assignee: ANNA });
const saved = (page: string) => db.getAll('SELECT id, done FROM tasks WHERE page_id = ? ORDER BY id', [page]);

/** Content of a page with one node, as Kauz stores it. */
async function content(page: string, nodeName: string, attrs: Record<string, unknown>) {
  const doc = new Y.Doc();
  const node = new Y.XmlElement(nodeName);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v as string);
  doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph'), node]);
  await add('page_updates', { id: page + '-u', page_id: page, workspace_id: 'w', data: toBase64(Y.encodeStateAsUpdate(doc)) });
}
async function attribute(page: string, name: string) {
  const doc = new Y.Doc();
  for (const r of await db.getAll<{ data: string }>('SELECT data FROM page_updates WHERE page_id = ?', [page])) Y.applyUpdate(doc, fromBase64(r.data));
  return (doc.getXmlFragment('default').get(1) as Y.XmlElement).getAttribute(name);
}

beforeEach(async () => {
  await clear();
  await add('pages', { id: 'p1', workspace_id: 'w' });
  await add('pages', { id: 'p2', workspace_id: 'w' });
});

describe('ticking a task in the inbox', () => {
  it('ticks the item in the document', async () => {
    await content('p1', 'taskItem', { cid: 't1', checked: false });
    await syncTasks('p1', 'w', ANNA, [task('t1')]);
    await finishTask({ id: 't1', page_id: 'p1' }, ANNA);
    expect(await attribute('p1', 'checked')).toBe(true);
    expect(await saved('p1')).toEqual([{ id: 't1', done: 1 }]);
  });

  it('ticks the line in the minutes', async () => {
    await content('p1', 'line', { id: 't1', kind: 'task', done: false });
    await finishTask({ id: 't1', page_id: 'p1' }, ANNA);
    expect(await attribute('p1', 'done')).toBe(true);
  });
});

describe('tasks of a page', () => {
  it('are saved although one of them was copied from another page', async () => {
    await syncTasks('p1', 'w', ANNA, [task('t1')]);
    expect(await syncTasks('p2', 'w', ANNA, [task('t1'), task('t2')])).toEqual(['t1']);
    expect(await saved('p2')).toEqual([{ id: 't2', done: 0 }]);
    expect(await saved('p1')).toEqual([{ id: 't1', done: 0 }]);
  });

  it('are saved although one of them was copied within the page', async () => {
    expect(await syncTasks('p1', 'w', ANNA, [task('t1'), task('t1', 'copy'), task('t2')])).toEqual(['t1']);
    expect(await saved('p1')).toEqual([{ id: 't2', done: 0 }]);
  });
});
