/**
 * "Where is it all?" on Home (`home-map-question.ts`) and what its two doors write (`ui/first-map.ts`,
 * `ui/map-picture.ts`): in the whole line of a three and of a five, one Map for one press and for two, the empty one
 * gone on with, and nothing made of a file that is no picture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectory } from '../../src/store/memory-dir';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldMap, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, openHeadLatch, resetStrandTabForTests } from '../../src/middle/home-strand';
import { memory } from '../../src/middle/home-strand-model';
import { readPicture, writeMapPicture, type PictureTarget } from '../../src/ui/map-picture';
import { toastManager } from '../../src/ui/toast-manager';

const read = vi.hoisted(() => ({ whole: true, dims: { w: 1200, h: 800 } as { w: number; h: number } | null }));
vi.mock('../../src/sync/sync-attach', async orig => ({ ...await orig<object>(), worldWasRead: () => read.whole }));
vi.mock('../../src/ui/image-dims', async orig => ({ ...await orig<object>(), readImageDimsFromFile: async () => read.dims }));

const W = 'w-map-question';
let store: FsFolderStore, host: HTMLElement;
const $ = (sel: string): HTMLElement | null => host.querySelector<HTMLElement>(sel);
const draw = (): void => { host.replaceChildren(buildStrandPanel(W, { alone: true, redraw: draw })); };
const asks = (): boolean => $('[data-role="map-question"]') !== null;
const press = (act: string): void => $(`[data-role="map-question"] [data-act="${act}"]`)!.click();
const put = async (): Promise<void> => { patchSlice('data', { ...getState().data, loading: false, elements: await store.listElements() } as never); draw(); };
const idle = () => vi.waitFor(() => expect(memory.inFlight.size).toBe(0));
/** A file of this many bytes, chosen in the chooser the door opened. */
const choose = (size = 10): void => {
  const input = document.querySelector<HTMLInputElement>('[data-role="map-question-file"]')!;
  // jsdom's File has no arrayBuffer, which the memory files read a Blob through.
  const file = Object.assign(new File(['x'], 'shoal.jpg', { type: 'image/jpeg', lastModified: 1 }), { arrayBuffer: async () => new Uint8Array([120]).buffer });
  Object.defineProperty(file, 'size', { value: size });
  Object.defineProperty(input, 'files', { value: [file] });
  input.dispatchEvent(new Event('change'));
};

async function world(form: 'three' | 'five' = 'three', entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  const inn = await store.createElement('location', { name: 'The inn' });
  const mara = await store.createElement('character', { name: 'Mara', location: inn.id } as Partial<Element>);
  const event = await store.createElement('event', { name: 'The Founding', locations: [inn.id] } as Partial<Element>);
  const story = await store.createElement('narrative', { name: 'The salt winter', protagonist: mara.id, events: [event.id], locations: [inn.id] } as Partial<Element>);
  const x_strand = form === 'three' ? { narrative: story.id, character: mara.id, location: inn.id } : { narrative: story.id, event: event.id, location: inn.id };
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'Grey Shoal', state: 'local-only', ...entry }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal', x_strand } } as never);
  openHeadLatch(() => {});
  await put();
}

beforeEach(async () => {
  store = new FsFolderStore({ tabId: 't', disableHeartbeat: true, locks: null } as never);
  await store.open(memoryDirectory() as never);
  setActiveStore(store);
  host = document.createElement('div');
  document.body.append(host);
  read.whole = true; read.dims = { w: 1200, h: 800 };
});
afterEach(() => {
  window.location.hash = '';
  resetStrandTabForTests(); setActiveStore(null); vi.restoreAllMocks(); localStorage.clear(); document.body.innerHTML = '';
  patchSlice('active', null); patchSlice('data', { ...getState().data, elements: [] } as never);
});

describe('the question', () => {
  for (const form of ['three', 'five'] as const) it(`heads the whole line of a ${form}, two doors of one kind, and takes no focus`, async () => {
    await world(form);
    const whole = $('[data-role="strand-whole"]')!;
    expect(whole.firstElementChild).toBe($('[data-role="map-question"]'));
    expect([...whole.querySelectorAll('.atlas-home-door')].map(d => d.querySelector('.atlas-home-door-words')!.textContent)).toEqual([
      'Draw its map With a finger or the mouse. A shore is enough.', 'Bring a picture A map you have, as a photo or a file.',
    ]);
    expect($('.atlas-home-map-under')!.textContent).toBe('Want to fly over it? In Draw you draw by hand or from a photo, and see the land from the air. It comes as a new world, or into one you have on onlyworlds.com.');
    expect($('.atlas-home-map-under a')!.getAttribute('href')).toBe('https://draw.onlyworlds.com');
    expect(document.activeElement).toBe(document.body);
  });
  it('never in the demo or a view-only world', async () => {
    await world('three', { demo: true });
    expect([$('[data-role="strand-whole"]') !== null, asks()]).toEqual([true, false]);
    await world('three', { copy_of: 'x' } as never);
    expect(asks()).toBe(false);
  });
  it('Later puts it off in this browser; the Location\'s line keeps both ways', async () => {
    await world();
    press('later');
    draw();
    expect([asks(), $('[data-line-link="draw-map"]')?.textContent]).toEqual([false, 'Draw its map']);
    openHeadLatch(() => {}); draw();
    expect(asks()).toBe(false);
  });
  it('a world read only after its whole line stood is asked at Home\'s next opening, so nothing on it moves', async () => {
    read.whole = false;
    await world();
    expect(asks()).toBe(false);
    read.whole = true; draw();
    expect(asks()).toBe(false);
    openHeadLatch(() => {}); draw();
    expect(asks()).toBe(true);
  });
});

describe('Draw its map', () => {
  it('two quick presses make one Map, named after the world, with no push; every act is held meanwhile', async () => {
    await world();
    const create = vi.spyOn(store, 'createMap');
    const door = $('[data-act="draw"]') as HTMLButtonElement;
    door.click(); door.click();
    expect(door.disabled).toBe(true);
    await idle();
    expect(create).toHaveBeenCalledTimes(1);
    const maps = await store.listMaps();
    expect(maps.map(m => [m.name, m.width, m.height, m.image_url ?? null])).toEqual([['Grey Shoal', 2000, 2000, null]]);
    expect(window.location.hash).toBe(`#/w/${W}/map/${maps[0].id}`);
    // Left before anything was drawn: asked again, and the same Map opens.
    window.location.hash = `#/w/${W}`; await put();
    expect(asks()).toBe(true);
    press('draw'); await idle();
    expect([(await store.listMaps()).length, window.location.hash]).toEqual([1, `#/w/${W}/map/${maps[0].id}`]);
    await store.createMarker({ map_id: maps[0].id, x: 1, y: 1 }); await put();
    expect(asks()).toBe(false);
  });
  it('is what the Location\'s menu does too', async () => {
    await world();
    [...host.querySelectorAll<HTMLButtonElement>('.atlas-home-strand-menu > button')].find(b => b.textContent === 'Draw its map')!.click();
    await idle();
    expect((await store.listMaps()).length).toBe(1);
    expect(document.querySelector('[data-modal="create-map"]')).toBeNull();
  });
  it('the list can\'t be read back after the Map is made: the next press goes on with that one', async () => {
    for (const door of ['draw', 'picture'] as const) {
      await world();
      const list = store.listElements.bind(store);
      let reads = 0;
      store.listElements = (async (t: never) => { if (t === undefined && ++reads === 2) throw new Error('read'); return list(t); }) as never;
      const go = async () => { press(door); if (door === 'picture') choose(); await idle(); };
      await go();
      expect(asks()).toBe(true);
      await go();
      expect((await store.listMaps()).length).toBe(1);
      store.listElements = list;
      for (const m of await store.listMaps()) await store.deleteMap(m.id);
      window.location.hash = '';
    }
  });
  it('a write that fails is said, and the door can be pressed again', async () => {
    await world();
    vi.spyOn(store, 'createMap').mockRejectedValueOnce(new Error('disk'));
    const said = vi.spyOn(toastManager, 'show');
    press('draw'); await idle();
    expect(said).toHaveBeenCalled();
    expect((($('[data-act="draw"]')) as HTMLButtonElement).disabled).toBe(false);
    press('draw'); await idle();
    expect((await store.listMaps()).length).toBe(1);
  });
});

describe('Bring a picture', () => {
  it('the chooser closed changes nothing', async () => {
    await world();
    press('picture');
    document.querySelector('[data-role="map-question-file"]')!.dispatchEvent(new Event('cancel'));
    expect([document.querySelector('[data-role="map-question-file"]'), memory.inFlight.size, await store.listMaps()]).toEqual([null, 0, []]);
    expect((($('[data-act="draw"]')) as HTMLButtonElement).disabled).toBe(false);
  });
  it('a picture chosen while the other door still writes makes no second Map', async () => {
    await world();
    press('picture');
    press('draw'); choose(); await idle();
    expect((await store.listMaps()).map(m => m.image_media_id ?? null)).toEqual([null]);
  });
  it('one Map in one write, its picture there before it', async () => {
    await world();
    const order: string[] = [];
    const [add, create, update] = [vi.spyOn(store, 'addMedia'), vi.spyOn(store, 'createMap'), vi.spyOn(store, 'updateMap')];
    press('picture'); choose(); await idle();
    if (add.mock.invocationCallOrder[0] < create.mock.invocationCallOrder[0]) order.push('picture', 'Map');
    expect([order, create.mock.calls.length, update.mock.calls.length]).toEqual([['picture', 'Map'], 1, 0]);
    const [map] = await store.listMaps();
    expect(map).toMatchObject({ name: 'Grey Shoal', width: 1200, height: 800, image_media_id: (await store.listMedia(map.id))[0].id });
    await put();
    expect(asks()).toBe(false);
  });
  it('the one empty Map takes it, with its size, and keeps its name', async () => {
    await world();
    const empty = await store.createMap({ name: 'My map', width: 2000, height: 4000 }); await put();
    press('picture'); choose(); await idle();
    const maps = await store.listMaps();
    expect(maps.map(m => [m.id, m.name, m.width, m.height, !!m.image_media_id])).toEqual([[empty.id, 'My map', 1200, 800, true]]);
  });
  it('a file that is no picture, or one too large, makes nothing and says why under the doors', async () => {
    await world();
    read.dims = null;
    press('picture'); choose(); await idle();
    expect($('[data-role="map-question-refused"]')!.textContent).toBe("That file can't be read as a picture. No map was made.");
    read.dims = { w: 0, h: 0 };
    press('picture'); choose(); await idle();
    expect($('[data-role="map-question-refused"]')!.textContent).toContain("can't be read");
    press('picture'); choose(23 * 1024 * 1024); await idle();
    expect($('[data-role="map-question-refused"]')!.textContent).toBe("That picture is 23 MB, and a map's picture can be up to 15 MB. No map was made.");
    expect([await store.listMaps(), window.location.hash]).toEqual([[], '']);
  });
  it('a Map somebody set up on purpose is left as it is: the picture and the drawing get one of their own', async () => {
    const own = { description: 'to be drawn by Ana, 1 unit = 1 m', created_by: 'member-ana', parent_map: 'x', background_color: '#123' };
    for (const [door, more] of [['picture', { description: own.description }], ['picture', { created_by: own.created_by }], ['picture', { parent_map: 'x' }], ['draw', { background_color: '#123' }]] as const) {
      await world('three', { api: { member_role: 'owner' } } as never);
      const theirs = await store.createMap({ name: 'The deep levels', width: 5000, height: 3000, ...more } as never); await put();
      const before = JSON.stringify(await store.getMap(theirs.id));
      press(door); if (door === 'picture') choose(); await idle();
      expect(JSON.stringify(await store.getMap(theirs.id))).toBe(before);
      const made = (await store.listMaps()).filter(m => m.id !== theirs.id);
      expect(made.map(m => [m.name, !!m.image_media_id])).toEqual([['Grey Shoal', door === 'picture']]);
      for (const m of await store.listMaps()) await store.deleteMap(m.id);
      window.location.hash = '';
    }
  });
  it('asked inside the write: a Map that got a picture meanwhile keeps it', async () => {
    await world();
    const m = await store.createMap({ name: 'M', width: 5000, height: 3000 }); await put();
    const add = store.addMedia.bind(store);
    store.addMedia = async (...a: Parameters<typeof add>) => { if (a[0] === m.id) await store.updateMap(m.id, { image_url: 'https://x.test/y.png', width: 4000, height: 4000 }); return add(...a); };
    press('picture'); choose(); await idle();
    expect(await store.getMap(m.id)).toMatchObject({ image_url: 'https://x.test/y.png', width: 4000, height: 4000 });
    expect((await store.getMap(m.id))!.image_media_id ?? null).toBeNull();
    expect((await store.listMaps()).length).toBe(2);
  });
  it('nor when a Pin came onto it while the picture was put into the world', async () => {
    await world();
    const m = await store.createMap({ name: 'M', width: 5000, height: 3000 }); await put();
    const add = store.addMedia.bind(store);
    store.addMedia = async (...a: Parameters<typeof add>) => { if (a[0] === m.id) await store.createPin({ map_id: m.id, element_id: 'x', element_type: 'location', x: 3900, y: 2900 }); return add(...a); };
    press('picture'); choose(); await idle();
    expect(await store.getMap(m.id)).toMatchObject({ width: 5000, height: 3000 });
    expect((await store.listMaps()).filter(x => x.id !== m.id).map(x => x.width)).toEqual([1200]);
  });
  it('a door that passed over somebody\'s own empty Map is asked for again, and goes on with the one it made', async () => {
    await world();
    await store.createMap({ name: 'The deep levels', description: 'to be drawn by Ana', width: 5000, height: 3000 }); await put();
    press('draw'); await idle();
    const [made] = (await store.listMaps()).filter(m => m.name === 'Grey Shoal');
    window.location.hash = `#/w/${W}`; await put();
    // The question holds both presses, so the Location's box leaves them out.
    expect([asks(), $('[data-line-link="draw-map"]') !== null]).toEqual([true, false]);
    press('draw'); await idle();
    expect([(await store.listMaps()).length, window.location.hash]).toEqual([2, `#/w/${W}/map/${made.id}`]);
  });
  it('another world opened while the store is asked: nothing is made in the one left', async () => {
    for (const door of ['draw', 'picture'] as const) {
      await world();
      const list = store.listElements.bind(store);
      const other = new FsFolderStore({ tabId: 'o', disableHeartbeat: true, locks: null } as never);
      await other.open(memoryDirectory() as never);
      store.listElements = (async (t: never) => { if (t === undefined) { setActiveStore(other); patchSlice('active', { worldId: 'w-other', meta: { id: 'w-other', name: 'Other' } } as never); } return list(t); }) as never;
      press(door); if (door === 'picture') choose(); await idle();
      expect([(await store.listMaps()).length, (await other.listMaps()).length], door).toEqual([0, 0]);
      store.listElements = list; setActiveStore(store);
    }
  });
  it('a linked world not read yet, with no Map here: neither the line nor the menu says a word of one; read, both do', async () => {
    read.whole = false;
    await world();
    const says = () => [$('[data-slot="location"] [data-role="strand-line"]') !== null, [...host.querySelectorAll('[data-slot="location"] .atlas-home-strand-menu > button')].map(b => b.textContent).filter(t => /map|picture/.test(t!))];
    expect(says()).toEqual([false, []]);
    read.whole = true; draw();
    expect(says()).toEqual([true, ['Draw its map', 'Bring a picture']]);
    // A Map that is here is known, read or not.
    read.whole = false;
    await store.createMap({ name: 'M', image_url: 'https://x.test/a.png' }); await put();
    expect(says()).toEqual([true, ['Pin it on a map']]);
  });
  it('the same picture tried again after a failed Map is kept once', async () => {
    await world();
    const make = store.createMap.bind(store), add = vi.spyOn(store, 'addMedia');
    let i = 0;
    store.createMap = async d => { if (i++ < 2) throw new Error('disk'); return make(d); };
    for (let k = 0; k < 3; k++) { press('picture'); choose(); await idle(); }
    const maps = await store.listMaps();
    expect([maps.length, add.mock.calls.length, (await store.listMedia(maps[0].id)).length]).toEqual([1, 1, 1]);
  });
  it('from the Location\'s line, before the strand is whole: refused on the panel\'s own line, then one Map', async () => {
    await world();
    patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal', x_strand: { character: null, location: (await store.listElements('location'))[0].id } } } as never);
    draw();
    expect(asks()).toBe(false);
    const bring = () => $('[data-line-link="bring-picture"]')!.click();
    read.dims = null;
    bring(); choose(); await idle();
    expect($('[data-role="strand-say"]')!.textContent).toBe("That file can't be read as a picture. No map was made.");
    read.dims = { w: 1200, h: 800 };
    bring(); choose(); await idle();
    expect((await store.listMaps()).map(m => m.width)).toEqual([1200]);
  });
  it('a drawing in lines that says no size takes the square, whatever a browser makes up', async () => {
    const svg = (text: string): File => Object.assign(new File([text], 'shoal.svg', { type: 'image/svg+xml' }), { text: async () => text });
    const ns = 'xmlns="http://www.w3.org/2000/svg"';
    for (const made of [{ w: 300, h: 150 }, { w: 0, h: 0 }]) {
      read.dims = made;
      expect(await readPicture(svg(`<svg ${ns} viewBox="0 0 10 10"/>`))).toEqual({ w: 2000, h: 2000 });
      expect(await readPicture(svg(`<svg ${ns} width="100%" height="100%"/>`))).toEqual({ w: 2000, h: 2000 });
    }
    read.dims = { w: 640, h: 480 };
    expect(await readPicture(svg(`<svg ${ns} width="640" height="480"/>`))).toEqual({ w: 640, h: 480 });
    read.dims = null;
    expect(await readPicture(svg('no drawing'))).toBeNull();
  });
  it('a try whose Map failed goes on with the picture already there', async () => {
    const file = new File(['x'], 'a.png');
    const to: PictureTarget = { mapId: 'm1', exists: false };
    const fake = { addMedia: vi.fn(async () => ({ id: 'p1' })), getMediaBlob: async () => new Blob(['x']), createMap: vi.fn().mockRejectedValueOnce(new Error('disk')).mockImplementation(async (m: Partial<WorldMap>) => m), updateMap: vi.fn(async (_: string, m: Partial<WorldMap>) => m) };
    await expect(writeMapPicture(fake as never, to, file, { w: 1, h: 1 })).rejects.toThrow();
    await writeMapPicture(fake as never, to, file, { w: 1, h: 1 }, { name: 'A' });
    await writeMapPicture(fake as never, to, file, { w: 1, h: 1 }, { name: 'B' });
    expect([fake.addMedia.mock.calls.length, fake.createMap.mock.calls.length, fake.updateMap.mock.calls.length]).toEqual([1, 2, 1]);
    expect(fake.updateMap.mock.calls[0]).toEqual(['m1', { name: 'B', image_media_id: 'p1', width: 1, height: 1 }]);
  });
});
