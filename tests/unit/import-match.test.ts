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
    const points = (rest: Record<string, unknown> = {}) => [1, 2, 3, 4].map(x => ({ name: 'corner', x, y: x, ...rest }));
    for (const [bucket, type] of [['Marker', 'marker'], ['Pin', 'pin']] as const) {
      const here = [el(1, type, 'corner')];
      for (const onConflict of ['add', 'skip', 'overwrite'] as const) {
        const plan = run(here, { [bucket]: points() }, { onConflict });
        expect(plan.creates.map(c => c.data.x)).toEqual([2, 3, 4]);
        expect([...plan.outcomes.values()][0].id).toBe(id(1));
      }
      expect(after(here, run(here, { [bucket]: points() })).corner).toMatchObject({ x: 1, y: 1 });
      // Two here of that name: which one is meant cannot be told, so nothing is added, and it is said.
      const two = run([...here, el(2, type, 'corner')], { [bucket]: points() });
      expect([two.creates, two.adds]).toEqual([[], []]);
      expect(two.report.unsure).toEqual([{ type, name: 'corner', here: 2 }]);
    }
  });

  it('a name that stands on several records is counted, into a new world too; no name is no name', () => {
    expect(run(world, SIX).report.ambiguousNames).toEqual([{ type: 'character', name: 'Anselm', times: 6 }]);
    expect(run([], SIX).report.ambiguousNames).toEqual([{ type: 'character', name: 'Anselm', times: 6 }]);
    expect(run([], { Pin: [{ x: 1 }, { x: 2 }] }).report.ambiguousNames).toEqual([]);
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
