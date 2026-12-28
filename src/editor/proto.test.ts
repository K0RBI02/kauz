import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { docSchema } from './docSchema';
import { buildDocJSON, type LineInfo } from './proto';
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
