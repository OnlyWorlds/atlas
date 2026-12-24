/**
 * Which held element a record of an import belongs to, and where its links go (src/import/reconcile.ts).
 * A paste of several chats speaks of one person many times, and of people the world already holds: none of
 * it may take a link away from them, put a link to nothing into them, or guess between two of one name.
 */
import { describe, expect, it } from 'vitest';
import { addTo } from '../../src/import/add-to';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import type { ImportPlan, ReconcileOptions } from '../../src/import/types';
import type { Element, ElementType } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const el = (n: number, type: ElementType, name: string, rest: Record<string, unknown> = {}): Element =>
  ({ id: id(n), type, name, ...rest }) as unknown as Element;
const NOWHERE = '11111111-1111-4111-8111-111111111111';

function run(existing: Element[], payload: unknown, opts: ReconcileOptions = {}): ImportPlan {
  let n = 900;
  return reconcile(parsePayload(payload), existing, { onConflict: 'add', genId: () => id(n++), ...opts });
}
/** What the adds of a plan make of the held elements, one after the other, as the write does. */
function after(existing: Element[], plan: ImportPlan): Record<string, Record<string, unknown>> {
  const now = new Map(existing.map(e => [e.id, e]));
  for (const a of plan.adds) now.set(a.id, { ...now.get(a.id)!, ...addTo(now.get(a.id)!, a.incoming).patch } as Element);
  return Object.fromEntries([...now.values()].map(e => [e.name, e as unknown as Record<string, unknown>]));
}
const made = (plan: ImportPlan, name: string) => plan.creates.find(c => c.data.name === name)!.data;

/** Six chats in one file: one person six times, and a friend who is already there. */
const SIX = { Character: [
  { name: 'Anselm', background: 'Miller' },
  { name: 'Bette', friends: ['Anselm'] },
  { name: 'Anselm', motivations: 'The mill' },
  { name: 'anselm', depiction: 'tall', physicality: 'Tall' },
  { name: 'Anselm', friends: ['Bette'] },
  { name: 'Anselm', birth_date: 312 },
  { name: 'Anselm', background: 'Baker' },
  { name: 'Cass', friends: ['Anselm'] },
] };

describe('the same person several times in one import', () => {
  const world = [el(1, 'character', 'Anselm'), el(2, 'character', 'Bette', { friends: [id(1)] })];

  it('added: all of it goes to the one who is there, and nobody else of that name is made', () => {
    const plan = run(world, SIX);
    expect(plan.creates.map(c => c.data.name)).toEqual(['Cass']);
    expect(plan.report).toMatchObject({ created: 1, added: 1, unchanged: 1 });
    expect(after(world, plan).Anselm).toMatchObject({ background: 'Miller', motivations: 'The mill', physicality: 'Tall', friends: [id(2)], birth_date: 312 });
  });

  it('a link by that name keeps naming the one who is there, from a held friend and from a new one', () => {
    const plan = run(world, SIX);
    expect(after(world, plan).Bette.friends).toEqual([id(1)]);
    expect(made(plan, 'Cass').friends).toEqual([id(1)]);
  });

  it('Keep mine: none is made either, and one held element is one', () => {
    const plan = run(world, SIX, { onConflict: 'skip' });
    expect(plan.creates.map(c => c.data.name)).toEqual(['Cass']);
    expect(plan.report.skipped).toBe(2);
    expect(made(plan, 'Cass').friends).toEqual([id(1)]);
  });

  it('Overwrite: the first overwrites, a later one is new, and the links stay with the first', () => {
    const plan = run(world, { Character: [{ name: 'Anselm' }, { name: 'Bette', friends: ['Anselm'] }, { name: 'Anselm' }] }, { onConflict: 'overwrite' });
    expect(plan.creates.map(c => c.data.name)).toEqual(['Anselm']);
    expect(plan.updates.find(u => u.id === id(2))!.patch.friends).toEqual([id(1)]);
  });

  it('a later one with an id of its own is somebody else; one with the id the first came by is not', () => {
    const plan = run(world, { Character: [
      { id: id(50), name: 'Anselm' }, { id: id(51), name: 'Anselm', background: 'Another' }, { id: id(50), name: 'Anselm', background: 'Miller' },
      { name: 'Cass', friends: ['Anselm', id(50), id(51)] },
    ] });
    expect(plan.creates.map(c => c.data.id)).toEqual([id(51), id(900)]);
    expect(after(world, plan).Anselm.background).toBe('Miller');
    expect(made(plan, 'Cass').friends).toEqual([id(1), id(51)]);
  });

  it('a Marker or a Pin is a point, not a person: the first of a name goes to the one here, the later ones are new', () => {
    const points = () => [1, 2, 3, 4].map(x => ({ name: 'corner', x, y: x, map: 'North' }));
    const north = el(20, 'map', 'North');
    for (const [bucket, type] of [['Marker', 'marker'], ['Pin', 'pin']] as const) {
      const here = [north, el(1, type, 'corner', { map_id: id(20) })];
      for (const onConflict of ['add', 'skip', 'overwrite'] as const) {
        const plan = run(here, { [bucket]: points() }, { onConflict });
        expect(plan.creates.map(c => c.data.x)).toEqual([2, 3, 4]);
        expect([...plan.outcomes.values()][0].id).toBe(id(1));
      }
      expect(after(here, run(here, { [bucket]: points() })).corner).toMatchObject({ x: 1, y: 1 });
      // Two here of that name: which one is meant cannot be told, so nothing is added, and it is said.
      const two = run([...here, el(2, type, 'corner', { map_id: id(20) })], { [bucket]: points() });
      expect([two.creates, two.adds]).toEqual([[], []]);
      expect(two.report.unsure).toEqual([{ type, name: 'corner', here: 2 }]);
    }
  });

  it('a point of that name in another Zone or on another Map is another point, for Overwrite too', () => {
    const corner = (n: number, k: number, zone: number) => el(n, 'marker', `corner ${k}`, { zone_id: id(zone), x: k, y: k });
    const world = [el(10, 'zone', 'North Moor'), el(11, 'zone', 'East Moor'), el(20, 'map', 'North'), el(21, 'map', 'East'),
      ...[1, 2, 3].map(k => corner(k, k, 10)), el(4, 'pin', 'Mill', { map_id: id(20), x: 5 })];
    const south = { Zone: [{ name: 'South Moor' }], Marker: [1, 2, 3].map(k => ({ name: `corner ${k}`, zone: 'South Moor', x: k * 10, y: k * 10 })) };
    for (const onConflict of ['add', 'skip', 'overwrite'] as const) {
      const plan = run(world, { ...south, Pin: [{ name: 'Mill', map: 'East', x: 9, y: 9 }, { name: 'Mill', x: 3 }] }, { onConflict });
      expect(plan.creates.filter(c => c.type !== 'zone').map(c => c.data.x)).toEqual([10, 20, 30, 9, 3]);
      expect([plan.adds, plan.updates, plan.skips]).toEqual([[], [], []]);
    }
    // The same paste once more finds what it made, also a point that lies nowhere or on a Map nobody has.
    const paste = { ...south, Pin: [{ name: 'Mill', x: 3 }, { name: 'Gate', map: 'Harbour', x: 4 }] };
    const first = run(world, paste);
    const second = run([...world, ...first.creates.map(c => ({ type: c.type, ...c.data }) as unknown as Element)], paste);
    expect(second.report).toMatchObject({ created: 0, added: 0, unchanged: 6 });
    // The same Zone, by name or by id, wherever the import says it: the one that is here.
    for (const zone of ['north moor', id(10).toUpperCase()]) {
      const plan = run(world, { Marker: [{ name: 'corner 2', zone, z: 7 }], Zone: [{ name: 'North Moor' }] });
      expect(plan.adds.map(a => a.id)).toEqual([id(2)]);
      expect(plan.creates).toEqual([]);
    }
    // Two of one name, each in a Zone of its own: the Zone decides.
    const both = run([...world, el(5, 'marker', 'corner 1', { zone_id: id(11) })], { Marker: [{ name: 'corner 1', zone: 'East Moor', x: 8 }] });
    expect(both.adds.map(a => a.id)).toEqual([id(5)]);
    expect(both.report.unsure).toEqual([]);
  });

  it('a name that stands on several records is counted, into a new world too; no name is no name', () => {
    expect(run(world, SIX).report.ambiguousNames).toEqual([{ type: 'character', name: 'Anselm', times: 6 }]);
    expect(run([], SIX).report.ambiguousNames).toEqual([{ type: 'character', name: 'Anselm', times: 6 }]);
    // Points share names as a matter of course.
    expect(run([], { Pin: [{ x: 1 }, { x: 2 }], Marker: [{ name: 'corner' }, { name: 'corner' }] }).report.ambiguousNames).toEqual([]);
  });
});

describe('one id on two records', () => {
  it('a held id whose name another record does not share: links to it keep naming the held one, in either order', () => {
    const world = [el(1, 'character', 'Anselm'), el(2, 'character', 'Bette')];
    const held = { id: id(1), name: 'Anselm' };
    const other = { id: id(1), name: 'Anselm the Elder' };
    for (const pair of [[held, other], [other, held]]) {
      const plan = run(world, { Character: [...pair, { id: id(2), name: 'Bette', friends: [id(1)] }] });
      expect(plan.creates.map(c => c.data.name)).toEqual(['Anselm the Elder']);
      expect(after(world, plan).Bette.friends).toEqual([id(1)]);
    }
  });

  it('a held id carried only by somebody of another name: links to it mean that one', () => {
    const plan = run([el(1, 'character', 'Anselm')], { Character: [{ id: id(1), name: 'Dirk' }, { name: 'Cass', friends: [id(1)] }] });
    expect(made(plan, 'Cass').friends).toEqual([made(plan, 'Dirk').id]);
  });

  it('two new ones: links go to the first, which keeps the id', () => {
    const plan = run([], { Character: [{ id: id(5), name: 'First' }, { id: id(5), name: 'Second' }, { name: 'Third', friends: [id(5)] }] });
    expect(made(plan, 'First').id).toBe(id(5));
    expect(made(plan, 'Third').friends).toEqual([id(5)]);
  });
});

describe('a link by id to nothing', () => {
  const world = [el(1, 'character', 'Anselm', { friends: [id(2)] }), el(2, 'character', 'Bette')];
  const paste = { Character: [{ name: 'Anselm', friends: [NOWHERE, 'Bette'], birthplace: NOWHERE, motivations: 'x' }] };

  it('is not added to an element that is there, and is named with the dropped links', () => {
    const plan = run(world, paste);
    expect(after(world, plan).Anselm).toEqual({ ...world[0], motivations: 'x' });
    expect(plan.report.droppedLinks).toEqual([
      { type: 'character', element: 'Anselm', field: 'birthplace', value: NOWHERE, why: 'id' },
      { type: 'character', element: 'Anselm', field: 'friends', value: NOWHERE, why: 'id' },
    ]);
  });

  it('does not overwrite one either: the field keeps what it has', () => {
    const plan = run(world, { Character: [{ name: 'Anselm', friends: [NOWHERE], birthplace: NOWHERE }, { name: 'Bette', friends: ['Anselm', NOWHERE] }] }, { onConflict: 'overwrite' });
    expect(plan.updates.map(u => u.patch)).toEqual([{ name: 'Anselm' }, { name: 'Bette', friends: [id(1)] }]);
    expect(plan.report.droppedLinks).toHaveLength(3);
  });

  it('Keep mine does not count it as something new', () => {
    expect(run(world, { Character: [{ name: 'Anselm', friends: [NOWHERE] }] }, { onConflict: 'skip' }).report).toMatchObject({ skipped: 1, skippedNew: 0, droppedLinks: [] });
  });

  it('one that mine already holds stays, unsaid', () => {
    const mine = [el(1, 'character', 'Anselm', { friends: [NOWHERE] })];
    for (const onConflict of ['add', 'overwrite'] as const) {
      const plan = run(mine, { Character: [{ name: 'Anselm', friends: [NOWHERE] }] }, { onConflict });
      expect(plan.report.droppedLinks).toEqual([]);
      if (onConflict === 'overwrite') expect(plan.updates[0].patch.friends).toEqual([NOWHERE]);
    }
  });

  it('nor does it take one by id to an element of another type; a field of any type takes any', () => {
    const oste = el(10, 'location', 'Oste');
    const paste = { Character: [{ name: 'Anselm', friends: [id(10), 'Bette'], birthplace: id(2) }], Location: [{ id: id(50), name: 'Lund' }], Event: [{ name: 'War', characters: [id(50)] }] };
    for (const onConflict of ['add', 'overwrite'] as const) {
      const plan = run([...world, oste, el(30, 'event', 'War')], paste, { onConflict });
      expect(plan.report.droppedLinks).toEqual([
        { type: 'character', element: 'Anselm', field: 'birthplace', value: id(2), why: 'type', is: 'character', named: 'Bette' },
        { type: 'character', element: 'Anselm', field: 'friends', value: id(10), why: 'type', is: 'location', named: 'Oste' },
        { type: 'event', element: 'War', field: 'characters', value: id(50), why: 'type', is: 'location', named: 'Lund' },
      ]);
      expect(plan.updates.find(u => u.id === id(1))?.patch).toEqual(onConflict === 'overwrite' ? { name: 'Anselm', friends: [id(2)] } : undefined);
      expect(plan.adds).toEqual([]);
    }
    const pin = run([el(3, 'pin', 'Mill', { map_id: id(20) }), el(20, 'map', 'North'), oste], { Pin: [{ name: 'Mill', map: 'North', element_id: id(10) }] });
    expect(pin.adds[0].incoming).toMatchObject({ element_id: id(10), element_type: 'location' });
  });

  it('one link that stays out is counted once, however many records say it', () => {
    const six = Array.from({ length: 6 }, () => ({ name: 'Anselm', friends: ['Nobody', NOWHERE] }));
    expect(run(world, { Character: six }).report.droppedLinks).toHaveLength(2);
    expect(run([], { Character: [{ name: 'Cass', friends: ['Nobody'] }, { name: 'Dirk', friends: ['Nobody'] }] }).report.droppedLinks).toHaveLength(2);
  });

  it('a new element keeps its link by id as written, as before', () => {
    const plan = run(world, { Character: [{ name: 'Cass', friends: [NOWHERE] }] });
    expect(made(plan, 'Cass').friends).toEqual([NOWHERE]);
    expect(plan.report.droppedLinks).toEqual([]);
  });
});

describe('two of one name in the world', () => {
  const father = el(1, 'character', 'Rook', { background: 'the miller' });
  const son = el(2, 'character', 'Rook', { background: 'his son' });
  const proposed = el(3, 'character', 'Rook', { x_review_proposed: { by: id(8), at: '2026-12-01' } });
  const bette = el(4, 'character', 'Bette');

  it('a settled one before a proposed one, wherever it stands', () => {
    for (const world of [[father, proposed], [proposed, father]]) {
      const plan = run(world, { Character: [{ name: 'Rook', motivations: 'The mill' }, { name: 'Cass', friends: ['Rook'] }] });
      expect(plan.adds.map(a => a.id)).toEqual([id(1)]);
      expect(made(plan, 'Cass').friends).toEqual([id(1)]);
      expect(plan.report.unsure).toEqual([]);
    }
  });

  it('two settled ones: nothing goes into either, none is made, and it is said', () => {
    const world = [father, son, proposed, bette];
    for (const onConflict of ['add', 'overwrite'] as const) {
      const plan = run(world, { Character: [{ name: 'Rook', motivations: 'The mill' }, { id: id(60), name: 'rook' }] }, { onConflict });
      expect([plan.creates, plan.adds, plan.updates]).toEqual([[], [], []]);
      expect(plan.report.unsure).toEqual([{ type: 'character', name: 'Rook', here: 2 }]);
    }
    expect(run(world, { Character: [{ name: 'Rook', motivations: 'x' }] }, { onConflict: 'skip' }).report).toMatchObject({ created: 0, skipped: 1, skippedNew: 0, unsure: [] });
  });

  it('an id decides', () => {
    const plan = run([father, son], { Character: [{ id: id(1), name: 'Rook', motivations: 'The mill' }] });
    expect(plan.adds.map(a => a.id)).toEqual([id(1)]);
    expect(plan.report.unsure).toEqual([]);
  });

  it('a record matched by its id settles whom a link by its name means, wherever it stands', () => {
    for (const Character of [
      [{ id: id(1), name: 'Rook' }, { name: 'Cass', friends: ['Rook'] }, { name: 'Bette', friends: ['rook'] }],
      [{ name: 'Bette', friends: ['rook'] }, { name: 'Cass', friends: ['Rook'] }, { id: id(1).toUpperCase(), name: 'Rook' }],
    ]) {
      const world = [father, son, bette];
      const plan = run(world, { Character });
      expect(made(plan, 'Cass').friends).toEqual([id(1)]);
      expect(after(world, plan).Bette.friends).toEqual([id(1)]);
      expect(plan.report).toMatchObject({ unsure: [], droppedLinks: [] });
    }
    // One by its id and another with none: which of them the link means cannot be told.
    const mixed = run([father, son, bette], { Character: [{ id: id(1), name: 'Rook' }, { name: 'Rook' }, { name: 'Bette', friends: ['Rook'] }] });
    expect(mixed.report.droppedLinks).toMatchObject([{ element: 'Bette', why: 'twins' }]);
    // Both by their ids: the name settles nothing.
    const both = run([father, son, bette], { Character: [{ id: id(1), name: 'Rook' }, { id: id(2), name: 'Rook' }, { name: 'Bette', friends: ['Rook'] }] });
    expect(both.report.droppedLinks).toMatchObject([{ element: 'Bette', why: 'twins' }]);
  });

  it('it settles no other record: the same paste brought in twice does not write the second of two into the first', () => {
    const paste = { Character: [{ id: id(60), name: 'Cass', background: 'The elder' }, { name: 'Cass', motivations: 'The younger wants the mill' }] };
    const first = run([], paste);
    const world = first.creates.map(c => ({ type: c.type, ...c.data }) as unknown as Element);
    const second = run(world, paste);
    expect([second.creates, second.adds]).toEqual([[], []]);
    expect(second.report.unsure).toEqual([{ type: 'character', name: 'Cass', here: 2 }]);
  });

  it('a text of one who is there gets no address of one of the two', () => {
    const plan = run([father, son, bette], { Character: [{ id: id(60), name: 'Rook' }, { name: 'Bette', background: `Met [Rook](ow://character/${id(60)}).` }] });
    expect(plan.adds[0].incoming.background).toBe(`Met [Rook](ow://character/${id(60)}).`);
  });

  it('a link by that name is not written into one who is there, and is named with the dropped links', () => {
    const world = [father, son, bette];
    const plan = run(world, { Character: [{ name: 'Bette', friends: ['Rook'], motivations: 'x' }] });
    expect(after(world, plan).Bette).toEqual({ ...bette, motivations: 'x' });
    expect(plan.report.droppedLinks).toEqual([{ type: 'character', element: 'Bette', field: 'friends', value: 'Rook', why: 'twins' }]);
    // Nor by the id the import gave its own record of that name.
    const byId = run(world, { Character: [{ id: id(60), name: 'Rook' }, { name: 'Bette', friends: [id(60)] }] });
    expect(byId.adds).toEqual([]);
    expect(byId.report.droppedLinks).toMatchObject([{ element: 'Bette', why: 'twins' }]);
  });

  it('a friend who already names one of the two is told nothing', () => {
    const plan = run([father, son, { ...bette, friends: [id(1)] } as Element], { Character: [{ name: 'Bette', friends: ['Rook'] }] });
    expect(plan.report).toMatchObject({ added: 0, unchanged: 1, droppedLinks: [] });
  });
});
