import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
vi.mock('../lib/features', () => ({ hasTeamExtras: async () => false }));
import { db } from '../lib/db';
import { fromBase64 } from '../lib/pages';
import { add, clear } from '../test/rows';
import { docSchema } from './docSchema';
import { addSpoken, buildDocJSON, namesIn, type LineInfo } from './proto';
import { tasksOf } from './taskSync';

const task = (text: string, assignee: string | null): LineInfo => ({
  id: text,
  kind: 'task',
  done: false,
  assignee,
  t: null,
  text,
  content: [{ type: 'text', text }]
});

describe('working out minutes as a document', () => {
  const members = [{ user_id: 'anna', name: 'Anna Berg', email: 'anna@x.de' }];
  const lines = [task('Anrufen', 'anna'), task('Aufbauen', 'gast:Max'), task('Lesen', 'alle'), task('Bitte @Anna prüfen', 'anna'), task('Offen', null)];
  const doc = docSchema().nodeFromJSON(buildDocJSON(lines, members));
  const items = doc.child(1);

  it('keeps who has to do a task', () => {
    const found: [string, string | null][] = [];
    items.forEach((item) => void found.push([item.textContent, item.attrs.who]));
    expect(found).toEqual([
      ['Anrufen', 'anna'],
      ['@Max Aufbauen', null],
      ['@alle Lesen', null],
      ['Bitte @Anna prüfen', 'anna'],
      ['Offen', null]
    ]);
  });

  it('does not give anyone the same task twice', () => {
    expect(tasksOf(doc)).toEqual([]);
  });
});

describe('dictation for minutes that are not open any more', () => {
  const lines = async () => {
    const doc = new Y.Doc();
    for (const r of await db.getAll<{ data: string }>('SELECT data FROM page_updates')) Y.applyUpdate(doc, fromBase64(r.data));
    return doc
      .getXmlFragment('default')
      .toArray()
      .map((line) => line.toString());
  };

  it('adds a line for each sentence', async () => {
    await add('pages', { id: 'p', workspace_id: 'w' });
    await addSpoken('p', 'anna', 'Der Zaun kommt am Montag. Herr Huber kümmert sich um den Beton.');
    await addSpoken('p', 'anna', 'Die Rechnung kommt später.');
    const line = (text: string) => expect.stringMatching(new RegExp(`^<line done="false" id="\\w{16}" kind="note" t="\\S+">${text}</line>$`));
    expect(await lines()).toEqual([line('Der Zaun kommt am Montag.'), line('Herr Huber kümmert sich um den Beton.'), line('Die Rechnung kommt später.')]);
  });

  it('reads decisions and tasks', async () => {
    await clear();
    await add('pages', { id: 'p', workspace_id: 'w' });
    await addSpoken('p', 'anna', 'Beschluss. Der Zaun wird grün. Aufgabe Farbe bestellen.');
    expect((await lines()).map((l) => l.replace(/^.*kind="(\w+)".*?>(.*)<.*$/, '$1:$2'))).toEqual(['decision:Der Zaun wird grün.', 'task:Farbe bestellen.']);
  });

  it('keeps dates and abbreviations together', async () => {
    await clear();
    await add('pages', { id: 'p', workspace_id: 'w' });
    await addSpoken('p', 'anna', 'Der Zaun kommt am 3. Mai. Dr. Huber bringt z. B. Beton und z.B. Kies. Das kostet 12,50. Der Rest 1.200. Fertig!');
    expect((await lines()).map((l) => l.replace(/<.*?>/g, ''))).toEqual([
      'Der Zaun kommt am 3. Mai.',
      'Dr. Huber bringt z. B. Beton und z.B. Kies.',
      'Das kostet 12,50.',
      'Der Rest 1.200.',
      'Fertig!'
    ]);
  });
});

describe('names in the minutes', () => {
  const people = [
    { user_id: 'korbi', name: 'Korbi', email: '' },
    { user_id: 'gast:Max', name: 'Max', email: '' }
  ];
  const found = (text: string) => namesIn(text, people).map((n) => [text.slice(n.from, n.to), n.who.user_id]);
  it('knows the people of the meeting', () => {
    expect(found('Test @Korbi und @max, dann @alle')).toEqual([
      ['@Korbi', 'korbi'],
      ['@max', 'gast:Max'],
      ['@alle', 'alle']
    ]);
  });
  it('leaves others and addresses alone', () => {
    expect(found('@karl fragt info@korbi.de und @Korbinian')).toEqual([]);
  });
});
