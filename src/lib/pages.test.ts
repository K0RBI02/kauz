import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { db } from './db';
import { movePage } from './pages';

const add = (table: string, row: Record<string, unknown>) =>
  db.execute(
    `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
      .map(() => '?')
      .join(', ')})`,
    Object.values(row) as never[]
  );

beforeEach(async () => {
  for (const t of ['workspaces', 'workspace_members', 'folders', 'pages', 'page_updates', 'tasks', 'shares', 'comments']) await db.execute(`DELETE FROM ${t}`);
  await add('workspaces', { id: 'home', kind: 'personal' });
  await add('workspaces', { id: 'team', kind: 'team' });
  await add('folders', { id: 'f-home', workspace_id: 'home' });
  await add('folders', { id: 'f-team', workspace_id: 'team' });
});

describe('moving a page', () => {
  const place = async () => db.get('SELECT workspace_id, folder_id FROM pages WHERE id = ?', ['p']);

  beforeEach(async () => {
    await add('pages', { id: 'p', workspace_id: 'team', folder_id: 'f-team' });
    await add('page_updates', { id: 'u', page_id: 'p', workspace_id: 'team' });
    await add('comments', { id: 'c', page_id: 'p', workspace_id: 'team' });
  });

  it('takes everything along to another workspace', async () => {
    await movePage('p', 'home', 'f-home');
    expect(await place()).toEqual({ workspace_id: 'home', folder_id: 'f-home' });
    expect(await db.getAll('SELECT workspace_id FROM page_updates UNION SELECT workspace_id FROM comments')).toEqual([{ workspace_id: 'home' }]);
  });

  it('leaves a page without a folder in its team', async () => {
    await movePage('p', 'team', null);
    expect(await place()).toEqual({ workspace_id: 'team', folder_id: null });
  });
});
