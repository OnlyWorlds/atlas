/** The standard's page on ties to a Location, by its own fixture (schema-dist dist.174). */
import { describe, expect, it } from 'vitest';
import { locationTies } from '@onlyworlds/sdk';
import { homesUnsettled } from '../../src/core/location-ties';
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
      const ties = locationTies(c.world as object, c.elements), pairs = (l: ReadonlyArray<{ id: string; word: string | null }>): Pair[] => l.map((p) => [p.id, p.word]);
      for (const w of c.want) {
        if (w.character !== undefined) { expect(ties.homeOf(w.character)).toBe(w.home); if (w.home !== null) expect(homesUnsettled(ties, w.character)).toEqual([]); }
        else if (w.institution !== undefined) expect(set(ties.basesOf(w.institution))).toEqual(set(w.homes!));
        else {
          expect(set(pairs(ties.holdersOf(w.location!)))).toEqual(set(w.held_by!));
          expect(set(pairs(ties.staffOf(w.location!)))).toEqual(set(w.staff!));
          expect(set(ties.atHome(w.location!))).toEqual(set(w.at_home!));
        }
      }
    });
  }
});
