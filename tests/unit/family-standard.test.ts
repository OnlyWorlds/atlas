/**
 * The standard's `family` page (schema-dist serial 172, `profiles/family.fixture.json`): 24 small worlds, and
 * for each Character in them the parents, spouses, children and siblings. Held against what the family tree
 * shows (`familyView`), not against the SDK's answer under it, so a tie dropped on the way to the page is red.
 */
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/family.fixture.json';
import { familyView, kinRelation, type FamilyView } from '../../src/core/family';
import type { Element } from '../../src/core/types';

interface Want { character: string; parents: string[]; unnamed_parents: number; spouses: string[]; children: string[]; siblings: { whole: string[]; half: string[]; untold: string[] } }
const cases = fixture.cases as unknown as { name: string; elements: Element[]; want: Want[]; beyond?: unknown }[];

const set = (ids: readonly (string | null)[]): string[] => [...new Set(ids.filter((x): x is string => x !== null))].sort();

function shown(v: FamilyView, character: string): Want {
  const rest = (half: boolean): string[] => set(v.rest.filter(g => g.label.startsWith('Half') === half).flatMap(g => g.cards.map(c => c.id)));
  return {
    character,
    parents: set(v.parents.map(p => p.id)),
    unnamed_parents: v.parents.filter(p => p.id === null).length,
    spouses: set(v.unions.filter(u => u.married).map(u => u.partner.id)),
    children: set(v.unions.flatMap(u => u.children.map(c => c.id))),
    siblings: { whole: set(v.full.map(c => c.id)), half: rest(true), untold: rest(false) },
  };
}
const sorted = (w: Want): Want => ({
  ...w, parents: set(w.parents), spouses: set(w.spouses), children: set(w.children),
  siblings: { whole: set(w.siblings.whole), half: set(w.siblings.half), untold: set(w.siblings.untold) },
});

describe("the standard's families, as the tree shows them", () => {
  it('has every case', () => { expect([cases.length, cases.flatMap(c => c.want).length]).toEqual([24, 88]); });

  for (const c of cases.filter(x => !x.beyond)) {
    it(c.name, () => { for (const w of c.want) expect(shown(familyView(c.elements, w.character), w.character)).toEqual(sorted(w)); });
  }

  // The page leaves a hidden or a proposed tie out unless the reader asked for it. Atlas is the keeper's own
  // copy and asks: it shows them, each with its word.
  for (const c of cases.filter(x => x.beyond)) {
    it(`${c.name}: here they are shown, and said to be that`, () => {
      const without = c.elements.filter(e => !(e as unknown as Record<string, unknown>).hidden && !(e as unknown as Record<string, unknown>).x_review_proposed);
      expect(without.length).toBeLessThan(c.elements.length);
      let marked = 0;
      for (const w of c.want) {
        expect(shown(familyView(without, w.character), w.character)).toEqual(sorted(w));
        const v = familyView(c.elements, w.character);
        const more = [...v.parents.filter(p => !w.parents.includes(p.id!)), ...v.unions.flatMap(u => u.children).filter(k => !w.children.includes(k.id!)), ...v.unions.filter(u => u.married && !w.spouses.includes(u.partner.id!)).map(u => ({ marks: u.tieMarks }))];
        for (const m of more) { expect(m.marks.length).toBeGreaterThan(0); marked++; }
      }
      expect(marked).toBeGreaterThan(0);
    });
  }

  it('a tie Atlas writes is one the page reads, from both ends', () => {
    const who = (id: string): Element => ({ type: 'character', id, name: id } as Element);
    const [ada, bo, cy] = ['ada', 'bo', 'cy'].map(who);
    const write = (kind: 'parent' | 'marriage' | 'child', me: Element, other: Element): Element => ({ type: 'relation', id: `${kind}-${me.id}`, ...kinRelation(kind, me, other) } as Element);
    const world = [ada, bo, cy, write('child', ada, cy), write('parent', cy, bo), write('marriage', bo, ada)];
    expect(shown(familyView(world, 'cy'), 'cy').parents).toEqual(['ada', 'bo']);
    expect(shown(familyView(world, 'ada'), 'ada')).toMatchObject({ spouses: ['bo'], children: ['cy'] });
    for (const r of world.slice(3) as unknown as Record<string, unknown>[]) expect([r.supertype, r.subtype === 'Marriage' ? r.actor : typeof r.actor]).toEqual(['Kinship', r.subtype === 'Marriage' ? undefined : 'string']);
  });
});
