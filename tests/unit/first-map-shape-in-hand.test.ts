/**
 * A shore drawn and not kept yet, and then "Bring a picture" pressed on Home: the picture would take the shore's own
 * map, and its new size would end the drawing. So the shore is shown with its question instead: before anything is
 * chosen, and again before anything is written. With the real right pane, which mounts the map anew at a new size.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import L from 'leaflet';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectory } from '../../src/store/memory-dir';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element } from '../../src/core/types';
import { buildStrandPanel, openHeadLatch, resetStrandTabForTests } from '../../src/middle/home-strand';
import { memory } from '../../src/middle/home-strand-model';
import { mapTabCache } from '../../src/tabs/right/map-tab-cache';
import { mountRightPane } from '../../src/tabs/right/right-pane';
import { cancelDrawing, getActiveDraft, placeMarkerAt, startDrawing } from '../../src/tabs/right/zone-drawing';
import { toastManager } from '../../src/ui/toast-manager';

vi.mock('../../src/ui/image-dims', async orig => ({ ...await orig<object>(), readImageDimsFromFile: async () => ({ w: 1200, h: 800 }) }));
// jsdom draws no canvas: the map draws in SVG.
Object.assign(L.Browser, { canvas: false, svg: true });
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });

const W = 'w-in-hand';
let store: FsFolderStore, host: HTMLElement, unmount: () => void, mapId: string;
const draw = (): void => { host.replaceChildren(buildStrandPanel(W, { alone: true, redraw: draw })); };
const chooser = () => document.querySelector<HTMLInputElement>('[data-role="map-question-file"]');
const field = () => document.querySelector<HTMLInputElement>('[data-role="zone-draft-name"]')!;
const bring = (): void => host.querySelector<HTMLElement>('[data-role="map-question"] [data-act="picture"]')!.click();
const shore = (): void => {
  startDrawing(mapTabCache.get(mapId)!, 'polygon', toastManager);
  for (const [x, y] of [[100, 100], [1500, 100], [700, 1500]]) placeMarkerAt({ x, y }, 2000, 3000);
  field().value = 'Skerrow';
};
const stillThere = async (): Promise<void> => {
  await vi.waitFor(() => expect(getActiveDraft()?.asking).toBe(true));
  expect([getActiveDraft()!.markerCount, field().value, window.location.hash]).toEqual([3, 'Skerrow', `#/w/${W}/map/${mapId}`]);
  expect((await store.listMaps()).map(m => [m.width, m.height, m.image_media_id ?? null])).toEqual([[2000, 3000, null]]);
  expect(await store.listMedia(mapId)).toEqual([]);
};

beforeEach(async () => {
  store = new FsFolderStore({ tabId: 't', disableHeartbeat: true, locks: null } as never);
  await store.open(memoryDirectory() as never);
  setActiveStore(store);
  const inn = await store.createElement('location', { name: 'The inn' });
  const mara = await store.createElement('character', { name: 'Mara', location: inn.id } as Partial<Element>);
  const story = await store.createElement('narrative', { name: 'The salt winter', protagonist: mara.id, locations: [inn.id] } as Partial<Element>);
  mapId = (await store.createMap({ name: 'Grey Shoal', width: 2000, height: 3000 })).id;
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'Grey Shoal', state: 'local-only' }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal', x_strand: { narrative: story.id, character: mara.id, location: inn.id } } } as never);
  patchSlice('ui', { ...getState().ui, rightTabs: [{ kind: 'context' }, { kind: 'map', mapId, label: 'm', worldId: W }], rightActiveIndex: 1 } as never);
  patchSlice('data', { ...getState().data, loading: false, elements: await store.listElements() } as never);
  const tabBar = document.createElement('div'), pane = document.createElement('div');
  host = document.createElement('div');
  document.body.append(host, tabBar, pane);
  unmount = mountRightPane({ tabBar, pane, toasts: toastManager });
  await vi.waitFor(() => expect(mapTabCache.get(mapId)).toBeTruthy());
  await mapTabCache.get(mapId)!.ready;
  openHeadLatch(() => {});
  draw();
});
afterEach(() => { cancelDrawing(); unmount(); resetStrandTabForTests(); setActiveStore(null); mapTabCache.clear(); document.body.innerHTML = ''; window.location.hash = ''; patchSlice('active', null); });

it('a shore in hand: no chooser opens, and it stands on its map with its question and its name', async () => {
  shore();
  bring();
  expect(chooser()).toBeNull();
  await stillThere();
});

it('drawn while the chooser was open: the picture chosen is not written over it', async () => {
  bring();
  const input = chooser()!;
  shore();
  const file = Object.assign(new File(['x'], 'shoal.jpg', { type: 'image/jpeg' }), { arrayBuffer: async () => new Uint8Array([120]).buffer });
  Object.defineProperty(input, 'files', { value: [file] });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(memory.inFlight.size).toBe(0));
  await stillThere();
});
