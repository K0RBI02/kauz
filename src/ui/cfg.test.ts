import { expect, it } from 'vitest';
import { shareBase } from './cfg';

it('builds the address for public links, or none', () => {
  expect(shareBase('https://example.org')).toBe('https://example.org/s/');
  expect(shareBase(' https://example.org/ ')).toBe('https://example.org/s/');
  expect(shareBase('')).toBe('');
  expect(shareBase(undefined)).toBe('');
});
