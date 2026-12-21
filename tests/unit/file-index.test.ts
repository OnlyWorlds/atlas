/**
 * The file index keeps the names it holds beside it (`src/store/file-index.ts`):
 * after any run of sets, deletes and a clear, `holding` says what a walk of the
 * index would, and it stays one lookup however many elements there are.
 */
import { describe, expect, it } from 'vitest';
import { foldName } from '@onlyworlds/sdk/folder';
import { FileIndex, type NamedFile } from '../../src/store/file-index';
import type { ElementType } from '../../src/core/types';
import type { LayoutDir } from '../../src/core/constants';

const TYPES: ElementType[] = ['character', 'map'];
const LAYOUTS: LayoutDir[] = ['elements', 'spatial'];
const NAMES = ['Bob--0000aaa1.json', 'bob--0000AAA1.json', 'zo\u00eb--1.json', 'ZOE\u0308--1.json', 'ann--2.json'];

/** The question as a walk of the index answers it. */
function walked(index: FileIndex<NamedFile>, type: ElementType, layout: LayoutDir, name: string): string[] {
  return [...index].filter(([, e]) => e.type === type && e.layout === layout && foldName(e.filename) === foldName(name)).map(([id]) => id).sort();
}

describe('FileIndex', () => {
  it('answers who holds a name as a walk of the index does, through every change', () => {
    const index = new FileIndex<NamedFile>();
    let seed = 7;
    const pick = <T>(xs: readonly T[]): T => { seed = (seed * 16807) % 2147483647; return xs[seed % xs.length]; };
    let held = 0;
    let shared = 0;
    for (let step = 0; step < 3000; step++) {
      const id = `id-${pick([0, 1, 2, 3, 4, 5, 6, 7])}`;
      if (step === 1500) index.clear();
      else if (pick([0, 1, 2, 3]) === 0) index.delete(id);
      else index.set(id, { type: pick(TYPES), layout: pick(LAYOUTS), filename: pick(NAMES) });
      const [type, layout, name] = [pick(TYPES), pick(LAYOUTS), pick(NAMES)];
      const got = [...index.holding(type, layout, name)].sort();
      expect(got).toEqual(walked(index, type, layout, name));
      if (got.length) held++;
      if (got.length > 1) shared++;
    }
    // The run met names held and names held twice, or it proved nothing.
    expect(held).toBeGreaterThan(100);
    expect(shared).toBeGreaterThan(20);
  });

  it('a renamed file lets its old name go', () => {
    const index = new FileIndex<NamedFile>();
    index.set('a', { type: 'character', layout: 'elements', filename: 'old--1.json' });
    index.set('a', { type: 'character', layout: 'elements', filename: 'new--1.json' });
    expect([...index.holding('character', 'elements', 'old--1.json')]).toEqual([]);
    expect([...index.holding('character', 'elements', 'NEW--1.json')]).toEqual(['a']);
  });
});
