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
import { writeMapPicture, type PictureTarget } from '../../src/ui/map-picture';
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
  const file = Object.assign(new File(['x'], 'shoal.jpg', { type: 'image/jpeg' }), { arrayBuffer: async () => new Uint8Array([120]).buffer });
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
    expect($('.atlas-home-map-under')!.textContent).toBe('LaterDrawn on paper? Draw makes a new world out of a photo of it.');
    expect($('.atlas-home-map-under a')!.getAttribute('href')).toBe('https://draw.onlyworlds.com');
    expect(document.activeElement).toBe(document.body);
    // The line over the Location's box would ask the same a second time.
    expect(whole.previousElementSibling && $('[data-line-link="create-map"]')).toBeNull();
  });
  it('never in the demo or a view-only world', async () => {
    await world('three', { demo: true });
    expect([$('[data-role="strand-whole"]') !== null, asks()]).toEqual([true, false]);
    await world('three', { copy_of: 'x' } as never);
    expect(asks()).toBe(false);
  });
  it('Later puts it off in this browser, and the Location\'s line asks again', async () => {
    await world();
    press('later');
    draw();
    expect([asks(), $('[data-line-link="create-map"]')?.textContent]).toEqual([false, 'Create a map']);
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
  it('is what Create a map in the Location\'s menu does too', async () => {
    await world();
    [...host.querySelectorAll<HTMLButtonElement>('.atlas-home-strand-menu > button')].find(b => b.textContent === 'Create a map')!.click();
    await idle();
    expect((await store.listMaps()).length).toBe(1);
    expect(document.querySelector('[data-modal="create-map"]')).toBeNull();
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
  it('a try whose Map failed goes on with the picture already there', async () => {
    const file = new File(['x'], 'a.png');
    const to: PictureTarget = { mapId: 'm1', exists: false };
    const fake = { addMedia: vi.fn(async () => ({ id: 'p1' })), createMap: vi.fn().mockRejectedValueOnce(new Error('disk')).mockImplementation(async (m: Partial<WorldMap>) => m), updateMap: vi.fn(async (_: string, m: Partial<WorldMap>) => m) };
    await expect(writeMapPicture(fake as never, to, file, { w: 1, h: 1 })).rejects.toThrow();
    await writeMapPicture(fake as never, to, file, { w: 1, h: 1 }, { name: 'A' });
    await writeMapPicture(fake as never, to, file, { w: 1, h: 1 }, { name: 'B' });
    expect([fake.addMedia.mock.calls.length, fake.createMap.mock.calls.length, fake.updateMap.mock.calls.length]).toEqual([1, 2, 1]);
    expect(fake.updateMap.mock.calls[0]).toEqual(['m1', { name: 'B', image_media_id: 'p1', width: 1, height: 1 }]);
  });
});
