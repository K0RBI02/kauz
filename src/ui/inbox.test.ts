import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { db } from '../lib/db';
import { inboxItems, TASKS_SQL, type InTask } from './inbox';
import { findMention, isMentioned, TYPED_MENTION } from './mention';
import { add, clear } from '../test/rows';

const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const inboxOf = async (user: string) => {
  const tasks = await db.getAll<InTask>(TASKS_SQL, [user, user, user, user]);
  return inboxItems([], tasks, [], () => {}, user).map((g) => [g.label, ...g.items.map((i) => i.text)]);
};

describe('tasks in the inbox', () => {
  beforeEach(async () => {
    await clear();
    await add('folders', { id: 'f', workspace_id: 'w', name: 'Angebote' });
    await add('pages', { id: 'p', workspace_id: 'w', folder_id: 'f', title: 'Müller', kind: 'doc' });
    await add('workspace_members', { id: 'm1', workspace_id: 'w', user_id: 'anna', role: 'owner' });
    await add('workspace_members', { id: 'm2', workspace_id: 'w', user_id: 'bert', role: 'viewer' });
  });
  const assign = (id: string, by: string, to: string, due: string | null) =>
    add('tasks', { id, page_id: 'p', workspace_id: 'w', text: id, done: 0, created_by: by, assignee_id: to, due });

  it('come up right away if someone else set a later date', async () => {
    await assign('von Bert', 'bert', 'anna', inDays(9));
    await assign('eigene', 'anna', 'anna', inDays(9));
    await assign('morgen', 'bert', 'anna', inDays(1));
    expect(await inboxOf('anna')).toEqual([
      ['Heute und morgen', 'morgen'],
      ['Neu für dich', 'von Bert']
    ]);
  });

  it('name the folder of their page', async () => {
    await assign('t', 'anna', 'anna', inDays(0));
    const [task] = await db.getAll<InTask>(TASKS_SQL, ['anna', 'anna', 'anna', 'anna']);
    expect(inboxItems([], [task], [], () => {}, 'anna')[0].items[0].meta).toBe('Müller · Angebote');
  });

  it('can only be ticked by people who may edit the page', async () => {
    await assign('t', 'anna', 'bert', inDays(0));
    const [task] = await db.getAll<InTask>(TASKS_SQL, ['bert', 'bert', 'bert', 'bert']);
    expect(inboxItems([], [task], [], () => {}, 'bert')[0].items[0].done).toBeUndefined();
  });
});

describe('mentions', () => {
  const person = (name: string) => ({ user_id: name, name, email: name + '@x.de' });

  it('reach people whose name starts with an umlaut', () => {
    expect(isMentioned('Schau mal @Özgür bitte', 'Özgür Kaya')).toBe(true);
    expect(isMentioned('@ärzte', 'Ärzte Team')).toBe(true);
    expect(isMentioned('@Alle bitte lesen', 'Anna')).toBe(true);
  });

  it('do not reach people whose name is only a part of it', () => {
    expect(isMentioned('@Annalena', 'Anna Berg')).toBe(false);
    expect(isMentioned('@Anna-Lena', 'Anna Berg')).toBe(false);
    expect(isMentioned('info@anna.de', 'Anna Berg')).toBe(false);
    expect(isMentioned('@Anna, bitte', 'Anna Berg')).toBe(true);
  });

  it('are found while typing, also with accents and hyphens', () => {
    const people = [person('Annabell Roth'), person('Anna-Lena Berg'), person('Anna Berg'), person('René Kurz')];
    const typed = (text: string) => findMention(people, TYPED_MENTION.exec(text)?.[1] ?? '')?.name;
    expect(typed('Angebot @René ')).toBe('René Kurz');
    expect(typed('@Anna-Lena ')).toBe('Anna-Lena Berg');
    expect(typed('@Anna ')).toBe('Anna Berg');
    expect(TYPED_MENTION.test('mail@anna.de ')).toBe(false);
  });
});

it('the inbox has one row per page, which can be ticked off', () => {
  const ticked: string[] = [];
  const n = { page_id: 'p', kind: 'doc' as const, title: 'Angebot', agent: 'c1a0de00-0000-4000-8000-000000000001', person: 'Ali', edits: ['1', '2'], at: new Date().toISOString() };
  const [group] = inboxItems([], [], [], () => {}, 'me', { news: [n], tick: (x) => ticked.push(...x.edits) });
  expect(group.items).toHaveLength(1);
  expect(`${group.items[0].lead} ${group.items[0].text}`).toBe('Claude hat „Angebot“ geändert');
  expect(group.items[0].meta).toMatch(/^für Ali · 2 Änderungen/);
  group.items[0].done!();
  expect(ticked).toEqual(['1', '2']);
});
