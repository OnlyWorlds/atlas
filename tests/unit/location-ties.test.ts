/** The standard's page on ties to a Location, by its own fixture (schema-dist dist.174). */
import { describe, expect, it } from 'vitest';
import { atHome, homesOf, locationTies, tiePairs } from '../../src/core/location-ties';
import { worldNowOf } from '../../src/core/world-now';
import type { Element } from '../../src/core/types';
import raw from '../fixtures/location-ties.fixture.json';

type Pair = [string, string | null];
interface Want { character?: string; home?: string | null; institution?: string; homes?: string[]; location?: string; held_by?: Pair[]; staff?: Pair[]; at_home?: string[] }
const fixture = raw as unknown as { cases: Array<{ name: string; world: unknown; elements: Element[]; want: Want[] }> };
const set = (list: readonly unknown[]): string[] => [...new Set(list.map((x) => JSON.stringify(x)))].sort();

describe('location-ties, the standard\'s cases', () => {
  it('holds them all', () => { expect(fixture.cases.length).toBe(79); });
  for (const c of fixture.cases) {
    it(c.name, () => {
      const ties = locationTies(c.elements, worldNowOf(c.world));
      for (const w of c.want) {
        if (w.character !== undefined) expect(homesOf(ties, w.character, 'character')).toEqual(w.home === null ? [] : [w.home]);
        else if (w.institution !== undefined) expect(set(homesOf(ties, w.institution, 'institution'))).toEqual(set(w.homes!));
        else {
          expect(set(tiePairs(ties, 'holding', w.location!))).toEqual(set(w.held_by!));
          expect(set(tiePairs(ties, 'staff', w.location!))).toEqual(set(w.staff!));
          expect(set(atHome(ties, w.location!))).toEqual(set(w.at_home!));
        }
      }
    });
  }
});
