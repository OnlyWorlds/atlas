/**
 * The desktop app's door for a battle's record (`src/core/record-door.ts`), on the real folder store over the
 * in-memory file system. Whatever is not on its list writes nothing, the folder's bytes compared before and after;
 * what is on it is three files, each written once, however often it is asked for and wherever it broke off.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle, setFakeFsJitter, type FakeFileHandle } from '../fixtures/fake-fs';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { recordIntoFolder } from '../../src/core/record-door';
import { characterRecords } from '../../src/core/records';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { __resetLiveFolderForTests, rescanNow } from '../../src/core/live-folder';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice, subscribe } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import type { Element, ElementType, WorldRegistryEntry } from '../../src/core/types';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { setPin } from '../../src/registry/registry';
import { attachSyncEngine, detachSyncEngine, getCurrentSyncEngine } from '../../src/sync/sync-attach';
import { SyncEngine } from '../../src/sync/sync-engine';

/** The open world's folder, as the app's own keeping of folders gives it again. */
let kept: FakeDirHandle | undefined;
vi.mock('../../src/store/handle-vault', async (real) => ({ ...(await real<object>()), loadHandle: async () => kept }));

const WORLD = 'entry-1';
let t = 0;
const clock = () => new Date(Date.UTC(2026, 5, 1, 0, 0, t++)).toISOString();
/** An id nobody has yet. */
let n = 0;
const fresh = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

type Rec = Record<string, any>;
interface Battle { object: Rec; event: Rec; narrative: Rec }
interface World { root: FakeDirHandle; store: FsFolderStore; ada: string; bram: string; field: string; battle(): Battle }

/** A folder world with two Characters and a Location, open. */
async function open(entry: Partial<WorldRegistryEntry> & Rec = {}): Promise<World> {
  const root = kept = new FakeDirHandle('w');
  root.put('world.json', JSON.stringify({ id: 'w1', name: 'Saltmere' }));
  const store = new FsFolderStore({ clock, tabId: 'test', disableHeartbeat: true, forceTakeLock: true });
  await store.open(root as unknown as FileSystemDirectoryHandle);
  const ada = (await store.createElement('character', { name: 'Ada Vane' })).id;
  const bram = (await store.createElement('character', { name: 'Bram Holt' })).id;
  const field = (await store.createElement('location', { name: 'The Salt Flats' })).id;
  setActiveStore(store);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: WORLD, name: 'Saltmere', state: 'local', folder: { handle_key: 'k', folder_name: 'w' }, created_at: clock(), ...entry } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: WORLD, meta: await store.readWorldMeta(), opened: true } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  return { root, store, ada, bram, field, battle: () => battle(ada, bram, field) };
}

/** A battle as Tangle hands it over. */
function battle(ada: string, bram: string, field: string): Battle {
  const [object, event, narrative] = [fresh(), fresh(), fresh()];
  return {
    object: {
      id: object, name: 'The tropaion of the Salt Flats', description: 'The trophy raised where the battle turned.',
      supertype: 'Chronicle', subtype: 'Tropaion', x_tangle_trope: { x: 12.5, y: -3 }, location: field,
    },
    event: {
      id: event, name: 'The Salt Flats', description: 'A battle between two armies.', supertype: 'Record', subtype: 'Battle',
      x_tangle_battle: {
        engineVersion: '1.9.0', seed: 4711, durationSeconds: 182.5, winner: 'The Harbour', verdict: 'withdrew',
        sides: [{ name: 'The Harbour', fallen: 12 }, { name: 'The Hills', fallen: 40 }],
        units: [{ name: 'First Block', side: 'The Harbour', type: 'hoplites', started: 200, remaining: 188, outcome: 'held' }],
      },
      x_record: { tool: 'tangle', played_at: '2026-12-27T10:00:00.000Z', version: '1.9.0', seed: '4711', outcome: 'won', seats: { [ada]: 'General', [bram]: 'Rear officer, First Block' } },
      characters: [ada, bram], objects: [object], locations: [field],
    },
    narrative: {
      id: narrative, name: 'The chronicle of the Salt Flats', description: 'Battle chronicle recorded from play.', story: 'They met at noon.\n\nIt was over by one.',
      supertype: 'Chronicle', subtype: 'Battle Chronicle', events: [event],
    },
  };
}

/** The same of a day with no turning point: no trophy was raised. */
function noTrophy(w: World): Battle {
  const b = w.battle();
  delete b.event.objects;
  return { ...b, object: null as never };
}

const ask = (b: unknown, world = WORLD) => recordIntoFolder(world, JSON.stringify(b));
/** Every file of the folder and its bytes, Atlas's own notes among them. */
const bytes = (root: FakeDirHandle) => Object.fromEntries(root.list().map(p => [p, root.get(p)]));
const TYPES = ['object', 'event', 'narrative'] as const;
const pathsOf = (root: FakeDirHandle, type: ElementType) => root.list().filter(p => p.startsWith(`elements/${type}/`));
const counts = (root: FakeDirHandle) => TYPES.map(k => pathsOf(root, k).length);
const onDisk = (root: FakeDirHandle, id: string): Rec => {
  const all = root.list().filter(p => p.startsWith('elements/')).map(p => JSON.parse(root.get(p)!) as Rec).filter(e => e.id === id);
  expect(all.length, `one file holds ${id}`).toBe(1);
  return all[0];
};
/** The disk is full after `files` more. */
function fullAfter(store: FsFolderStore, files: number) {
  const real = store.createElementVerbatim.bind(store);
  let left = files;
  return vi.spyOn(store, 'createElementVerbatim').mockImplementation(async (...of) => {
    if (left-- <= 0) throw new DOMException('The disk is full.', 'QuotaExceededError');
    return real(...of);
  });
}
/** Taken away by another program, with no word to Atlas. */
async function removeOutside(root: FakeDirHandle, type: ElementType): Promise<void> {
  const dir = await (await root.getDirectoryHandle('elements')).getDirectoryHandle(type);
  await dir.removeEntry(pathsOf(root, type)[0].split('/')[2]);
}

beforeEach(() => { localStorage.clear(); __resetLiveFolderForTests(); });
afterEach(() => { detachSyncEngine(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setFakeFsJitter(null); setActiveStore(null); });

describe('a record that is whole', () => {
  it('is three files as Atlas writes them, in its lists at once and in Records on a Character\'s page', async () => {
    const w = await open();
    const b = w.battle();
    const plain = await w.store.createElement('event', { name: 'A plain one' });
    const hash = location.hash;
    let refreshed = 0;
    let had = getState().data.elements;
    const stop = subscribe(() => { if (getState().data.elements !== had) { had = getState().data.elements; refreshed++; } });
    expect(await ask(b)).toBe('written');
    stop();
    expect(counts(w.root)).toEqual([1, 2, 1]);
    for (const k of TYPES) {
      const { created_at, local_updated_at, type, ...said } = onDisk(w.root, b[k].id);
      expect(type).toBe(k);
      expect(created_at).toBe(local_updated_at);
      expect(said).toEqual(b[k]);
    }
    // the same fields of Atlas's own as an element made by hand has
    const own = (e: Rec) => Object.keys(e).filter(f => !(f in b.event)).sort();
    expect(own(onDisk(w.root, b.event.id))).toEqual(own(onDisk(w.root, plain.id)));
    expect(getState().data.elements.map(e => e.id)).toEqual(expect.arrayContaining(TYPES.map(k => b[k].id)));
    expect(refreshed, 'the lists are drawn anew once').toBe(1);
    expect(location.hash).toBe(hash);
    const { records } = characterRecords(w.bram, getState().data.elements);
    expect(records.map(r => [r.event.id, r.outcome, r.seat])).toEqual([[b.event.id, 'won', 'Rear officer, First Block']]);
  });

  it('asks a linked world\'s sync for one round, after the last file', async () => {
    const w = await open({ state: 'api-linked', api: { world_id: 'srv', api_key: 'key' } } as never);
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    patchSlice('registry', setPin(getState().registry, '1234'));
    attachSyncEngine(getState().registry.worlds[0], w.store);
    await vi.waitFor(() => expect(getCurrentSyncEngine()).toBeTruthy());
    const there: number[][] = [];
    vi.spyOn(getCurrentSyncEngine()!, 'requestPush').mockImplementation(() => { there.push(counts(w.root)); });
    expect(await ask(w.battle())).toBe('written');
    expect(there).toEqual([[1, 1, 1]]);
  });

  it('may leave out what is not always there: a verdict, an outcome, the seats, the people, the field', async () => {
    const w = await open();
    const b = w.battle();
    delete b.object.location;
    for (const f of ['characters', 'locations']) delete b.event[f];
    for (const f of ['outcome', 'seats']) delete b.event.x_record[f];
    delete b.event.x_tangle_battle.verdict;
    b.event.x_tangle_battle.winner = null;
    expect(await ask(b)).toBe('written');
  });

  it('of a day with no turning point is an Event and a chronicle', async () => {
    const w = await open();
    const b = noTrophy(w);
    expect(await ask(b)).toBe('written');
    expect(counts(w.root)).toEqual([0, 1, 1]);
    expect(onDisk(w.root, b.event.id)).not.toHaveProperty('objects');
    expect(characterRecords(w.ada, getState().data.elements).records.length).toBe(1);
    const was = bytes(w.root);
    expect(await ask(b)).toBe('written');
    expect(bytes(w.root)).toEqual(was);
  });

  it('is written once: asked again, and twice at once', async () => {
    const w = await open();
    const b = w.battle();
    const create = vi.spyOn(w.store, 'createElementVerbatim');
    expect(await Promise.all([ask(b), ask(b)])).toEqual(['written', 'written']);
    expect(create).toHaveBeenCalledTimes(3);
    const was = bytes(w.root);
    expect(await ask(b)).toBe('written');
    expect(bytes(w.root)).toEqual(was);
    expect(create).toHaveBeenCalledTimes(3);
  });
});

/**
 * Three records as the game itself prints them (its release 1.15.0's builders), copied whole into
 * `tests/fixtures/tangle-records/`: a day that was won, one with no turning point, one with nobody of the world in it.
 * They hold the two lists together: a field the game adds, or a line this door draws tighter, is red here.
 */
describe('a record as the game prints it', () => {
  const PEOPLE = [1, 2, 3].map(i => `22222222-2222-4222-8222-00000000000${i}`);
  const FIELD = '22222222-2222-4222-8222-000000000020';
  it.each([['won', [1, 1, 1], 'won'], ['no-trope', [0, 1, 1], null], ['nobody', [1, 1, 1], undefined]] as const)('%s', async (name, files, outcome) => {
    const w = await open();
    for (const id of PEOPLE) await w.store.createElement('character', { id, name: `Of the world ${id.slice(-1)}` });
    await w.store.createElement('location', { id: FIELD, name: 'The field' });
    const text = readFileSync(`tests/fixtures/tangle-records/${name}.json`, 'utf8');
    const b = JSON.parse(text) as Battle;
    expect(await recordIntoFolder(WORLD, text)).toBe('written');
    expect(counts(w.root)).toEqual(files);
    for (const k of TYPES) {
      if (b[k] === null) continue;
      const { created_at: _c, local_updated_at: _l, type: _t, ...said } = onDisk(w.root, b[k].id);
      expect(said).toEqual(b[k]);
    }
    const { records } = characterRecords(PEOPLE[0], getState().data.elements);
    expect(records.map(r => [r.event.id, r.outcome, r.seat])).toEqual(outcome === undefined ? [] : [[b.event.id, outcome, 'General']]);
    expect(await recordIntoFolder(WORLD, text)).toBe('written');
    expect(counts(w.root)).toEqual(files);
  });
});

describe('what is not on the list writes nothing', () => {
  /** Each a way to break one line; the last word is why. */
  const BROKEN: Array<[string, (b: Battle & Rec, w: World) => unknown]> = [
    ['a fourth element', b => { b.story = { ...b.narrative, id: fresh() }; }],
    ['two elements', b => { delete (b as Rec).object; }],
    ['no Object, and the Event names one', b => { (b as Rec).object = null; }],
    ['no Object, and it is only missing', b => { delete (b as Rec).object; delete b.event.objects; }],
    ['no Event but null', b => { (b as Rec).event = null; }],
    ['a list in place of the three', b => [b.object, b.event, b.narrative]],
    ['a Character in the Object\'s place', (b, w) => { b.object = { id: fresh(), name: 'Nobody', supertype: 'Chronicle', subtype: 'Tropaion', location: w.field }; }],
    ['a type of its own', b => { b.event.type = 'character'; }],
    ['a strange field', b => { b.event.image_url = 'https://example.com/x.png'; }],
    ['a strange field of ours', b => { b.narrative.atlas_story = '{}'; }],
    ['a server\'s stamp', b => { b.object.server_updated_at = '2026-01-01T00:00:00Z'; }],
    ['a field missing', b => { delete b.narrative.story; }],
    ['supertype Chapter', b => { b.narrative.supertype = 'Chapter'; }],
    ['supertype Message', b => { b.narrative.supertype = 'Message'; }],
    ['subtype page', b => { b.narrative.subtype = 'page'; }],
    ['subtype Battle Story', b => { b.narrative.subtype = 'Battle Story'; }],
    ['another word on the Event', b => { b.event.subtype = 'Siege'; }],
    ['another word on the Object', b => { b.object.supertype = 'Record'; }],
    ['a name that is no text', b => { b.event.name = { toString: 'x' }; }],
    ['a name that is empty', b => { b.event.name = ''; }],
    ['a name that is too long', b => { b.event.name = 'x'.repeat(1_001); }],
    ['half a letter', b => { b.event.name = 'Salt \ud83c'; }],
    ['a NUL', b => { b.narrative.story = 'a\0b'; }],
    ['an id that is a road', b => { b.object.id = '../../../../evil'; b.event.objects = [b.object.id]; }],
    ['an id in capitals', b => { b.narrative.id = b.narrative.id.replace('4000', 'ABCD'); }],
    ['one id for two', b => { b.narrative.id = b.object.id; }],
    ['a trope with a third number', b => { b.object.x_tangle_trope.z = 1; }],
    ['a trope of text', b => { b.object.x_tangle_trope.x = '12'; }],
    ['no tally', b => { delete b.event.x_tangle_battle; }],
    ['a tally with a field more', b => { b.event.x_tangle_battle.note = 'x'; }],
    ['a tally of one side', b => { b.event.x_tangle_battle.sides.pop(); }],
    ['a block with a field more', b => { b.event.x_tangle_battle.units[0].href = 'x'; }],
    ['a verdict nobody knows', b => { b.event.x_tangle_battle.verdict = 'cheated'; }],
    ['fewer than none fallen', b => { b.event.x_tangle_battle.sides[0].fallen = -1; }],
    ['no mark', b => { delete b.event.x_record; }],
    ['another tool\'s mark', b => { b.event.x_record.tool = 'chess'; }],
    ['a time that is none', b => { b.event.x_record.played_at = 'yesterday'; }],
    ['an outcome of two words', b => { b.event.x_record.outcome = 'Won it'; }],
    ['a seat for somebody who was not there', (b, w) => { b.event.characters = [w.ada]; }],
    ['a seat under the name of every object\'s', b => JSON.parse(JSON.stringify(b).replace('"seats":{', '"seats":{"__proto__":"General",'))],
    ['a field under that name', b => JSON.parse(JSON.stringify(b).replace('"event":{', '"event":{"__proto__":{"a":1},'))],
    ['the Event names another Object', b => { b.event.objects = [fresh()]; }],
    ['the Event names none', b => { delete b.event.objects; }],
    ['the chronicle names another Event', b => { b.narrative.events = [fresh()]; }],
    ['the chronicle names two', b => { b.narrative.events.push(fresh()); }],
    ['two fields', (b, w) => { b.event.locations = [w.field, w.field]; }],
    ['another field on the Object', (b, w) => { b.object.location = w.ada; }],
    ['a person twice', (b, w) => { b.event.characters = [w.ada, w.ada, w.bram]; }],
    ['a link of the wrong type', (b, w) => { b.event.characters.push(w.field); }],
    ['a field that is a person', (b, w) => { b.object.location = b.event.locations[0] = w.ada; }],
  ];
  it.each(BROKEN)('%s', async (_, breaks) => {
    const w = await open();
    const b = w.battle();
    const was = bytes(w.root);
    const instead = breaks(b, w);
    expect(await ask(instead ?? b)).toBe('refused');
    expect(bytes(w.root)).toEqual(was);
    // the control: whole, the same is written
    expect(await ask(w.battle())).toBe('written');
    expect(counts(w.root)).toEqual([1, 1, 1]);
  });

  it('text that is no JSON, or nested without end', async () => {
    const w = await open();
    const was = bytes(w.root);
    for (const no of ['', '{', 'null', '7', '"x"', '['.repeat(200_000), '{"object":'.repeat(20_000)]) expect(await recordIntoFolder(WORLD, no)).toBe('refused');
    expect(bytes(w.root)).toEqual(was);
  });

  it('an id that is another element\'s, or another battle\'s: nothing is written over', async () => {
    const w = await open();
    const first = w.battle();
    expect(await ask(first)).toBe('written');
    const was = bytes(w.root);
    const person = w.battle();
    person.object.id = w.ada;
    person.event.objects = [w.ada];
    const other = w.battle();
    other.object = first.object;
    other.event = { ...first.event, x_tangle_battle: { ...first.event.x_tangle_battle, seed: 1 } };
    other.narrative.events = [first.event.id];
    for (const b of [person, other]) expect(await ask(b)).toBe('refused');
    expect(bytes(w.root)).toEqual(was);
  });

  it('logs nothing of its text', async () => {
    const w = await open();
    const said: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...of) => { said.push(of.map(String).join(' ')); });
    fullAfter(w.store, 1);
    const b = w.battle();
    b.event.name = 'SECRET-NAME';
    expect(await ask(b)).toBe('failed');
    expect(said.join('\n')).toContain('QuotaExceededError');
    expect(said.join('\n')).not.toContain('SECRET-NAME');
  });
});

describe('a link to somebody who is no more', () => {
  it('is left out with their seat, and the rest is written', async () => {
    const w = await open();
    const b = w.battle();
    const nobody = fresh();
    b.event.characters.push(nobody);
    b.event.x_record.seats[nobody] = 'General';
    await w.store.deleteElement(w.ada);
    expect(await ask(b)).toBe('written');
    const event = onDisk(w.root, b.event.id);
    expect(event.characters).toEqual([w.bram]);
    expect(event.x_record).toEqual({ ...b.event.x_record, seats: { [w.bram]: 'Rear officer, First Block' } });
    expect([event.locations, onDisk(w.root, b.object.id).location]).toEqual([[w.field], w.field]);
    expect(await ask(b), 'and again, asked for as it was').toBe('written');
  });

  it('the field, and everybody: no link and no seat is left, and no empty one', async () => {
    const w = await open();
    const b = w.battle();
    for (const id of [w.ada, w.bram, w.field]) await w.store.deleteElement(id);
    expect(await ask(b)).toBe('written');
    const event = onDisk(w.root, b.event.id);
    for (const f of ['characters', 'locations']) expect(event).not.toHaveProperty(f);
    expect(event.x_record).not.toHaveProperty('seats');
    expect(event.objects).toEqual([b.object.id]);
    expect(onDisk(w.root, b.object.id)).not.toHaveProperty('location');
  });

  /** Ada's file under another name, by another program that still holds it. */
  function movedAndHeld(w: World) {
    const path = pathsOf(w.root, 'character').find(p => JSON.parse(w.root.get(p)!).id === w.ada)!;
    const dir = (w.root.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle;
    const text = w.root.get(path)!;
    dir.children.delete(path.split('/')[2]);
    w.root.put('elements/character/moved.json', text);
    const file = dir.children.get('moved.json') as FakeFileHandle;
    const read = file.getFile.bind(file);
    // as the app's bridge has it: its size is known, its bytes are refused
    file.getFile = async () => Object.assign(await read(), { text: async () => { throw new DOMException('held', 'NotReadableError'); } });
    return () => { file.getFile = read; };
  }

  it('is not taken for that when a file of theirs is held for a moment: nothing is written, and then with the link', async () => {
    const w = await open();
    const letGo = movedAndHeld(w);
    const b = w.battle();
    const was = bytes(w.root);
    expect(await ask(b)).toBe('failed');
    expect(await w.store.getElement(w.ada), 'the store took her for gone').toBeNull();
    expect(bytes(w.root)).toEqual(was);
    letGo();
    expect(await ask(b)).toBe('written');
    expect(onDisk(w.root, b.event.id).characters).toEqual([w.ada, w.bram]);
  });

  it('nor when a file of that type is damaged; one of another type is no matter', async () => {
    const w = await open();
    await w.store.deleteElement(w.ada);
    w.root.put('elements/event/damaged.json', '<<<<<<< HEAD');
    const b = w.battle();
    w.root.put('elements/character/damaged.json', '<<<<<<< HEAD');
    const was = bytes(w.root);
    expect(await ask(b)).toBe('failed');
    expect(bytes(w.root)).toEqual(was);
    ((w.root.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle).children.delete('damaged.json');
    expect(await ask(b)).toBe('written');
  });

  it('nor when the folder of that type cannot be listed, or the world\'s folder cannot be had again', async () => {
    const w = await open();
    await w.store.deleteElement(w.ada);
    const dir = (w.root.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle;
    const values = dir.values;
    const real = w.store.rescanDisk.bind(w.store);
    // after the store's own look, which would stop at it
    vi.spyOn(w.store, 'rescanDisk').mockImplementation(async o => { const r = await real(o); dir.values = () => { throw new DOMException('no', 'NotReadableError'); }; return r; });
    expect(await ask(w.battle())).toBe('failed');
    dir.values = values;
    vi.restoreAllMocks();
    kept = undefined;
    expect(await ask(w.battle())).toBe('failed');
    kept = w.root;
    expect(await ask(w.battle())).toBe('written');
  });
});

describe('where it cannot be written', () => {
  const nothing = async (w: World, state: string, world = WORLD) => {
    const was = bytes(w.root);
    expect(await ask(w.battle(), world)).toBe(state);
    expect(bytes(w.root)).toEqual(was);
  };
  it('another world is open', async () => nothing(await open(), 'other', 'entry-2'));
  it('no world is open, or one the app keeps to itself', async () => {
    const w = await open();
    patchSlice('active', null as never);
    await nothing(w, 'none');
    await nothing(await open({ where: 'browser' }), 'none');
    await nothing(await open({ demo: true }), 'none');
  });
  it('a view-only world: a read key\'s, and a copy', async () => {
    await nothing(await open({ state: 'api-linked', api: { world_id: 'x', api_key: 'k', read_only: true } }), 'view_only');
    await nothing(await open({ copy_of: { world_id: 'x' } }), 'view_only');
  });
  it('a world that is still being read, or being moved; a pin or a zone in somebody\'s hand', async () => {
    const w = await open();
    patchSlice('data', { loading: true } as never);
    await nothing(w, 'busy');
    patchSlice('data', { loading: false } as never);
    patchSlice('ui', { pinPlacement: { elementId: w.ada } } as never);
    await nothing(w, 'busy');
    patchSlice('ui', { pinPlacement: null } as never);
    document.body.innerHTML = '<div data-zone-draft-overlay></div>';
    await nothing(w, 'busy');
    document.body.innerHTML = '';
    (w.store as unknown as { moving: boolean }).moving = true;
    await nothing(w, 'failed');
  });
  it('its folder is away', async () => {
    const w = await open();
    const b = w.battle();
    const was = bytes(w.root);
    const real = w.root.values;
    w.root.values = () => { throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); };
    expect(await ask(b)).toBe('gone');
    w.root.values = real;
    expect(bytes(w.root)).toEqual(was);
    expect(await ask(b), 'and once it is back').toBe('written');
  });
  it('another world is opened while the folder is looked through', async () => {
    const w = await open();
    const was = bytes(w.root);
    const real = w.store.rescanDisk.bind(w.store);
    vi.spyOn(w.store, 'rescanDisk').mockImplementation(async o => { const r = await real(o); patchSlice('active', { worldId: 'entry-2' } as never); return r; });
    expect(await ask(w.battle())).not.toBe('written');
    expect(bytes(w.root)).toEqual(was);
  });
});

describe('a record that broke off', () => {
  for (const files of [0, 1, 2]) {
    it(`after ${files} of its files: the next asking ends with three, each written once`, async () => {
      const w = await open();
      const b = w.battle();
      const full = fullAfter(w.store, files);
      expect(await ask(b)).toBe('failed');
      full.mockRestore();
      expect(counts(w.root)).toEqual([0, 1, 2].map(i => (i < files ? 1 : 0)));
      expect(getState().data.elements.filter(e => TYPES.some(k => b[k].id === e.id)).length, 'what is there is shown').toBe(files);
      const was = bytes(w.root);
      // between the two one is called otherwise and one is deleted; what is not written yet has lost its links to her
      await w.store.updateElement(w.bram, { name: 'Bram of the Light' });
      await w.store.deleteElement(w.ada);
      b.event.characters = [w.bram];
      delete b.event.x_record.seats[w.ada];
      // an Event that is there has lost its link by Atlas's own delete, and is asked for with it all the same
      const again = files === 2 ? { ...b, event: { ...b.event, characters: [w.ada, w.bram] } } : b;
      const create = vi.spyOn(w.store, 'createElementVerbatim');
      expect(await ask(again)).toBe('written');
      expect(create).toHaveBeenCalledTimes(3 - files);
      expect(counts(w.root)).toEqual([1, 1, 1]);
      if (files > 0) { const [path] = pathsOf(w.root, 'object'); expect(w.root.get(path), 'the first is as it was').toBe(was[path]); }
      expect(onDisk(w.root, b.event.id).characters).toEqual([w.bram]);
      expect(characterRecords(w.bram, getState().data.elements).records.length).toBe(1);
    });
  }

  it('of a day with no turning point, after its first file: gone on with; its Event deleted, not', async () => {
    const w = await open();
    const b = noTrophy(w);
    const full = fullAfter(w.store, 1);
    expect(await ask(b)).toBe('failed');
    full.mockRestore();
    expect(counts(w.root)).toEqual([0, 1, 0]);
    expect(await ask(b)).toBe('written');
    expect(counts(w.root)).toEqual([0, 1, 1]);
    await removeOutside(w.root, 'event');
    const was = bytes(w.root);
    expect(await ask(b)).toBe('removed');
    expect(bytes(w.root)).toEqual(was);
  });

  it('is not whole because its Event is there', async () => {
    const w = await open();
    const b = w.battle();
    const full = fullAfter(w.store, 2);
    await ask(b);
    full.mockRestore();
    expect(await w.store.getElement(b.event.id)).not.toBeNull();
    expect(await w.store.getElement(b.narrative.id)).toBeNull();
    expect(await ask(b)).toBe('written');
    expect(await w.store.getElement(b.narrative.id)).not.toBeNull();
  });

  it('whose last file another program took away is gone on with; whose first, is not', async () => {
    const w = await open();
    const b = w.battle();
    await ask(b);
    await removeOutside(w.root, 'narrative');
    expect(await w.store.getElement(b.narrative.id), 'the store has not seen it').not.toBeNull();
    expect(await ask(b)).toBe('written');
    expect(counts(w.root)).toEqual([1, 1, 1]);
    await removeOutside(w.root, 'object');
    const was = bytes(w.root);
    expect(await ask(b)).toBe('removed');
    expect(bytes(w.root)).toEqual(was);
  });
});

describe('one of the three deleted between two askings', () => {
  for (const k of TYPES) {
    it(`the ${k}, on a plain folder: nothing is written, and a new record is`, async () => {
      const w = await open();
      const b = w.battle();
      expect(await ask(b)).toBe('written');
      await w.store.deleteElement(b[k].id);
      const was = bytes(w.root);
      expect(await ask(b)).toBe('removed');
      expect(bytes(w.root)).toEqual(was);
      expect(await ask(w.battle())).toBe('written');
      expect(counts(w.root)).toEqual(TYPES.map(o => (o === k ? 1 : 2)));
    });
  }

  it('the chronicle made to name another Event, or its mark taken off the Object', async () => {
    const w = await open();
    const b = w.battle();
    await ask(b);
    await w.store.updateElement(b.narrative.id, { events: [] } as Partial<Element>);
    expect(await ask(b)).toBe('removed');
    await w.store.updateElement(b.narrative.id, { events: [b.event.id] } as Partial<Element>);
    expect(await ask(b)).toBe('written');
    await w.store.updateElement(b.object.id, { x_tangle_trope: null } as Partial<Element>);
    expect(await ask(b)).toBe('removed');
  });

  /** A linked world and what its server was sent of the three, in the order it was. */
  async function linked() {
    const w = await open({ state: 'api-linked', api: { world_id: 'x', api_key: 'k' } });
    const client = new FakeOwApiClient();
    client.setClock(clock);
    const engine = new SyncEngine({ folder: w.store, client, policy: 'pause-and-review' });
    await engine.syncNow();
    const sent: string[] = [];
    const create = client.createElement.bind(client), del = client.deleteElement.bind(client);
    client.createElement = async (type, body) => { sent.push(`made ${body.id}`); return create(type, body); };
    client.deleteElement = async (type, id) => { sent.push(`deleted ${id}`); return del(type, id); };
    return { ...w, client, engine, sent };
  }

  it('on a linked world a record goes up after the next round, once', async () => {
    const w = await linked();
    const b = w.battle();
    expect(await ask(b)).toBe('written');
    await w.engine.syncNow();
    await ask(b);
    await w.engine.syncNow();
    expect(w.sent.sort()).toEqual(TYPES.map(k => `made ${b[k].id}`).sort());
    for (const k of TYPES) expect((await w.client.getElement(k, b[k].id))?.name).toBe(b[k].name);
    w.engine.stop();
  });

  for (const k of TYPES) {
    it(`the ${k}, on a linked world: nothing is made there and then deleted`, async () => {
      const w = await linked();
      const b = w.battle();
      await ask(b);
      await w.engine.syncNow();
      w.sent.length = 0;
      await w.store.deleteElement(b[k].id);
      const was = bytes(w.root);
      expect(await ask(b), 'before the round').toBe('removed');
      expect(bytes(w.root)).toEqual(was);
      const next = w.battle();
      expect(await ask(next)).toBe('written');
      await w.engine.syncNow();
      expect(w.sent).toContain(`deleted ${b[k].id}`);
      expect(w.sent).not.toContain(`made ${b[k].id}`);
      for (const o of TYPES) expect(await w.client.getElement(o, next[o].id)).not.toBeNull();
      // the delete is done with, and no word of it is left in the folder
      expect(await w.store.listTombstonesSince(null)).toEqual([]);
      if (k !== 'narrative') expect(await ask(b), 'after the round: a later one is there without it').toBe('removed');
      w.engine.stop();
    });

    it(`the control: the ${k} written once more by the store alone is made there and then deleted`, async () => {
      const w = await linked();
      const b = w.battle();
      await ask(b);
      await w.engine.syncNow();
      w.sent.length = 0;
      await w.store.deleteElement(b[k].id);
      await w.store.createElementVerbatim(k, b[k] as unknown as Element);
      await w.engine.syncNow();
      expect(w.sent.filter(s => s.endsWith(b[k].id))).toEqual([`made ${b[k].id}`, `deleted ${b[k].id}`]);
      w.engine.stop();
    });
  }
});

describe('a close, a switch and a look at the folder while it is written', () => {
  it('leaving the world waits for the last file', async () => {
    const w = await open();
    const b = w.battle();
    const real = w.store.createElementVerbatim.bind(w.store);
    let first!: () => void;
    const begun = new Promise<void>(r => { first = r; });
    vi.spyOn(w.store, 'createElementVerbatim').mockImplementation(async (...of) => { first(); await new Promise(r => setTimeout(r, 30)); return real(...of); });
    const asked = ask(b);
    await begun;
    expect(counts(w.root), 'the control: nothing is there yet').toEqual([0, 0, 0]);
    await flushBeforeLeavingWorld();
    expect(counts(w.root)).toEqual([1, 1, 1]);
    expect(await asked).toBe('written');
  });

  it('a look at the folder begun before it, during it and after it ends, and so does the record', async () => {
    const w = await open();
    setFakeFsJitter(() => new Promise(r => setTimeout(r, Math.random() * 2)));
    const looks = [rescanNow({ force: true })];
    const asked = [ask(w.battle()), ask(w.battle())];
    for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 10)); looks.push(rescanNow({ force: true, full: i % 2 === 0 })); }
    expect(await Promise.all(asked)).toEqual(['written', 'written']);
    await Promise.all(looks);
    setFakeFsJitter(null);
    expect(counts(w.root)).toEqual([2, 2, 2]);
  });
});
