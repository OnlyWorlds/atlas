/** The ties to a Location as the element pages show them (`tieSection`, element-detail-refs.ts). */
import { beforeEach, describe, expect, it } from 'vitest';
import { patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';
import { HERE_SHOWN, renderLocatedHere, renderReferencedBy } from '../../src/middle/element-detail-refs';

const mk = (id: string, type: string, name: string, extra: Record<string, unknown> = {}) => ({ id, type, name, ...extra }) as unknown as Element;
const mill = mk('mill', 'location', 'The Mill'), cottage = mk('cot', 'location', 'Mill Cottage'), hall = mk('hall', 'location', 'The Guildhall');
const mara = mk('mara', 'character', 'Mara', { location: 'mill' }), tam = mk('tam', 'character', 'Tam'), guild = mk('guild', 'institution', 'The Guild');
const tie = (id: string, supertype: string, extra: Record<string, unknown>) => mk(id, 'relation', '', { supertype, ...extra });
const show = (elements: Element[], time_current?: number) => {
  patchSlice('data', { elements });
  patchSlice('active', { worldId: 'w', meta: { name: 'W', time_current } } as never);
};
/** Each section of a page's top: its head, and each group with its chips. */
const read = (el: Element) => [...(renderLocatedHere(el)?.querySelectorAll<HTMLElement>('.atlas-detail-section') ?? [])].map((s) => [
  s.dataset.section, ...[...s.querySelectorAll('.atlas-field')].map((g) => `${g.querySelector('.atlas-field-label')!.textContent}: ${[...g.querySelectorAll('.atlas-link-chip > span:last-child')].map((c) => c.textContent).join(', ')}`)]);

beforeEach(() => { patchSlice('active', null); });

describe('the ties to a Location on the pages of both ends', () => {
  const world = [mill, cottage, hall, mara, tam, guild,
    tie('r1', 'Home', { actor: 'mara', locations: ['cot'] }), tie('r2', 'Holding', { subtype: 'Owner', institutions: ['guild'], locations: ['mill'] }),
    tie('r3', 'Staff', { subtype: 'Caretaker', actor: 'tam', locations: ['mill'] }), tie('r4', 'home', { institutions: ['guild'], locations: ['hall'] }),
    tie('r5', 'Staff', { actor: 'mara', locations: ['mill'] }), tie('r6', 'Stafff', { subtype: 'Miller', actor: 'tam', locations: ['cot'] })];

  it('names the other end under the tie\'s word, beside Located here, though no Relation has a name', () => {
    show(world);
    expect(read(mill)).toEqual([['Located here', 'Characters: Mara'], ['Home, holders and staff', 'Owner: The Guild', 'Caretaker: Tam', 'Works here: Mara']]);
    expect(read(hall)).toEqual([['Home, holders and staff', 'At home here: The Guild']]);
    expect(read(guild)).toEqual([['Home and Locations', 'Home: The Guildhall', 'Owner of: The Mill']]);
    expect(read(mara)).toEqual([['Home and Locations', 'Home: Mill Cottage', 'Works at: The Mill']]);
  });

  it('a word nobody knows is no tie, and the Relation stays among what links here', () => {
    show(world);
    expect(read(cottage)).toEqual([['Home, holders and staff', 'At home here: Mara']]);
    expect(renderReferencedBy(cottage, { above: true })!.textContent).toContain('Relations');
  });

  it('one word in two writings is one group, and its text is text', () => {
    show([mill, tam, guild, tie('a', 'Holding', { subtype: '<b>Tenant</b>', actor: 'tam', locations: ['mill'] }), tie('b', 'Holding', { subtype: '<B>tenant</B>', institutions: ['guild'], locations: ['mill'] })]);
    expect(read(mill)).toEqual([['Home, holders and staff', '<b>Tenant</b>: Tam, The Guild']]);
    expect(renderLocatedHere(mill)!.querySelector('b')).toBeNull();
  });

  it('what is over at the world\'s now is left out, and a now of 0 is none', () => {
    const past = tie('p', 'Holding', { subtype: 'Owner', actor: 'tam', locations: ['mill'], start_date: 1, end_date: 5 }), next = tie('n', 'Holding', { subtype: 'Owner', institutions: ['guild'], locations: ['mill'], start_date: 5 });
    show([mill, tam, guild, past, next], 4); expect(read(mill)).toEqual([['Home, holders and staff', 'Owner: Tam']]);
    show([mill, tam, guild, past, next], 5); expect(read(mill)).toEqual([['Home, holders and staff', 'Owner: The Guild']]);
    show([mill, tam, guild, past, next], 0); expect(read(mill)).toEqual([['Home, holders and staff', 'Owner: The Guild']]);
  });

  it('says nothing of an end this world does not hold, of a hidden tie, or on another type\'s page', () => {
    show([mill, tam, tie('g', 'Holding', { actor: 'gone', locations: ['mill'] }), tie('h', 'Staff', { actor: 'tam', locations: ['mill'], hidden: true })]);
    expect(renderLocatedHere(mill)).toBeNull(); expect(renderLocatedHere(tam)).toBeNull();
    const sword = mk('s', 'object', 'Sword'); show([mill, sword, tie('o', 'Holding', { actor: 's', locations: ['mill'] })]); expect(renderLocatedHere(sword)).toBeNull();
  });

  it('two Homes no date tells apart: none is shown, and the Character\'s page says which and what to write', () => {
    const two = (a: Record<string, unknown>, b: Record<string, unknown>) => [cottage, hall, mara, tie('a', 'Home', { actor: 'mara', locations: ['cot'], ...a }), tie('b', 'Home', { actor: 'mara', locations: ['hall'], ...b })];
    for (const [a, b] of [[{}, {}], [{ start_date: 3 }, {}], [{ start_date: 3 }, { start_date: 3 }]]) {
      show(two(a, b)); expect(read(mara)).toEqual([['Home and Locations', 'Home: ']]); expect(renderLocatedHere(cottage)).toBeNull(); expect(renderLocatedHere(hall)).toBeNull();
      const said = renderLocatedHere(mara)!.textContent!; expect(said).toContain('More than one Home is written (Mill Cottage, The Guildhall)'); expect(said).toContain('is a Holding'); expect(said).not.toMatch(/Locations0/);
    }
    show(two({ start_date: 3 }, { start_date: 4 })); expect(read(mara)).toEqual([['Home and Locations', 'Home: The Guildhall']]); expect(renderLocatedHere(mara)!.textContent).not.toContain('More than one');
    show([cottage, mara, tie('a', 'Home', { actor: 'mara', locations: ['cot'] }), tie('g', 'Home', { actor: 'mara', locations: ['gone'] })]); expect(renderLocatedHere(mara)).toBeNull();
  });

  it('a town\'s many at home come behind a press', () => {
    const people = Array.from({ length: HERE_SHOWN + 5 }, (_, i) => mk(`c${i}`, 'character', `Person ${i}`));
    show([mill, ...people, ...people.map((p, i) => tie(`t${i}`, 'Home', { actor: p.id, locations: ['mill'] }))]);
    const top = renderLocatedHere(mill)!; expect(top.querySelectorAll('.atlas-link-chip')).toHaveLength(HERE_SHOWN); expect(top.querySelector('.atlas-refs-more')!.textContent).toBe('Show 5 more');
  });
});
