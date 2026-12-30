import { expect, it, vi } from 'vitest';

vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { whoIsIn } from './presence';

it('tells who has a page open from who was there a moment ago', () => {
  expect(whoIsIn(['Anna Berger'], true)).toBe('Anna ist gerade drin');
  expect(whoIsIn(['Claude'], false)).toBe('Claude war gerade drin');
  expect(whoIsIn(['Anna Berger', 'Bert', 'Claude'], true)).toBe('Anna, Bert und Claude sind gerade drin');
  expect(whoIsIn([], false)).toBe('');
});
