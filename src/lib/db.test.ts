import { beforeEach, describe, expect, it, vi } from 'vitest';

type Rows = Record<string, unknown>[];
type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...args: unknown[]): Rows; run(...args: unknown[]): void } };
const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (path: string) => Sqlite };

let sqlite: Sqlite;
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => ({
  PowerSyncTauriDatabase: class {
    init = async () => {};
    disconnectAndClear = async () => sqlite.exec('DELETE FROM ps_data__pages');
    execute = async (sql: string, args: unknown[] = []) => sqlite.prepare(sql).run(...args);
    getOptional = async (sql: string, args: unknown[] = []) => sqlite.prepare(sql).all(...args)[0] ?? null;
    writeTransaction = async (f: (tx: unknown) => Promise<void>) => f(this);
  }
}));

async function start() {
  vi.resetModules();
  const db = await import('./db');
  await db.initDb();
  expect(db.ftsAvailable).toBe(true);
  return db;
}
/** PowerSync replaces the whole row for every change from the server. */
const sync = (id: string, title: string) => sqlite.prepare('REPLACE INTO ps_data__pages VALUES (?, ?)').run(id, JSON.stringify({ title }));
/** What the indexer does once it has read a page. */
const index = (id: string, text: string) => {
  sqlite.prepare('UPDATE page_text SET body = ? WHERE id = ?').run(text, id);
  sqlite.prepare('UPDATE pages_fts SET plaintext = ? WHERE id = ?').run(text, id);
};
const find = (word: string) =>
  sqlite
    .prepare('SELECT id FROM pages_fts WHERE pages_fts MATCH ? ORDER BY id')
    .all(word)
    .map((r) => r.id);

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA recursive_triggers = ON; CREATE TABLE ps_data__pages (id TEXT PRIMARY KEY, data TEXT)');
});

describe('search index', () => {
  it('keeps the text of a page when its title changes on another device', async () => {
    await start();
    sync('p1', 'Angebot');
    index('p1', 'Wärmepumpe');
    sync('p1', 'Rechnung');
    expect(find('wärmepumpe')).toEqual(['p1']);
    expect(find('rechnung')).toEqual(['p1']);
    expect(find('angebot')).toEqual([]);
  });

  it('finds everything right after a restart', async () => {
    await start();
    sync('p1', 'Angebot');
    index('p1', 'Wärmepumpe');
    await start();
    expect(find('wärmepumpe')).toEqual(['p1']);
  });

  it('is rebuilt if it does not match the pages', async () => {
    sync('p1', 'Angebot');
    sync('p2', 'Rechnung');
    await start();
    expect(find('angebot OR rechnung')).toEqual(['p1', 'p2']);
    sqlite.exec('DELETE FROM pages_fts');
    await start();
    expect(find('angebot OR rechnung')).toEqual(['p1', 'p2']);
  });

  it('forgets deleted pages, and everything after signing out', async () => {
    const db = await start();
    sync('p1', 'Angebot');
    sync('p2', 'Rechnung');
    index('p2', 'Wärmepumpe');
    sqlite.exec("DELETE FROM ps_data__pages WHERE id = 'p1'");
    expect(find('angebot')).toEqual([]);
    await db.clearLocal();
    expect(find('wärmepumpe')).toEqual([]);
    expect(sqlite.prepare('SELECT * FROM page_text').all()).toEqual([]);
  });
});

describe('whenUpToDate', () => {
  it('waits for a sync after the given time', async () => {
    const { db, whenUpToDate } = await start();
    let changed = () => {};
    const currentStatus = { lastSyncedAt: new Date(1000) };
    const registerListener = (l: { statusChanged: () => void }) => ((changed = l.statusChanged), () => (changed = () => {}));
    Object.assign(db, { currentStatus, registerListener });
    const f = vi.fn();
    whenUpToDate(f, 2000);
    changed();
    expect(f).not.toHaveBeenCalled();
    currentStatus.lastSyncedAt = new Date(2500);
    changed();
    changed();
    expect(f).toHaveBeenCalledTimes(1);
  });
});
