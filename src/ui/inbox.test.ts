import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { findMention, TYPED_MENTION } from './mention';

describe('mentions', () => {
  const person = (name: string) => ({ user_id: name, name, email: name + '@x.de' });

  it('are found while typing, also with accents and hyphens', () => {
    const people = [person('Annabell Roth'), person('Anna-Lena Berg'), person('Anna Berg'), person('René Kurz')];
    const typed = (text: string) => findMention(people, TYPED_MENTION.exec(text)?.[1] ?? '')?.name;
    expect(typed('Angebot @René ')).toBe('René Kurz');
    expect(typed('@Anna-Lena ')).toBe('Anna-Lena Berg');
    expect(typed('@Anna ')).toBe('Anna Berg');
    expect(TYPED_MENTION.test('mail@anna.de ')).toBe(false);
  });
});
