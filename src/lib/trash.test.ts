import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ schema: 14 }));
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
vi.mock('./features', () => ({ serverSchema: async () => server.schema }));
import { getCfg, setCfg } from '../ui/cfg';
import { db } from './db';
import { emptyOldTrash, emptyTrash, setAutoTrash } from './trash';
import { add, clear } from '../test/rows';

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const left = async () => (await db.getAll<{ id: string }>('SELECT id FROM pages ORDER BY id')).map((p) => p.id);
const page = (id: string, ws: string, trash_at: string | null) => add('pages', { id, workspace_id: ws, trash_at });

beforeEach(async () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  server.schema = 14;
  await clear();
  for (const [ws, role] of [
    ['home', 'owner'],
    ['team', 'owner'],
    ['guest', 'viewer']
  ]) {
    await add('workspaces', { id: ws, auto_trash: 1 });
    await add('workspace_members', { id: 'm-' + ws, workspace_id: ws, user_id: 'anna', role });
  }
});

describe('emptying the trash after 30 days', () => {
  it('follows the setting of the workspace', async () => {
    await page('a', 'home', ago(31));
    await page('b', 'team', ago(31));
    await page('c', 'home', ago(29));
    await page('d', 'home', null);
    await setAutoTrash('team', false);
    await emptyOldTrash('anna');
    expect(await left()).toEqual(['b', 'c', 'd']);
  });

  it('reads times from the server like those from this device', async () => {
    const at = new Date(Date.now() - 30 * 864e5 + 60_000).toISOString();
    await page('device', 'home', at);
    await page('server', 'home', at.replace('T', ' '));
    await emptyOldTrash('anna');
    expect(await left()).toEqual(['device', 'server']);
  });

  it('leaves teams alone where this person may only read', async () => {
    await page('a', 'guest', ago(40));
    await emptyOldTrash('anna');
    await emptyTrash('anna');
    expect(await left()).toEqual(['a']);
  });

  it('takes over from a device where it was switched off', async () => {
    setCfg({ autoTrash: false });
    await page('a', 'home', ago(40));
    await emptyOldTrash('anna');
    expect(await left()).toEqual(['a']);
    expect(getCfg().autoTrash).toBe(true);
    expect(await db.getAll('SELECT id FROM workspaces WHERE auto_trash = 0 ORDER BY id')).toEqual([{ id: 'home' }, { id: 'team' }]);
  });

  it('stays a setting of the device with an older server', async () => {
    server.schema = 0;
    await db.execute('UPDATE workspaces SET auto_trash = NULL');
    await page('a', 'home', ago(40));
    await setAutoTrash('home', false);
    await emptyOldTrash('anna');
    expect(await left()).toEqual(['a']);
    await setAutoTrash('home', true);
    await emptyOldTrash('anna');
    expect(await left()).toEqual([]);
  });
});
