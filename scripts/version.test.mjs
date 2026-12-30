import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { installerVersion } from './version.mjs';

describe('version', () => {
  it('VERSION has four parts', () => {
    expect(() => installerVersion(readFileSync('VERSION', 'utf8').trim())).not.toThrow();
  });
  it('every version is higher than the one before for the installers', () => {
    const n = ['0.2.7.0', '0.2.7.1', '0.2.7.10', '0.2.12.0', '0.3.0.0', '1.0.0.1'].map(installerVersion);
    expect(n).toEqual(['0.2.700', '0.2.701', '0.2.710', '0.2.1200', '0.3.0', '1.0.1']);
  });
  it('refuses anything else', () => {
    for (const v of ['0.2.701', '0.2.7.100', 'v0.2.7.1', '']) expect(() => installerVersion(v)).toThrow();
  });
});
