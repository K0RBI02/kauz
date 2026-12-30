import { expect, it } from 'vitest';
import { AGENTS } from '../lib/agents';
import { tone } from './people';

it('keeps black for agents', () => {
  const agents = AGENTS.map((a) => tone(a.user_id).bg);
  const people = Array.from({ length: 500 }, (_, i) => tone('person-' + i).bg);
  for (const bg of agents) expect(bg).toMatch(/^url\(.*#1F1E1D$/);
  expect(new Set(agents).size).toBe(AGENTS.length);
  expect(people.join()).not.toContain('#1F1E1D');
});
