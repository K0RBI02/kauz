import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

const mock = vi.hoisted(() => ({
  rejects: [] as unknown[],
  updates: [] as unknown[],
  saved: [] as { title: string; data: Uint8Array }[],
  dismissed: [] as unknown[]
}));
vi.mock('./db', () => ({
  db: {
    getAll: async (sql: string) => (sql.includes('FROM rejects') ? mock.rejects : mock.updates),
    execute: async (_sql: string, args: unknown[]) => mock.dismissed.push(...args)
  }
}));
vi.mock('./pages', async (original) => {
  let title = '';
  return {
    ...(await original<typeof import('./pages')>()),
    createPage: async (_ws: string, _user: string, _kind: string, opts: { title: string }) => ((title = opts.title), 'new'),
    saveUpdate: async (_id: string, _ws: string, _user: string, data: Uint8Array) => mock.saved.push({ title, data })
  };
});

import { toBase64 } from './pages';
import { reason, rescuePage } from './rejects';

beforeEach(() => {
  mock.saved = [];
  mock.dismissed = [];
});

describe('changes the server refused', () => {
  it('saves the whole text as a page of its own, also what was written afterwards', async () => {
    const doc = new Y.Doc();
    const updates: string[] = [];
    doc.on('update', (u: Uint8Array) => updates.push(toBase64(u)));
    for (const word of ['Angebot ', 'für ', 'Müller ', 'GmbH']) doc.getText('t').insert(doc.getText('t').length, word);
    mock.rejects = [
      { data: JSON.stringify({ data: updates[1] }), snapshot: JSON.stringify([updates[0]]), title: 'Angebot', kind: 'doc' },
      { data: JSON.stringify({ data: updates[2] }), snapshot: null, title: 'Angebot', kind: 'doc' }
    ];
    mock.updates = [{ data: updates[3] }];

    expect(await rescuePage('page', { userId: 'anna', workspaceId: 'home' })).toEqual({ id: 'new', kind: 'doc' });
    const copy = new Y.Doc();
    Y.applyUpdate(copy, mock.saved[0].data);
    expect(mock.saved[0].title).toBe('Angebot (meine Fassung)');
    expect(copy.getText('t').toString()).toBe('Angebot für Müller GmbH');
    expect(mock.dismissed).toEqual(['page']);
  });

  it('says why', () => {
    expect(reason({ status: 409, message: 'violates foreign key constraint' })).toBe('Die Seite gibt es nicht mehr.');
    expect(reason({ status: 403, message: 'row-level security' })).toBe('Du darfst dort nicht mehr schreiben.');
    expect(reason({ status: 400, message: '{"message":"value too long"}' })).toBe('Antwort vom Server: value too long');
    expect(reason({ status: 400, message: '' })).toBe('Antwort vom Server: 400');
  });
});
