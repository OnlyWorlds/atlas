/**
 * The conflict review's words for a contested strand (the contract's S9; the code gate's C8): the row is
 * named "How the world began", and each side by every element its mark names (1.144.0).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';
import { metaFieldWord, strandStoryWord } from '../../src/ui/conflict-review-modal';

afterEach(() => patchSlice('data', { elements: [] } as never));

describe('the strand in the conflict review', () => {
  it('names the key in words, and leaves any other key as it is', () => {
    expect(metaFieldWord('x_strand')).toBe('How the world began');
    expect(metaFieldWord('x_names')).toBe("The world's words for the types");
    expect(metaFieldWord('x_other')).toBe('x_other');
    expect(metaFieldWord('time_current')).toBe('The now');
    expect(metaFieldWord('length_unit')).toBe('The length unit');
  });

  it('names each side by its story: one this copy holds, one it does not, and none', () => {
    patchSlice('data', { elements: [{ id: 'n1', type: 'narrative', name: ' The Long Road ' } as unknown as Element] } as never);
    expect(strandStoryWord({ narrative: 'n1', event: null, location: null })).toBe('The Long Road');
    expect(strandStoryWord({ narrative: 'n9', event: null, location: null })).toBe('a story not in this copy');
    expect(strandStoryWord(undefined)).toBe('nothing yet');
    expect(strandStoryWord('n1')).toBe("something Atlas can't read");
  });

  it('one opener, two devices: whoever only one side names is seen', () => {
    patchSlice('data', { elements: [
      { id: 'n1', type: 'narrative', name: 'The salt winter' }, { id: 'c1', type: 'character', name: 'Mara' }, { id: 'l1', type: 'location', name: 'Grey Harbour' },
    ] as unknown as Element[] } as never);
    expect(strandStoryWord({ narrative: 'n1', character: 'c1', location: null })).toBe('The salt winter, Mara');
    expect(strandStoryWord({ narrative: 'n1', character: null, location: 'l1' })).toBe('The salt winter, Grey Harbour');
    expect(strandStoryWord({ character: 'c9', location: null })).toBe('a Character not in this copy');
    expect(strandStoryWord({ event: 'e9', character: null, location: 'l1' })).toBe('an Event not in this copy, Grey Harbour');
  });
});
