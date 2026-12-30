import { expect, it } from 'vitest';
import { tone } from './people';

it('keeps black for agents', () => {
  const agent = tone('c1a0de00-0000-4000-8000-000000000001').bg;
  const people = Array.from({ length: 500 }, (_, i) => tone('person-' + i).bg);
  expect(agent).toMatch(/#1F1E1D$/);
  expect(people.join()).not.toContain('#1F1E1D');
});
