import { describe, expect, it, vi } from 'vitest';

vi.mock('./sync', () => ({ supabase: {} }));
const { joinLink, readJoin } = await import('./company');

const token = 'a1b2c3d4'.repeat(8);

describe('invitation link', () => {
  it('is found on its own and inside a message', () => {
    expect(readJoin(joinLink(token))).toBe(token);
    expect(readJoin(`Hallo Sabine,\nhier: kauz://join/${token}\nViele Grüße`)).toBe(token);
    expect(readJoin(`kauz:///join/${token.toUpperCase()}`)).toBe(token);
  });
  it('is refused if something is missing or too much', () => {
    expect(readJoin(`kauz://join/${token.slice(1)}`)).toBeNull();
    expect(readJoin(`kauz://join/${token}f`)).toBeNull();
    expect(readJoin(token)).toBeNull();
    expect(readJoin(`https://example.com/join/${token}`)).toBeNull();
  });
});
