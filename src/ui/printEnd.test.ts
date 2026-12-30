import { expect, it, vi } from 'vitest';

vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { standOf } from './printEnd';

it('tells when the page was changed last', () => {
  const at = new Date(2026, 11, 30, 16, 3).toISOString();
  expect(standOf(at)).toBe('Stand 30.12.2026, 16:03 Uhr');
  expect(standOf(null)).toBe('');
});
