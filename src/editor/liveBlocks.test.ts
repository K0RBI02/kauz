import { describe, expect, it } from 'vitest';
import { framesOf } from './liveBlocks';

describe('frames around blocks', () => {
  it('draws one frame per block with everybody in it', () => {
    expect(
      framesOf([
        { pos: 40, name: 'Ben', color: 'b' },
        { pos: 7, name: 'Anna', color: 'a' },
        { pos: 40, name: 'Lena', color: 'l' },
        { pos: 40, name: 'Ben', color: 'b' },
        { pos: null, name: 'Tom', color: 't' }
      ])
    ).toEqual([
      { pos: 7, names: ['Anna'], color: 'a' },
      { pos: 40, names: ['Ben', 'Lena'], color: 'b' }
    ]);
  });
});
