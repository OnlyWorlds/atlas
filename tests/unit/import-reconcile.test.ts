/**
 * Import reconcile core (DESIGN_IMPORT.md "Architecture" + conventions #81-85).
 *
 * Pure: feeds parsePayload output + existing elements into reconcile, asserts on
 * the returned ImportPlan. No FolderStore, no network. Deterministic ids via an
 * injected genId.
 *
 * Covers: keep-ids passthrough, name resolution (import + existing), unresolved
 * drops, id/name matching → skip vs overwrite, insert+mint, multi-link handling,
 * spatial bare→disk rename + numeric coercion, world-block mapping, mergeMultiLinks.
 */

import { describe, it, expect } from 'vitest';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { saidLines } from '../../src/middle/import-review';
import type { Element, ElementType } from '../../src/core/types';

const U = {
  kid: '068e5012-d77c-799d-8000-95548fbae78d',
  loc: '068e5110-a410-7cbb-8000-5168e2a14b51',
  map: '068e5012-d77c-799d-8000-0000000000a1',
  pin: '068e5012-d77c-799d-8000-0000000000b2',
  obj1: '068e5012-d77c-799d-8000-0000000000c3',
  obj2: '068e5012-d77c-799d-8000-0000000000d4',
};

function existingEl(o: { id: string; type: ElementType; name: string } & Partial<Element>): Element {
  return { local_updated_at: '2026-01-01T00:00:00.000Z', ...o } as Element;
}

function genIdFactory() {
  let n = 0;
  return () => `gen-${++n}`;
}

describe('reconcile — keep-ids (full-world export shape)', () => {
  it('inserts records verbatim, preserving uuid ids and uuid relations', () => {
    const parsed = parsePayload({
      World: { api_key: 'x', name: 'W' },
      Character: [{ id: U.kid, name: 'The Kid', birthplace: U.loc, objects: [U.obj1, U.obj2] }],
      Location: [{ id: U.loc, name: 'Nacogdoches' }],
      Object: [{ id: U.obj1, name: 'Rifle' }, { id: U.obj2, name: 'Knife' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });

    expect(plan.report.created).toBe(4);
    const kid = plan.creates.find(c => c.data.name === 'The Kid')!;
    expect(kid.data.id).toBe(U.kid);
    expect(kid.data.birthplace).toBe(U.loc);
    expect(kid.data.objects).toEqual([U.obj1, U.obj2]);
  });
});

describe('reconcile — resolve-names (AI-parsed loose shape)', () => {
  it('resolves name relations against other imported elements', () => {
    const parsed = parsePayload({
      Character: [{ name: 'Frodo', birthplace: 'The Shire' }],
      Location: [{ name: 'The Shire' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });

    const shire = plan.creates.find(c => c.data.name === 'The Shire')!;
    const frodo = plan.creates.find(c => c.data.name === 'Frodo')!;
    expect(frodo.data.birthplace).toBe(shire.data.id);
    expect(plan.report.droppedLinks).toEqual([]);
  });

  it('resolves name relations against existing world elements (case-insensitive)', () => {
    const existing = [existingEl({ id: U.loc, type: 'location', name: 'Rivendell' })];
    const parsed = parsePayload({ Character: [{ name: 'Elrond', birthplace: 'rivendell ' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });

    expect(plan.creates[0].data.birthplace).toBe(U.loc);
  });

  it('mints a fresh id for a second record sharing a raw uuid in the same batch', () => {
    // Two Objects with the SAME incoming uuid but different names. Without the
    // in-batch guard both resolve to that uuid and the second create silently
    // clobbers the first when the plan is applied (one file, two writes).
    const parsed = parsePayload({
      Object: [
        { id: U.obj1, name: 'Rifle' },
        { id: U.obj1, name: 'Knife' },
      ],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });

    expect(plan.report.created).toBe(2);
    const ids = plan.creates.map(c => c.data.id);
    expect(new Set(ids).size).toBe(2); // distinct — collision broken
    expect(plan.creates.find(c => c.data.name === 'Rifle')!.data.id).toBe(U.obj1); // first keeps it
    expect(plan.creates.find(c => c.data.name === 'Knife')!.data.id).toBe('gen-1'); // second minted
  });

  it('drops unresolvable name relations and reports them', () => {
    const parsed = parsePayload({ Character: [{ name: 'Aragorn', birthplace: 'Nowhere' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });

    expect(plan.creates[0].data.birthplace).toBeUndefined();
    expect(plan.report.droppedLinks).toEqual([
      { type: 'character', element: 'Aragorn', field: 'birthplace', value: 'Nowhere' },
    ]);
  });

  it('resolves self-referential relations (friends → other imported characters)', () => {
    const parsed = parsePayload({
      Character: [
        { name: 'Sam', friends: ['Frodo'] },
        { name: 'Frodo', friends: ['Sam'] },
      ],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const sam = plan.creates.find(c => c.data.name === 'Sam')!;
    const frodo = plan.creates.find(c => c.data.name === 'Frodo')!;
    expect(sam.data.friends).toEqual([frodo.data.id]);
    expect(frodo.data.friends).toEqual([sam.data.id]);
  });

  it('keeps uuid items and resolves name items within the same multi-link, filtering blanks', () => {
    const existing = [existingEl({ id: U.obj1, type: 'object', name: 'Sting' })];
    const parsed = parsePayload({
      Object: [{ id: U.obj2, name: 'Phial' }],
      Character: [{ name: 'Bilbo', objects: [U.obj2, 'Sting', '', 'Ghost'] }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const bilbo = plan.creates.find(c => c.data.name === 'Bilbo')!;
    expect(bilbo.data.objects).toEqual([U.obj2, U.obj1]); // Phial(uuid) + Sting(existing); '' skipped, Ghost dropped
    expect(plan.report.droppedLinks).toEqual([
      { type: 'character', element: 'Bilbo', field: 'objects', value: 'Ghost' },
    ]);
  });
});

describe('reconcile — a held id under another name', () => {
  const thea = existingEl({ id: U.kid, type: 'character', name: 'Thea' });
  const plan = (data: Record<string, unknown[]>, held = [thea], opts = {}) => reconcile(parsePayload(data), held, { genId: genIdFactory(), ...opts });

  it('comes in as a new element, and the review says whose id it had and what to do', () => {
    const p = plan({ Character: [{ id: U.kid.toUpperCase(), name: 'Queen <b>Thea' }] });
    expect(p.creates.map(c => [c.data.name, c.data.id])).toEqual([['Queen <b>Thea', 'gen-1']]);
    expect(p.report.heldIds).toEqual([{ type: 'character', name: 'Queen <b>Thea', held: 'Thea', rename: true }]);
    expect(saidLines(p.report, 'add')).toEqual(['<bdi>Queen &lt;b&gt;Thea</bdi> has the id of your <bdi>Thea</bdi>, and comes in as a new element. If they are the same, rename <bdi>Thea</bdi> to <bdi>Queen &lt;b&gt;Thea</bdi> first, then load this again']);
  });

  it('the advice is left away where it would not hold: made by somebody else, or its own record is in the import too', () => {
    const line = (p: ReturnType<typeof plan>): string => saidLines(p.report, 'add')[0];
    const theirs = plan({ Character: [{ id: U.kid, name: 'Queen Thea' }] }, [thea], { mayChange: () => false });
    expect(line(theirs)).toBe('<bdi>Queen Thea</bdi> has the id of your <bdi>Thea</bdi>, and comes in as a new element');
    for (const both of [['Queen Thea', 'Thea'], ['Thea', 'Queen Thea']]) {
      const p = plan({ Character: both.map(name => ({ id: U.kid, name })) });
      expect(p.report.heldIds).toEqual([{ type: 'character', name: 'Queen Thea', held: 'Thea', rename: false }]);
    }
  });

  it('three records of one id and name are one line; a held name of blanks alone says nothing', () => {
    expect(plan({ Character: [1, 2, 3].map(() => ({ id: U.kid, name: 'Queen Thea' })) }).report.heldIds).toHaveLength(1);
    expect(plan({ Character: [{ id: U.kid, name: 'Queen Thea' }] }, [{ ...thea, name: '  ' } as Element]).report.heldIds).toEqual([]);
  });

  it('is not said where the name agrees, the kind differs, another of that name takes it, or the world is its own export', () => {
    const said = (...a: Parameters<typeof plan>): number => plan(...a).report.heldIds.length;
    expect(said({ Character: [{ id: U.kid, name: ' thea ' }] })).toBe(0);
    expect(said({ Location: [{ id: U.kid, name: 'Queen Thea' }] })).toBe(0);
    expect(said({ Character: [{ id: U.kid, name: 'Ann' }] }, [thea, existingEl({ id: U.loc, type: 'character', name: 'Ann' })])).toBe(0);
    expect(said({ Character: [{ id: U.kid, name: 'Queen Thea' }] }, [thea], { sameWorld: true })).toBe(0);
    expect(said({ Character: [{ id: U.loc, name: 'Queen Thea' }] })).toBe(0);
  });
});

describe('reconcile — one id given twice (folder format 0.3.30)', () => {
  const finalIds = (plan: ReturnType<typeof reconcile>) => plan.creates.map(c => [c.type, c.data.name, c.data.id]);
  const created = (plan: ReturnType<typeof reconcile>, name: string) => plan.creates.find(c => c.data.name === name)!.data;

  it('twice in one type: two elements, the first keeps the id, the second a new one, and the review counts it', () => {
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'Ann' }, { id: U.kid, name: 'Bob' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(finalIds(plan)).toEqual([['character', 'Ann', U.kid], ['character', 'Bob', 'gen-1']]);
    expect(plan.report.repeatedIds).toEqual([{ type: 'character', id: U.kid, name: 'Bob' }]);
  });

  it('under two types: no id reaches the folder under both, and the review counts it', () => {
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'Ann' }], Location: [{ id: U.kid.toUpperCase(), name: 'Bob' }, { id: U.kid, name: 'Cid' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const typesById = new Map<string, Set<string>>();
    for (const c of plan.creates) typesById.set(String(c.data.id), (typesById.get(String(c.data.id)) ?? new Set()).add(c.type));
    expect([...typesById.values()].every(s => s.size === 1)).toBe(true);
    expect(plan.creates).toHaveLength(3);
    expect(plan.report.repeatedIds.map(r => r.name)).toEqual(['Bob', 'Cid']);
  });

  it('each id once: nothing counted', () => {
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'Ann' }], Location: [{ id: U.loc, name: 'Bob' }] });
    expect(reconcile(parsed, [], { genId: genIdFactory() }).report.repeatedIds).toEqual([]);
  });

  it('a repeat that keeps its own id (the first went to a held element by name) is not counted', () => {
    const existing = [existingEl({ id: U.loc, type: 'character', name: 'Ann' })];
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'Ann' }, { id: U.kid, name: 'Bob' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.report.repeatedIds).toEqual([]);
  });
});

describe('reconcile — a held id under another type', () => {
  for (const onConflict of ['skip', 'overwrite'] as const) {
    for (const heldName of ['Ann', '']) {
      it(`a Location with a held Character's id (${heldName ? 'same name' : 'held unnamed'}, ${onConflict}) is a new element, the Character untouched`, () => {
        const existing = [existingEl({ id: U.kid, type: 'character', name: heldName, description: 'held' })];
        const parsed = parsePayload({ Location: [{ id: U.kid, name: 'Ann', description: 'a place' }] });
        const plan = reconcile(parsed, existing, { onConflict, genId: genIdFactory() });
        expect([plan.report.created, plan.report.updated, plan.report.skipped]).toEqual([1, 0, 0]);
        expect(plan.creates[0]).toMatchObject({ type: 'location', data: { name: 'Ann', description: 'a place' } });
        expect(plan.creates[0].data.id).toBe('gen-1');
      });
    }
  }

  it('a reference to the id still names the held Character, in a link and in prose, as before (no link moves onto the new element)', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Ann' })];
    const parsed = parsePayload({
      Location: [{ id: U.kid, name: 'Ann' }],
      Character: [{ name: 'Zed', friends: [U.kid], birthplace: U.kid, description: `[Ann](ow://character/${U.kid})` }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const zed = plan.creates.find(c => c.data.name === 'Zed')!.data;
    expect(zed.friends).toEqual([U.kid]);
    expect(zed.birthplace).toBe(U.kid);
    expect(zed.description).toBe(`[Ann](ow://character/${U.kid})`);
  });

  it('a reference spelled like the held id names the held element, never another record re-minted from that id in capitals', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Ann' })];
    const parsed = parsePayload({
      Location: [{ id: U.kid, name: 'Ann' }],
      Character: [{ id: U.kid.toUpperCase(), name: 'Bob' }, { name: 'Zed', friends: [U.kid], description: `[c](ow://character/${U.kid})` }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const zed = plan.creates.find(c => c.data.name === 'Zed')!.data;
    expect(zed.friends).toEqual([U.kid]);
    expect(zed.description).toBe(`[c](ow://character/${U.kid})`);
  });

  it('a reference in another spelling of a held id in capitals is re-spelled to it, as before', () => {
    const HELD = U.kid.toUpperCase();
    const existing = [existingEl({ id: HELD, type: 'character', name: 'Ann' })];
    const parsed = parsePayload({ Location: [{ id: U.kid, name: 'Ann' }], Character: [{ name: 'Zed', friends: [U.kid] }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.creates.find(c => c.data.name === 'Zed')!.data.friends).toEqual([HELD]);
  });

  it('a held element of another type under another name: the record gets a new id and the import\'s references follow it, as before', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Someone' })];
    const parsed = parsePayload({
      Location: [{ id: U.kid, name: 'Bay' }],
      Character: [{ name: 'Zed', birthplace: U.kid }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const bay = plan.creates.find(c => c.data.name === 'Bay')!.data.id;
    expect(bay).not.toBe(U.kid);
    expect(plan.creates.find(c => c.data.name === 'Zed')!.data.birthplace).toBe(bay);
  });
});

describe('reconcile — matching existing (merge into current world)', () => {
  it('skips a record matched by id under default onConflict', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'The Kid' })];
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'The Kid', description: 'updated' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });

    expect(plan.report.skipped).toBe(1);
    expect(plan.report.created).toBe(0);
    expect(plan.skips[0]).toEqual({ type: 'character', id: U.kid, name: 'The Kid' });
  });

  it('updates a record matched by id under overwrite', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'The Kid', description: 'old' })];
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'The Kid', description: 'new' }] });
    const plan = reconcile(parsed, existing, { onConflict: 'overwrite', genId: genIdFactory() });

    expect(plan.report.updated).toBe(1);
    expect(plan.updates[0].id).toBe(U.kid);
    expect(plan.updates[0].patch.description).toBe('new');
    expect(plan.updates[0].patch.id).toBeUndefined(); // patch never carries id
  });

  it('matches by normalized name+type when ids differ', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'The Kid' })];
    const parsed = parsePayload({ Character: [{ id: U.obj1, name: '  the kid ', description: 'x' }] });
    const overwrite = reconcile(parsed, existing, { onConflict: 'overwrite', genId: genIdFactory() });
    expect(overwrite.updates[0].id).toBe(U.kid); // target is the existing element, not the incoming id

    const skip = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(skip.report.skipped).toBe(1);
  });

  it('does not match by name when matchByName is false', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'The Kid' })];
    const parsed = parsePayload({ Character: [{ name: 'The Kid' }] });
    const plan = reconcile(parsed, existing, { matchByName: false, genId: genIdFactory() });
    expect(plan.report.created).toBe(1); // inserted as a new element
  });

  it('mints a fresh id for inserts without a valid uuid', () => {
    const parsed = parsePayload({ Character: [{ name: 'New Guy' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.creates[0].data.id).toBe('gen-1');
  });

  it('unions multi-link arrays on overwrite when mergeMultiLinks is set', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Hero', objects: [U.obj1] })];
    const parsed = parsePayload({ Object: [{ id: U.obj2, name: 'Phial' }], Character: [{ id: U.kid, name: 'Hero', objects: [U.obj2] }] });
    const plan = reconcile(parsed, existing, { onConflict: 'overwrite', mergeMultiLinks: true, genId: genIdFactory() });
    expect((plan.updates[0].patch.objects as string[]).sort()).toEqual([U.obj1, U.obj2].sort());
  });
});

describe('reconcile — invalid records', () => {
  it('skips records with no usable name and counts them', () => {
    const parsed = parsePayload({ Character: [{ name: '' }, { description: 'no name' }, { name: 'Real' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.report.invalidRecords).toBe(2);
    expect(plan.report.created).toBe(1);
  });
});

describe('reconcile — spatial (bare → disk shape + numeric coercion)', () => {
  it('renames bare map → map_id, keeps element_id, coerces stringified coords', () => {
    const parsed = parsePayload({
      Map: [{ id: U.map, name: 'Overworld' }],
      Character: [{ id: U.kid, name: 'The Kid' }],
      Pin: [{ id: U.pin, name: 'kid-pin', map: U.map, element_id: U.kid, element_type: 'character', x: '12', y: '34' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const pin = plan.creates.find(c => c.type === 'pin')!;
    expect(pin.data.map_id).toBe(U.map);
    expect(pin.data.map).toBeUndefined();
    expect(pin.data.element_id).toBe(U.kid);
    expect(pin.data.x).toBe(12);
    expect(pin.data.y).toBe(34);
  });
});

describe('reconcile — world block mapping (full-world)', () => {
  it('maps World fields, coerces time strings to numbers, drops api_key + id', () => {
    const parsed = parsePayload({
      World: {
        api_key: '0000000038',
        name: 'Blood Meridian',
        description: 'd',
        version: '0.30.00',
        image_url: 'http://img/x.png',
        time_basic_unit: 'Year',
        time_current: '5',
        time_range_min: '0',
        time_range_max: '100',
      },
      Character: [{ id: U.kid, name: 'The Kid' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const wm = plan.worldMeta!;
    expect(wm.name).toBe('Blood Meridian');
    expect(wm.image_url).toBe('http://img/x.png');
    expect(wm.time_current).toBe(5);
    expect(wm.time_range_max).toBe(100);
    expect('api_key' in wm).toBe(false);
    expect('id' in wm).toBe(false);
  });

  it('carries the world units, trimmed; blank ones stay absent (#149)', () => {
    const parsed = parsePayload({
      World: { name: 'Units', length_unit: ' cm ', mass_unit: 'stone', distance_unit: '  ' },
      Character: [{ id: U.kid, name: 'The Kid' }],
    });
    const wm = reconcile(parsed, [], { genId: genIdFactory() }).worldMeta!;
    expect(wm.length_unit).toBe('cm');
    expect(wm.mass_unit).toBe('stone');
    expect('distance_unit' in wm).toBe(false);
  });

  it('keeps time equivalents stored as whole numbers (keel ca181a3)', () => {
    const parsed = parsePayload({
      World: { name: 'Clock', time_format_names: ['Day', 'Week'], time_format_equivalents: [1, 7] },
      Character: [{ id: U.kid, name: 'The Kid' }],
    });
    const wm = reconcile(parsed, [], { genId: genIdFactory() }).worldMeta!;
    expect(wm.time_format_equivalents).toEqual([1, 7]);
  });

  it('omits worldMeta for loose payloads', () => {
    const parsed = parsePayload({ Character: [{ name: 'A' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.worldMeta).toBeUndefined();
  });
});

describe('reconcile — adversarial review regressions', () => {
  const LOC1 = '068e5012-d77c-799d-8000-000000000111';
  const INC = '068e5012-d77c-799d-8000-000000000222';

  it('remaps uuid refs to a discarded incoming id when matched by name (BLOCKER fix)', () => {
    const existing = [existingEl({ id: LOC1, type: 'location', name: 'Shire' })];
    const parsed = parsePayload({
      Location: [{ id: INC, name: 'Shire' }],
      Character: [{ name: 'Frodo', birthplace: INC }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const frodo = plan.creates.find(c => c.data.name === 'Frodo')!;
    expect(frodo.data.birthplace).toBe(LOC1); // remapped, not the discarded INC
    expect(plan.report.droppedLinks).toEqual([]);
  });

  it('dedups multi-link arrays on the resolve path', () => {
    const existing = [existingEl({ id: U.obj1, type: 'object', name: 'Sword' })];
    const parsed = parsePayload({ Character: [{ name: 'Knight', objects: ['Sword', 'Sword', U.obj1] }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.creates[0].data.objects).toEqual([U.obj1]);
  });

  it('dedups multi-link arrays on overwrite without mergeMultiLinks', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Hero' })];
    const parsed = parsePayload({ Object: [{ id: U.obj1, name: 'Sting' }], Character: [{ id: U.kid, name: 'Hero', objects: [U.obj1, U.obj1] }] });
    const plan = reconcile(parsed, existing, { onConflict: 'overwrite', genId: genIdFactory() });
    expect(plan.updates[0].patch.objects).toEqual([U.obj1]);
  });

  it('drops an empty-string World name (lets the caller default it)', () => {
    const parsed = parsePayload({ World: { name: '', description: 'd' }, Character: [{ name: 'A' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect('name' in (plan.worldMeta ?? {})).toBe(false);
    expect(plan.worldMeta!.description).toBe('d');
  });

  it("reads the site download's now under keel's spelling too (the whole World block, dist.50)", () => {
    const parsed = parsePayload({ World: { name: 'W', time_range_current: 453, time_range_min: 0, public_read: true, slug: 'w' }, Character: [{ name: 'A' }] });
    const wm = reconcile(parsed, [], { genId: genIdFactory() }).worldMeta as Record<string, unknown>;
    expect(wm.time_current).toBe(453);
    expect(wm.time_range_min).toBe(0);
    // A setting Atlas does not hold stays out of the folder.
    expect('public_read' in wm || 'slug' in wm || 'time_range_current' in wm).toBe(false);
    // The standard's spelling wins when both are there.
    const both = parsePayload({ World: { name: 'W', time_current: 7, time_range_current: 9 }, Character: [{ name: 'A' }] });
    expect(reconcile(both, [], { genId: genIdFactory() }).worldMeta!.time_current).toBe(7);
  });

  it("keeps the World's x_ keys verbatim (the names profile's x_names, §4.1)", () => {
    const x_names = { version: 1, types: { character: { one: 'Employee', many: 'Employees' } }, extra: [1] };
    const parsed = parsePayload({ World: { name: 'Work', x_names, x_other: 'kept', y_not: 'dropped' }, Character: [{ name: 'A' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const wm = plan.worldMeta as Record<string, unknown>;
    expect(wm.x_names).toEqual(x_names);
    expect(wm.x_other).toBe('kept');
    expect('y_not' in wm).toBe(false);
  });

  it("keeps the World's origin as served, nulls and all (folder spec 0.3.16)", () => {
    const filled = { source: { server: 'https://www.onlyworlds.com', world: 'w0', at: '2026-10-01T00:00:00Z' }, producer: { tool: 'azgaar-converter', version: '2', input: 'azgaar-map' } };
    for (const origin of [filled, { source: null, producer: null }]) {
      const parsed = parsePayload({ World: { name: 'W', origin }, Character: [{ name: 'A' }] });
      expect((reconcile(parsed, [], { genId: genIdFactory() }).worldMeta as Record<string, unknown>).origin).toEqual(origin);
    }
    const none = parsePayload({ World: { name: 'W', origin: 'not an object' }, Character: [{ name: 'A' }] });
    expect('origin' in (reconcile(none, [], { genId: genIdFactory() }).worldMeta as Record<string, unknown>)).toBe(false);
  });

  it('inserts a fresh element when an incoming uuid collides with a DIFFERENT existing element', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Alice' })];
    const parsed = parsePayload({ Character: [{ id: U.kid, name: 'Bob' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.report.created).toBe(1);
    expect(plan.report.skipped).toBe(0);
    expect(plan.creates[0].data.id).toBe('gen-1'); // fresh, not U.kid (Alice untouched)
    expect(plan.creates[0].data.name).toBe('Bob');
  });

  it('remaps refs to a collided incoming id to the freshly minted id', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Alice' })];
    const parsed = parsePayload({
      Character: [
        { id: U.kid, name: 'Bob' },
        { name: 'Carl', friends: [U.kid] },
      ],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    const bob = plan.creates.find(c => c.data.name === 'Bob')!;
    const carl = plan.creates.find(c => c.data.name === 'Carl')!;
    expect(carl.data.friends).toEqual([bob.data.id]);
    expect(carl.data.friends).not.toEqual([U.kid]); // not Alice
  });

  it('derives pin element_type from the referenced element (ow.com exports a numeric pk)', () => {
    const parsed = parsePayload({
      Map: [{ id: U.map, name: 'Map1' }],
      Character: [{ id: U.kid, name: 'Hero' }],
      Pin: [{ id: U.pin, name: 'p', map: U.map, element_id: U.kid, element_type: '7', x: '1', y: '2' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const pin = plan.creates.find(c => c.type === 'pin')!;
    expect(pin.data.element_type).toBe('character');
    expect(pin.data.map_id).toBe(U.map);
  });

  it('drops pin element_type when the referenced element is unknown', () => {
    const orphan = '068e5012-d77c-799d-8000-0000000000ff';
    const parsed = parsePayload({
      Pin: [{ id: U.pin, name: 'p', element_id: orphan, element_type: '7' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect('element_type' in plan.creates[0].data).toBe(false);
  });

  it('renames marker map+zone to map_id+zone_id and coerces numerics', () => {
    const parsed = parsePayload({
      Map: [{ id: U.map, name: 'M' }],
      Zone: [{ id: U.obj1, name: 'Z' }],
      Marker: [{ id: U.obj2, name: 'mk', map: U.map, zone: U.obj1, x: '5', y: '6', order: '3' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const mk = plan.creates.find(c => c.type === 'marker')!;
    expect(mk.data.map_id).toBe(U.map);
    expect(mk.data.zone_id).toBe(U.obj1);
    expect(mk.data.map).toBeUndefined();
    expect(mk.data.zone).toBeUndefined();
    expect(mk.data.x).toBe(5);
    expect(mk.data.order).toBe(3);
  });

  it('drops marker zone_id when zone is empty', () => {
    const parsed = parsePayload({
      Map: [{ id: U.map, name: 'M' }],
      Marker: [{ id: U.obj2, name: 'mk', map: U.map, zone: '', x: '5', y: '6' }],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const mk = plan.creates.find(c => c.type === 'marker')!;
    expect('zone_id' in mk.data).toBe(false);
    expect(mk.data.map_id).toBe(U.map);
  });

  it('resolves a name ref to a matched-but-skipped existing element', () => {
    const existing = [existingEl({ id: U.loc, type: 'location', name: 'Shire' })];
    const parsed = parsePayload({
      Location: [{ name: 'Shire' }], // matches existing → skipped under default
      Character: [{ name: 'Frodo', birthplace: 'Shire' }],
    });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.report.skipped).toBe(1);
    expect(plan.creates.find(c => c.data.name === 'Frodo')!.data.birthplace).toBe(U.loc);
  });

  it('handles a mix of insert and skip in one import', () => {
    const existing = [existingEl({ id: U.kid, type: 'character', name: 'Existing' })];
    const parsed = parsePayload({ Character: [{ name: 'Existing' }, { name: 'Brand New' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.report.created).toBe(1);
    expect(plan.report.skipped).toBe(1);
  });

  it('reports ambiguous duplicate names within the import', () => {
    const parsed = parsePayload({ Location: [{ name: 'Town' }, { name: 'Town' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.report.created).toBe(2);
    expect(plan.report.ambiguousNames).toEqual([{ type: 'location', name: 'Town', times: 2 }]);
  });

  it('coerces numeric edge strings (zero, negative); a decimal in an integer field is left out', () => {
    const parsed = parsePayload({ Map: [{ id: U.map, name: 'M', width: '0', height: '-5', depth: '2.5' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    const m = plan.creates[0];
    expect(m.data.width).toBe(0);
    expect(m.data.height).toBe(-5);
    // depth is an integer field: OnlyWorlds would store 2.5 cut, so the import leaves it out (conv. 200).
    expect('depth' in m.data).toBe(false);
  });

  it('matches names differing only by internal whitespace', () => {
    const existing = [existingEl({ id: U.loc, type: 'location', name: 'The Kid Plains' })];
    const parsed = parsePayload({ Character: [{ name: 'A', birthplace: 'The  Kid   Plains' }] });
    const plan = reconcile(parsed, existing, { genId: genIdFactory() });
    expect(plan.creates[0].data.birthplace).toBe(U.loc);
  });
});

// ---- Unnamed spatial artifacts survive import (round-trip fix) --

describe('unnamed pins/markers round-trip', () => {
  it('keeps unnamed pins and markers as creates; empty names never name-match', () => {
    const parsed = parsePayload({
      Location: [{ id: '068e5012-d77c-799d-8000-0000000000e1', name: 'Keep' }],
      Map: [{ id: '068e5012-d77c-799d-8000-0000000000e2', name: 'M', width: 100, height: 100 }],
      Pin: [
        { id: '068e5012-d77c-799d-8000-0000000000e3', name: '', map: '068e5012-d77c-799d-8000-0000000000e2', element: '068e5012-d77c-799d-8000-0000000000e1', x: 1, y: 2 },
        { id: '068e5012-d77c-799d-8000-0000000000e4', name: '', map: '068e5012-d77c-799d-8000-0000000000e2', element: '068e5012-d77c-799d-8000-0000000000e1', x: 3, y: 4 },
      ],
      Marker: [
        { id: '068e5012-d77c-799d-8000-0000000000e5', name: '', map: '068e5012-d77c-799d-8000-0000000000e2', zone: '068e5012-d77c-799d-8000-0000000000e6', x: 5, y: 6 },
      ],
    });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.report.invalidRecords).toBe(0);
    const types = plan.creates.map(c => c.type);
    expect(types.filter(t => t === 'pin')).toHaveLength(2); // both unnamed pins kept, NOT merged
    expect(types.filter(t => t === 'marker')).toHaveLength(1);
  });

  it('still rejects unnamed CONTENT elements', () => {
    const parsed = parsePayload({ Character: [{ name: '' }, { name: 'Ok' }] });
    const plan = reconcile(parsed, [], { genId: genIdFactory() });
    expect(plan.report.invalidRecords).toBe(1);
    expect(plan.creates).toHaveLength(1);
  });
});

describe('reconcile — a renamed element in the world\'s own export', () => {
  const EVT = '068e5012-d77c-799d-8000-0000000000e5';
  const payload = () => parsePayload({
    World: { name: 'W' },
    Character: [{ id: U.kid, name: 'Strahd von Zarovich' }],
    Event: [{ id: EVT, name: 'The Feast', characters: [U.kid] }],
  });
  const existing = [existingEl({ id: U.kid, type: 'character', name: 'Strahd' })];

  it('same world: the id match wins over the rename, and new links keep the original', () => {
    for (const onConflict of ['skip', 'overwrite'] as const) {
      const plan = reconcile(payload(), existing, { onConflict, sameWorld: true, genId: genIdFactory() });
      expect(plan.creates.map(c => c.type)).toEqual(['event']);
      const feast = plan.creates[0].data as { characters?: string[] };
      expect(feast.characters).toEqual([U.kid]);
    }
  });

  it('a foreign file keeps the collision guard: same id, different name is a different element', () => {
    const plan = reconcile(payload(), existing, { onConflict: 'skip', genId: genIdFactory() });
    expect(plan.creates.map(c => c.type).sort()).toEqual(['character', 'event']);
  });
});

describe('reconcile: an id in capitals (the writer rule, 1.124.2)', () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  const N = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';
  const story = (id: string) => `[Ann](ow://character/${id}) met [Bo](ow://character/${B}@3).`;
  function exportOf(chars: Array<Record<string, unknown>>, scene: Record<string, unknown> = {}) {
    return parsePayload({
      format: 'onlyworlds-world-export', world: { name: 'Source' },
      elements: { character: chars, narrative: [{ id: N, name: 'Chapter', ...scene }] },
    });
  }
  const created = (plan: ReturnType<typeof reconcile>, name: string) =>
    plan.creates.find(c => c.data.name === name)!.data as Record<string, unknown>;

  it('a new element takes its id lowercase, and every link to it in the import follows', () => {
    const plan = reconcile(exportOf(
      [{ id: A.toUpperCase(), name: 'Ann', friends: [B] }, { id: B, name: 'Bo', friends: [A.toUpperCase()] }],
      { characters: [A.toUpperCase(), B], story: story(A.toUpperCase()) },
    ), [], { genId: () => 'fresh' });
    expect(created(plan, 'Ann').id).toBe(A);
    expect(created(plan, 'Bo').friends).toEqual([A]);
    expect(created(plan, 'Chapter').characters).toEqual([A, B]);
    expect(created(plan, 'Chapter').story).toBe(story(A));
  });

  it('a link in capitals to an id the import holds in lowercase resolves to it', () => {
    const plan = reconcile(exportOf(
      [{ id: A, name: 'Ann' }, { id: B, name: 'Bo', friends: [A.toUpperCase()] }],
    ), [], { genId: () => 'fresh' });
    expect(created(plan, 'Bo').friends).toEqual([A]);
  });

  it('an incoming id in capitals beside the same id held in lowercase is that element, not a second', () => {
    const plan = reconcile(exportOf([{ id: A.toUpperCase(), name: 'Ann' }]),
      [existingEl({ id: A, type: 'character', name: 'Ann' })], { genId: () => 'fresh', matchByName: false });
    expect(plan.creates.filter(c => c.type === 'character')).toEqual([]);
    expect(plan.skips).toEqual([{ type: 'character', id: A, name: 'Ann' }]);
  });

  it('a re-minted record is followed by its references in any spelling: relations, prose, moment and lens', () => {
    const plan = reconcile(exportOf(
      [{ id: A.toUpperCase(), name: 'Ann' }, { id: B, name: 'Bo', friends: [A] }],
      { characters: [A], story: `[Ann](ow://character/${A}) and [Ann](ow://character/${A.toUpperCase()}@2?lens=${A.toUpperCase()})` },
    ), [existingEl({ id: A, type: 'character', name: 'Someone Else' })], { genId: () => 'gen-1' });
    expect(created(plan, 'Ann').id).toBe('gen-1');
    expect(created(plan, 'Bo').friends).toEqual(['gen-1']);
    expect(created(plan, 'Chapter').characters).toEqual(['gen-1']);
    expect(created(plan, 'Chapter').story).toBe('[Ann](ow://character/gen-1) and [Ann](ow://character/gen-1@2?lens=gen-1)');
  });

  it('two records differing only in case, lowercase first: each keeps its own references', () => {
    const lo = A; // Annie, first
    const UP = A.toUpperCase(); // Ann, re-minted
    const MIX = 'A' + A.slice(1); // a third spelling, neither record's
    const plan = reconcile(exportOf(
      [{ id: lo, name: 'Annie' }, { id: UP, name: 'Ann' }, { id: B, name: 'Bo', friends: [lo, UP, MIX] }],
      { story: `[lo](ow://character/${lo}) [UP](ow://character/${UP}) [Mx](ow://character/${MIX})` },
    ), [], { genId: () => 'gen-2' });
    expect(created(plan, 'Annie').id).toBe(lo);
    expect(created(plan, 'Ann').id).toBe('gen-2');
    expect(created(plan, 'Bo').friends).toEqual([lo, 'gen-2']);
    // The prose keeps Annie's id as written (and the third spelling names her by the rule); Ann's follows her.
    expect(created(plan, 'Chapter').story).toBe(`[lo](ow://character/${lo}) [UP](ow://character/gen-2) [Mx](ow://character/${MIX})`);
  });

  it('a different element under the same id in another case gets a fresh id', () => {
    const plan = reconcile(exportOf([{ id: A.toUpperCase(), name: 'Ann' }]),
      [existingEl({ id: A, type: 'character', name: 'Someone Else' })], { genId: () => 'fresh' });
    expect(created(plan, 'Ann').id).toBe('fresh');
  });

  it('an id already held in capitals is never re-spelled; a value naming it stays as written', () => {
    const U = A.toUpperCase();
    const plan = reconcile(exportOf(
      [{ id: U, name: 'Ann' }, { id: B, name: 'Bo', friends: [U] }],
    ), [existingEl({ id: U, type: 'character', name: 'Ann' })], { genId: () => 'fresh' });
    expect(plan.skips.map(s => s.id)).toEqual([U]);
    expect(created(plan, 'Bo').friends).toEqual([U]);
  });
});

describe('reconcile: the incoming-id remap reaches ow:// prose', () => {
  const X = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // Dampworth in the export
  const Y = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; // Dampworth already in this world
  const Z = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // a fresh id minted on collision
  const N = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  function exportWith(chars: Array<{ id: string; name: string }>, story: string, cast: string[]) {
    return parsePayload({
      format: 'onlyworlds-world-export',
      world: { name: 'Source' },
      elements: {
        character: chars,
        narrative: [{
          id: N, name: 'Chapter 3', characters: cast, story,
          atlas_richtext_json: { type: 'doc', content: [{ type: 'elementChip', attrs: { id: cast[0], type: 'character' } }] },
        }],
      },
    });
  }
  const chapter = (plan: ReturnType<typeof reconcile>) =>
    plan.creates.find(c => c.type === 'narrative')!.data as Record<string, unknown>;

  it('name-match merge: the story chip and the sidecar follow the existing id', () => {
    const plan = reconcile(
      exportWith([{ id: X, name: 'Dampworth' }], `Rain. [Dampworth](ow://character/${X}) waits. Raw ${X} stays.`, [X]),
      [existingEl({ id: Y, type: 'character', name: 'Dampworth' })], {},
    );
    const ch = chapter(plan);
    expect(ch.characters).toEqual([Y]);
    expect(ch.story).toBe(`Rain. [Dampworth](ow://character/${Y}) waits. Raw ${X} stays.`); // bare uuid is text
    const doc = ch.atlas_richtext_json as { content: Array<{ attrs: { id: string } }> };
    expect(doc.content[0].attrs.id).toBe(Y);
  });

  it('id collision: the chip follows the re-minted id, not the unrelated element holding the old one', () => {
    const plan = reconcile(
      exportWith([{ id: X, name: 'Dampworth' }], `[Dampworth](ow://character/${X})`, [X]),
      [existingEl({ id: X, type: 'character', name: 'Someone Else' })], { genId: () => Z },
    );
    const ch = chapter(plan);
    expect(ch.characters).toEqual([Z]);
    expect(ch.story).toBe(`[Dampworth](ow://character/${Z})`);
  });

  it('no chained rewrite: a relation already resolved to an id that is itself remapped stays put', () => {
    // X merges into existing Y by name; the export's own Y collides with it and is re-minted to Z.
    const plan = reconcile(
      exportWith(
        [{ id: X, name: 'Dampworth' }, { id: Y, name: 'Other' }],
        `[D](ow://character/${X}) and [O](ow://character/${Y})`,
        [X, Y],
      ),
      [existingEl({ id: Y, type: 'character', name: 'Dampworth' })], { genId: () => Z },
    );
    const ch = chapter(plan);
    expect(ch.characters).toEqual([Y, Z]);
    expect(ch.story).toBe(`[D](ow://character/${Y}) and [O](ow://character/${Z})`);
  });
});
