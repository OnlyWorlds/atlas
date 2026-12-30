/**
 * A strand of three's writes (`src/ui/strand-three-write.ts`, Atlas 1.144.0) against the in-memory store:
 * the four starts to the end, the order (guard, element, mark, ties on others), and each way it can fail.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { elementIndex, strandMarkKey, strandView } from '../../src/core/strand';
import { tieChanges, tieViews, type OpenerKind, type ThreeIds, type ThreeSlot, type TieTicks } from '../../src/core/strand-ties';
import { whoChanges, whoElse } from '../../src/core/opener-card';
import { listChanged, nextFor, nextFromFive, pressThree, type ThreeOutcome } from '../../src/ui/strand-three-write';
import { toastManager } from '../../src/ui/toast-manager';
import * as guide from '../../src/ui/guide-note';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-three';
const S = '0192a000-0000-7000-8000-000000000a01';
const E = '0192a000-0000-7000-8000-000000000b01';
const L = '0192a000-0000-7000-8000-000000000c01';
const O = '0192a000-0000-7000-8000-000000000c02';
const C = '0192a000-0000-7000-8000-000000000d01';
const D = '0192a000-0000-7000-8000-000000000d02';

let store: MockFolderStore;
let log: string[];

async function put(type: string, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name: `${type} ${id.slice(-2)}`, ...extra } as unknown as Element);
}
async function open(mark: unknown, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  if (mark !== undefined) await store.writeWorldMeta({ x_strand: mark } as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  log = [];
}
const disk = async (id: string) => (await store.listElements()).find(e => e.id === id) as unknown as Record<string, unknown>;
const mark = async () => (await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand;
const count = async () => (await store.listElements()).length;

/** A press read from the state as a card reads it: `pick` an element, else one made with `name`. */
interface Press { slot: ThreeSlot; type: 'narrative' | 'event' | 'character' | 'location'; name?: string; pick?: string; ticks?: TieTicks; /** Somebody else's tick as it was left. */ who?: Record<string, boolean> }
function read(p: Press): () => Promise<ThreeOutcome> {
  const s = getState();
  const strand = strandView(s.active!.meta, s.data.elements);
  const opener = strand.narrative ?? strand.event;
  const ids: ThreeIds = {};
  if (opener) ids.opener = opener.id;
  if (strand.character) ids.character = strand.character.id;
  if (strand.location) ids.location = strand.location.id;
  ids[p.slot] = p.pick ?? null;
  const kind = (p.slot === 'opener' ? p.type : opener?.type ?? 'narrative') as OpenerKind;
  const byId = elementIndex(s.data.elements);
  const who = p.who ? whoElse({
    me: byId.get(ids.character ?? ''), picked: byId.get(p.pick ?? '') ?? null, kind, all: s.data.elements, entry: s.registry.worlds[0], kept: () => false,
  }) : null;
  const touched = Object.fromEntries(Object.entries(p.who ?? {}).map(([id, on]) => [id, { was: !on, on }]));
  const changes = [...tieChanges(tieViews(p.slot, ids, kind, byId), p.ticks ?? {}), ...whoChanges(who, touched)];
  const key = strandMarkKey(s.active!.meta);
  return () => pressThree({
    worldId: W, mark: key, pick: p.pick, changes, next: nextFor(p.slot, p.type),
    make: p.pick ? undefined : { type: p.type, values: { name: p.name!, text: '', when: '' } },
  });
}
const press = (p: Press): Promise<ThreeOutcome> => read(p)();

beforeEach(() => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  const update = store.updateElementWith.bind(store);
  store.updateElementWith = async (id, mutate) => update(id, ex => { const p = mutate(ex); if (p) log.push(`${ex.type}:${Object.keys(p).join('+')}`); return p; });
  const meta = store.writeWorldMetaWith.bind(store);
  store.writeWorldMetaWith = async mutate => meta(cur => { const p = mutate(cur); if (p) log.push('mark'); return p; });
  const create = store.createElement.bind(store);
  store.createElement = async (type, data) => { log.push(`make ${type}`); return create(type, data); };
  log = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
});

describe('the four starts, to the end', () => {
  it('a story, then a Character, then a Location: the mark after each, the ties as they were ticked', async () => {
    await open(undefined);
    const s = (await press({ slot: 'opener', type: 'narrative', name: 'The salt winter' })).made!.id;
    expect(await mark()).toEqual({ narrative: s, character: null, location: null });
    expect(typeof (await disk(s)).supertype).toBe('string');
    const c = (await press({ slot: 'character', type: 'character', name: 'Mara' })).made!.id;
    expect(await mark()).toEqual({ narrative: s, character: c, location: null });
    const l = (await press({ slot: 'location', type: 'location', name: 'Grey Harbour', ticks: { founded: true } })).made!.id;
    expect(await mark()).toEqual({ narrative: s, character: c, location: l });
    expect(await disk(s)).toMatchObject({ protagonist: c, locations: [l] });
    expect((await disk(s)).characters).toBeUndefined();
    expect((await disk(c)).location).toBe(l);
    expect((await disk(l)).founders).toEqual([c]);
    expect(log).toEqual(['make narrative', 'mark', 'make character', 'mark', 'narrative:protagonist', 'make location', 'mark', 'character:location', 'narrative:locations']);
    expect(getState().data.elements).toHaveLength(3);
  });

  it('something that happened: an Event, no protagonist anywhere', async () => {
    await open(undefined);
    const e = (await press({ slot: 'opener', type: 'event', name: 'The Founding' })).made!.id;
    expect(await mark()).toEqual({ event: e, character: null, location: null });
    const c = (await press({ slot: 'character', type: 'character', name: 'Mara' })).made!.id;
    expect(await disk(e)).toMatchObject({ characters: [c] });
    const l = (await press({ slot: 'location', type: 'location', name: 'Grey Harbour' })).made!.id;
    expect(await mark()).toEqual({ event: e, character: c, location: l });
    expect((await disk(e)).locations).toEqual([l]);
  });

  it('a Character first: the story made with its own ties in the one create, nothing written on the Character', async () => {
    await open(undefined);
    const c = (await press({ slot: 'character', type: 'character', name: 'Mara' })).made!.id;
    expect(await mark()).toEqual({ character: c, location: null });
    log = [];
    const s = (await press({ slot: 'opener', type: 'narrative', name: 'The salt winter' })).made!.id;
    expect(log).toEqual(['make narrative', 'mark']);
    expect((await disk(s)).protagonist).toBe(c);
    expect(await mark()).toEqual({ narrative: s, character: c, location: null });
  });

  it('a Location first, then a Character who is there', async () => {
    await open(undefined);
    const l = (await press({ slot: 'location', type: 'location', name: 'Grey Harbour' })).made!.id;
    expect(await mark()).toEqual({ character: null, location: l });
    const note = vi.spyOn(guide, 'noteHand');
    const c = (await press({ slot: 'character', type: 'character', name: 'Mara' })).made!.id;
    expect((await disk(c)).location).toBe(l);
    expect(await mark()).toEqual({ character: c, location: l });
    expect(note).toHaveBeenCalledWith({ kind: 'location-set', character: c });
  });

  it('with nothing ticked, the mark alone', async () => {
    await put('narrative', S);
    await put('character', C);
    await open({ narrative: S, character: null, location: null });
    await press({ slot: 'character', type: 'character', pick: C, ticks: { lead: false } });
    expect(log).toEqual(['mark']);
  });
});

describe('a pick', () => {
  it('a held Location is replaced only as drawn, and the Character hears of it', async () => {
    await put('character', C, { location: O });
    await put('location', O);
    await put('location', L);
    await open({ character: C, location: null });
    const note = vi.spyOn(guide, 'noteHand');
    expect((await press({ slot: 'location', type: 'location', pick: L, ticks: { here: true } })).result).toBe('wrote');
    expect((await disk(C)).location).toBe(L);
    expect(note).toHaveBeenCalledWith({ kind: 'location-set', character: C });
  });

  it('an untick takes one id and leaves an entry of a shape Atlas does not know, and a list that is none', async () => {
    const odd = { id: C, name: 'Old shape' };
    await put('event', E, { characters: [odd, C, D] });
    await put('character', C);
    await open({ event: E, character: null, location: null });
    await press({ slot: 'character', type: 'character', pick: C, ticks: { involved: false } });
    expect((await disk(E)).characters).toEqual([odd, D]);
    expect(listChanged('a bare string', 'x', true)).toEqual(['a bare string', 'x']);
    // The bare string is this very id: one entry, never two.
    expect(listChanged('x', 'x', true)).toEqual(['x']);
    expect(listChanged(['x'], 'x', true)).toBeNull();
    expect(listChanged('x', 'x', false)).toBeNull();
  });

  it('an untick where the same id stands twice takes both, and nobody else', async () => {
    await put('event', E, { characters: [C, D, C] });
    await put('character', C);
    await open({ event: E, character: null, location: null });
    await press({ slot: 'character', type: 'character', pick: C, ticks: { involved: false } });
    expect((await disk(E)).characters).toEqual([D]);
  });
});

describe('the guard', () => {
  const three = { narrative: S, character: null, location: null };
  beforeEach(async () => { await put('narrative', S); await put('character', C); });

  it('the whole mark: another tab gave the same story a Location, and nothing is made', async () => {
    await open(three);
    const go = read({ slot: 'character', type: 'character', name: 'Mara' });
    await store.writeWorldMeta({ x_strand: { ...three, location: L } } as unknown as Partial<WorldMeta>);
    const n = await count();
    expect(await go()).toEqual({ result: 'refused', missed: [] });
    expect(await count()).toBe(n);
    expect(await mark()).toEqual({ ...three, location: L });
  });

  it('a mark stored without its null Character is another mark than one with it', async () => {
    await open({ narrative: S });
    const go = read({ slot: 'opener', type: 'narrative', pick: S });
    await store.writeWorldMeta({ x_strand: three } as unknown as Partial<WorldMeta>);
    expect((await go()).result).toBe('refused');
  });

  it('a single link that moved since the draw: nothing is made and the mark stays', async () => {
    await open(three);
    const go = read({ slot: 'character', type: 'character', name: 'Mara' });
    await store.updateElement(S, { protagonist: D } as Partial<Element>);
    const n = await count();
    expect((await go()).result).toBe('refused');
    expect(await count()).toBe(n);
    expect((await disk(S)).protagonist).toBe(D);
    expect(await mark()).toEqual(three);
  });

  it('a picked element that is gone is not named by the mark', async () => {
    await open(three);
    const go = read({ slot: 'character', type: 'character', pick: C });
    await store.deleteElement(C);
    expect((await go()).result).toBe('refused');
    expect(await mark()).toEqual(three);
  });

  it('a view-only world writes nothing', async () => {
    await open(three, { copy_of: { world_id: 'x' } } as never);
    expect((await press({ slot: 'character', type: 'character', pick: C })).result).toBe('nothing');
    expect(log).toEqual([]);
  });
});

describe('each step that can fail', () => {
  beforeEach(async () => {
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    vi.spyOn(toastManager, 'error').mockImplementation(() => {});
    await put('narrative', S);
  });

  it('the mark moved between the make and its write: the element stays, no tie is written on another', async () => {
    await open({ narrative: S, character: null, location: null });
    const create = store.createElement.bind(store);
    store.createElement = async (type, data) => {
      const made = await create(type, data);
      await store.writeWorldMeta({ x_strand: { event: E, character: null, location: null } } as unknown as Partial<WorldMeta>);
      return made;
    };
    const out = await press({ slot: 'character', type: 'character', name: 'Mara' });
    expect(out.result).toBe('refused');
    expect((await disk(out.made!.id)).name).toBe('Mara');
    expect((await disk(S)).protagonist).toBeUndefined();
    expect(await mark()).toEqual({ event: E, character: null, location: null });
  });

  it('the mark\'s write failing: failed, the element kept', async () => {
    await open({ narrative: S, character: null, location: null });
    store.writeWorldMetaWith = async () => { throw new Error('disk full'); };
    const out = await press({ slot: 'character', type: 'character', name: 'Mara' });
    expect(out.result).toBe('failed');
    expect(out.made).toBeDefined();
    expect((await disk(S)).protagonist).toBeUndefined();
  });

  it('a tie on another failing: the three stand, and that tie alone is named', async () => {
    await put('character', C);
    await open({ narrative: S, character: C, location: null });
    const update = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, mutate) => { if (id === C) throw new Error('locked'); return update(id, mutate); };
    const out = await press({ slot: 'location', type: 'location', name: 'Grey Harbour' });
    expect(out).toMatchObject({ result: 'wrote', missed: [{ key: 'here', set: true }] });
    expect(await mark()).toEqual({ narrative: S, character: C, location: out.made!.id });
    expect((await disk(S)).locations).toEqual([out.made!.id]);
  });

  it('a single link taken between the guard and its lock: not written over, and named', async () => {
    await put('character', C);
    await open({ character: C, location: null });
    const meta = store.writeWorldMetaWith.bind(store);
    store.writeWorldMetaWith = async m => { const r = await meta(m); await store.updateElement(C, { location: O } as Partial<Element>); return r; };
    const out = await press({ slot: 'location', type: 'location', name: 'Grey Harbour' });
    expect(out.missed).toEqual([{ key: 'here', set: true }]);
    expect((await disk(C)).location).toBe(O);
  });

  it('a world switched while it runs: the write lands in its own world, the open one\'s list untouched', async () => {
    await open({ narrative: S, character: null, location: null });
    const create = store.createElement.bind(store);
    store.createElement = async (type, data) => {
      const made = await create(type, data);
      patchSlice('active', { worldId: 'other', meta: { id: 'other', name: 'Other' } } as never);
      patchSlice('data', { elements: [], loading: false } as never);
      return made;
    };
    const out = await press({ slot: 'character', type: 'character', name: 'Mara' });
    expect(out.result).toBe('wrote');
    expect(await mark()).toEqual({ narrative: S, character: out.made!.id, location: null });
    expect(getState().data.elements).toEqual([]);
    expect((getState().active!.meta as unknown as Record<string, unknown>).x_strand).toBeUndefined();
  });
});

describe('who else was in it', () => {
  const B = '0192a000-0000-7000-8000-000000000d03';
  // A minute apart, so who was touched last never hangs on the machine's speed.
  beforeEach(async () => {
    let minute = 0;
    store.setClock(() => new Date(Date.UTC(2026, 11, 30, 10, minute++)).toISOString());
    for (const id of [C, D, B]) await put('character', id);
  });

  for (const type of ['narrative', 'event'] as const) it(`everybody ticked is in the one create of ${type === 'event' ? 'an Event' : 'a story'}, beside the strand's Character`, async () => {
    await open({ character: C, location: null });
    const out = await press({ slot: 'opener', type, name: 'The long night', ticks: { lead: false, part: true, involved: true }, who: { [D]: true, [B]: true } });
    expect(out).toMatchObject({ result: 'wrote', missed: [] });
    expect((await disk(out.made!.id)).characters).toEqual([C, B, D]);
    expect(await mark()).toEqual({ [type]: out.made!.id, character: C, location: null });
    expect(log).toEqual([`make ${type}`, 'mark']);
  });

  it('somebody ticked and deleted meanwhile is left out, of a new one and of a picked one', async () => {
    await put('narrative', S);
    await open({ character: C, location: null });
    const [make, pick] = [read({ slot: 'opener', type: 'narrative', name: 'The long night', who: { [D]: true, [B]: true } }), read({ slot: 'opener', type: 'narrative', pick: S, who: { [D]: true, [B]: true } })];
    await store.deleteElement(D);
    expect((await disk((await make()).made!.id)).characters).toEqual([B]);
    await store.writeWorldMeta({ x_strand: { character: C, location: null } } as unknown as Partial<WorldMeta>);
    expect(await pick()).toMatchObject({ result: 'wrote', missed: [] });
    expect((await disk(S)).characters).toEqual([B]);
  });

  it('a picked story: ticks and unticks in its one write with the lead, every other entry as it was', async () => {
    await put('narrative', S, { characters: [D, 'somebody-not-here'] });
    await open({ character: C, location: null });
    await press({ slot: 'opener', type: 'narrative', pick: S, who: { [D]: false, [B]: true } });
    expect(await disk(S)).toMatchObject({ protagonist: C, characters: ['somebody-not-here', B] });
    expect(log).toEqual(['mark', 'narrative:protagonist+characters']);
  });

  it('a write on a picked story that failed names each of them', async () => {
    await put('narrative', S);
    await open({ character: C, location: null });
    store.updateElementWith = async () => { throw new Error('locked'); };
    expect((await press({ slot: 'opener', type: 'narrative', pick: S, who: { [D]: true } })).missed).toEqual([{ key: 'lead', set: true }, { key: 'part', set: true, who: D }]);
  });
});

describe('a tick, and a five made a three', () => {
  it('one tick writes its one field, no mark; the mark moved meanwhile, nothing', async () => {
    await put('character', C);
    await put('location', L);
    await open({ character: C, location: L });
    const tick = (key: 'here' | 'born', set: boolean) => {
      const s = getState();
      const v = tieViews('location', { character: C, location: L }, 'narrative', elementIndex(s.data.elements)).find(x => x.key === key)!;
      return pressThree({ worldId: W, mark: strandMarkKey(s.active!.meta), changes: [{ view: v, set }], next: null });
    };
    expect((await tick('born', true)).result).toBe('wrote');
    expect(log).toEqual(['character:birthplace']);
    expect((await disk(C)).birthplace).toBe(L);
    expect((await tick('born', false)).result).toBe('wrote');
    expect((await disk(C)).birthplace).toBeNull();
    await store.writeWorldMeta({ x_strand: { character: C, location: null } } as unknown as Partial<WorldMeta>);
    expect((await tick('here', true)).result).toBe('refused');
    expect((await disk(C)).location).toBeUndefined();
  });

  it('another opener in a five: the mark of three with what was kept, no element touched', async () => {
    await put('narrative', S);
    await put('event', E);
    await open({ narrative: S, event: E, location: L, note: 'another tool' });
    const out = await pressThree({ worldId: W, mark: strandMarkKey(getState().active!.meta), pick: E, next: nextFromFive('event', { character: C, location: L }) });
    expect(out.result).toBe('wrote');
    expect(log).toEqual(['mark']);
    // A member no form has goes along, as it does through every write of a three.
    expect(await mark()).toEqual({ event: E, character: C, location: L, note: 'another tool' });
  });
});
