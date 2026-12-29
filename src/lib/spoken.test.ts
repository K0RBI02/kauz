import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { heardPerson, readSpoken } from './spoken';

const p = (name: string) => ({ user_id: name.toLowerCase(), name, email: '' });
const people = [p('Korbi'), p('Ali'), p('Sabine Huber'), p('Tom')];

describe('names in dictation', () => {
  it('finds names that were written down differently', () => {
    for (const heard of ['Korbi', 'cobi', 'corby', 'kombi']) expect(heardPerson(people, heard)?.user_id).toBe('korbi');
    expect(heardPerson(people, 'Sabiene')?.user_id).toBe('sabine huber');
    expect(heardPerson(people, 'alle')?.user_id).toBe('alle');
  });
  it('does not guess', () => {
    for (const heard of ['Edgar', 'morgen', 'Alu', 'Tim']) expect(heardPerson(people, heard)).toBeUndefined();
    expect(heardPerson([p('Hanna'), p('Janna')], 'Danna')).toBeUndefined();
  });
});

describe('spoken commands', () => {
  const read = (s: string) => {
    const l = readSpoken(s, people);
    return [l.kind, l.assignee, l.text];
  };
  it('reads decisions', () => {
    expect(read('Beschluss der Zaun kommt am Montag')).toEqual(['decision', null, 'Der Zaun kommt am Montag']);
    expect(read('! der Zeile')).toEqual(['decision', null, 'Der Zeile']);
    expect(read('Ausrufezeichen')).toEqual(['decision', null, '']);
  });
  it('reads tasks', () => {
    expect(read('Aufgabe für Corby: Angebot holen')).toEqual(['task', 'korbi', 'Angebot holen']);
    expect(read('Aufgabe für morgen Angebot holen')).toEqual(['task', null, 'Für morgen Angebot holen']);
    expect(read('Aufgabe Beton bestellen')).toEqual(['task', null, 'Beton bestellen']);
    expect(read('@cobi')).toEqual(['task', 'korbi', '']);
    expect(read('at Tom ruft den Kunden an')).toEqual(['task', 'tom', 'Ruft den Kunden an']);
    expect(read('zunächst einmal@kombi bitte einmal kurz schauen')).toEqual(['task', 'korbi', 'Zunächst einmal @Korbi bitte einmal kurz schauen']);
  });
  it('leaves normal sentences alone', () => {
    for (const s of ['Der Beschluss gilt', 'Beschlussvorlage fehlt', 'Beschluss vom Montag ist umgesetzt', 'Aufgabenliste durchgehen', 'Mail an @Edgar', 'Atmen nicht vergessen'])
      expect(read(s)).toEqual(['note', null, s]);
  });
});
