import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { personName, withAccounts } from './protoPeople';

describe('people invited to a meeting by address', () => {
  const people = [{ user_id: 'u1', name: 'Max Huber', email: 'Max@X.de' }];
  it('become their account once it is there', () => {
    expect(withAccounts(['anna', 'mail:max@x.de', 'gast:Tom'], [])).toEqual(['anna', 'mail:max@x.de', 'gast:Tom']);
    expect(withAccounts(['anna', 'mail:max@x.de', 'gast:Tom'], people)).toEqual(['anna', 'u1', 'gast:Tom']);
    expect(withAccounts(['u1', 'mail:max@x.de'], people)).toEqual(['u1']);
  });
  it('have a short name until then', () => {
    expect(personName('mail:max@x.de', [], 'anna')).toBe('max');
  });
});
