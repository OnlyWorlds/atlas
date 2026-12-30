/** What the card for another Character writes (`src/ui/second-person-write.ts`, 1.151.0): both, one, or nothing, and every way it stops half-way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { tieRelation } from '../../src/core/tie-line';
import { makeSecond, type SecondPress } from '../../src/ui/second-person-write';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-second';
const O = '0192a000-0000-7000-8000-000000000d01';
const P = '0192a000-0000-7000-8000-000000000d02';
const R = '0192a000-0000-7000-8000-000000000d03';

let store: MockFolderStore;
const all = async () => (await store.listElements()) as unknown as Array<Record<string, unknown>>;
const of = async (type: string) => (await all()).filter(e => e.type === type);
const named = async (name: string) => (await of('character')).filter(e => e.name === name);
const press = (p: Partial<SecondPress> = {}) => makeSecond({ worldId: W, name: 'Bram Tolley', text: '', other: O, word: '', ...p });
async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
async function open(entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
}

beforeEach(async () => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  await put('character', O, 'Odile Marsh');
  await store.writeWorldMeta({ x_strand: { character: O } } as unknown as Partial<WorldMeta>);
  await open();
});
afterEach(() => {
  vi.restoreAllMocks();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
});

describe('a press', () => {
  it('writes the Character with its text, then the Relation, and leaves the mark alone', async () => {
    const meta = vi.spyOn(store, 'writeWorldMetaWith');
    const out = await press({ text: 'Keeps the lamp.\nNever sleeps.', word: 'late husband\'s brother' });
    const [bram] = await named('Bram Tolley');
    expect(out).toEqual({ result: 'wrote', id: bram.id });
    expect(bram.description).toBe('Keeps the lamp.\nNever sleeps.');
    expect(await of('relation')).toMatchObject([{ subtype: 'late husband\'s brother', actor: bram.id, characters: [O] }]);
    expect(getState().data.elements).toHaveLength(3);
    expect(meta).not.toHaveBeenCalled();
    expect((await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand).toEqual({ character: O });
  });
  it('without a word writes the Character alone, whoever is gone meanwhile', async () => {
    await store.deleteElement(O);
    expect((await press()).result).toBe('wrote');
    expect(await of('relation')).toEqual([]);
  });
});

describe('nothing is made', () => {
  it('for a word that can\'t be said of the two', async () => {
    await put('character', P, 'Ines');
    await put('character', R, 'Per');
    for (const id of [P, R]) await store.createElement('relation', tieRelation({ id, type: 'character', name: 'x' } as unknown as Element, { id: O, type: 'character', name: 'Odile Marsh' } as unknown as Element, 'mother'));
    expect(await press({ word: 'father' })).toEqual({ result: 'not', words: 'Odile Marsh has two parents already.' });
    expect(await named('Bram Tolley')).toEqual([]);
  });
  it('for a word of somebody who is gone, in a world that is view-only, or another one open', async () => {
    expect(await press({ word: 'brother', other: P })).toEqual({ result: 'not', words: 'the other Character is not in this world any more.' });
    await open({ state: 'api-linked', api: { read_only: true } } as never);
    const shut = { result: 'not', words: 'nothing can be added to this world now.' };
    expect(await press()).toEqual(shut);
    await open();
    expect(await press({ worldId: 'another' })).toEqual(shut);
    expect(await of('character')).toHaveLength(1);
  });
  it('when the folder fails, said as a problem', async () => {
    const toast = vi.spyOn(toastManager, 'show');
    vi.spyOn(store, 'createElement').mockRejectedValueOnce(new Error('disk on fire'));
    expect(await press({ word: 'brother' })).toEqual({ result: 'not', words: null });
    expect(toast.mock.calls.map(c => c[0])).toEqual([expect.stringMatching(/making the Character(?!.*disk on fire)/)]);
    expect(await of('character')).toHaveLength(1);
  });
});

describe('the Character made and the word not', () => {
  /** The Relation's own create fails once; the Character's lands. */
  const failRelation = (): void => {
    const real = store.createElement.bind(store);
    let once = true;
    vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => {
      if (type === 'relation' && once) { once = false; throw new Error('disk on fire'); }
      return real(type, fields);
    });
  };
  it('is handed back, and the next press writes the word alone', async () => {
    failRelation();
    const out = await press({ word: 'brother' });
    const [bram] = await named('Bram Tolley');
    expect(out).toEqual({ result: 'half', id: bram.id, words: null, left: { word: true, story: false } });
    expect(await press({ word: 'debtor', made: bram.id as string })).toEqual({ result: 'wrote', id: bram.id });
    expect(await named('Bram Tolley')).toHaveLength(1);
    expect(await of('relation')).toMatchObject([{ subtype: 'debtor', actor: bram.id }]);
  });
  it('says why where there is a reason: the other went between the two writes', async () => {
    const real = store.createElement.bind(store);
    vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => {
      const el = await real(type, fields);
      if (type === 'character') await store.deleteElement(O);
      return el;
    });
    expect(await press({ word: 'brother' })).toMatchObject({ result: 'half', words: 'the other Character is not in this world any more.' });
  });
  it('says so when the one made is gone since, and makes nobody', async () => {
    failRelation();
    const out = await press({ word: 'brother' });
    const id = out.result === 'half' ? out.id : '';
    await store.deleteElement(id);
    expect(await press({ word: 'brother', made: id })).toEqual({ result: 'gone' });
    expect(await named('Bram Tolley')).toEqual([]);
  });
  it('a list that can\'t be read back is no reason to make them again', async () => {
    const real = store.listElements.bind(store);
    let n = 0;
    vi.spyOn(store, 'listElements').mockImplementation(async (...a) => { if (++n === 2) throw new Error('no'); return real(...a); });
    expect((await press({ word: 'brother' })).result).toBe('wrote');
    expect(await named('Bram Tolley')).toHaveLength(1);
  });
});

it('a world is left only once both are written, into the world they were meant for', async () => {
  const real = store.createElement.bind(store);
  let go = (): void => {};
  vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => {
    if (type === 'character') await new Promise<void>(r => { go = r; });
    return real(type, fields);
  });
  const out = press({ word: 'brother' });
  await new Promise(r => setTimeout(r, 0));
  let left = false;
  const leaving = Promise.resolve(flushBeforeLeavingWorld()).then(() => { left = true; });
  await new Promise(r => setTimeout(r, 0));
  expect(left).toBe(false);
  go();
  await leaving;
  expect((await out).result).toBe('wrote');
  expect(await of('relation')).toHaveLength(1);
});

describe('they were in the story too', () => {
  const S = '0192a000-0000-7000-8000-000000000a01';
  const cast = async () => (await all()).find(e => e.id === S)?.characters;
  beforeEach(async () => { await put('narrative', S, 'The night the hives were moved', { characters: [P, { id: R }], created_by: 'somebody' }); await open(); });

  it('joined to its list as the file has it, right after they are made, and the word after that', async () => {
    const order: string[] = [];
    const [create, update] = [store.createElement.bind(store), store.updateElementWith.bind(store)];
    vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => { order.push(type); return create(type, fields); });
    // A colleague's Character lands in the list just before.
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, change) => { order.push('join'); await store.updateElement(id, { characters: [P, { id: R }, 'theirs'] } as unknown as Partial<Element>); return update(id, change); });
    const out = await press({ word: 'debtor', story: S });
    const [bram] = await named('Bram Tolley');
    expect(out).toEqual({ result: 'wrote', id: bram.id });
    expect(await cast()).toEqual([P, { id: R }, 'theirs', bram.id]);
    expect(order).toEqual(['character', 'join', 'relation']);
  });
  it('nobody is made for a story that is gone, or is not this person\'s to change', async () => {
    const shut = { result: 'not', words: 'what they were in is not in this world any more, or is not yours to change.' };
    await open({ state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as never);
    expect(await press({ story: S })).toEqual(shut);
    await open();
    await store.deleteElement(S);
    expect(await press({ story: S })).toEqual(shut);
    expect(await named('Bram Tolley')).toEqual([]);
  });
  it('one the story did not take is handed back with that alone left, and tried again makes no twin and no second word', async () => {
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk on fire'));
    const out = await press({ word: 'debtor', story: S });
    const [bram] = await named('Bram Tolley');
    expect(out).toEqual({ result: 'half', id: bram.id, words: null, left: { word: false, story: true } });
    expect(await press({ made: bram.id as string, story: S })).toEqual({ result: 'wrote', id: bram.id });
    expect(await cast()).toEqual([P, { id: R }, bram.id]);
    expect([await named('Bram Tolley'), await of('relation')].map(x => x.length)).toEqual([1, 1]);
  });
});
