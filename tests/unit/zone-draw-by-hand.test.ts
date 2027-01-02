/**
 * Drawing on a real Leaflet map and keeping into the real store: a second finger, a cancelled stroke, the question and
 * its keys, a Keep pressed twice or failing at any of its writes, and the bar after it with the strand's Location.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import L from 'leaflet';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectory } from '../../src/store/memory-dir';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { notePress, resetLastPointerForTests } from '../../src/core/last-pointer';
import { escapeOwned } from '../../src/core/escape-mark';
import { defaultRegistry, type Element } from '../../src/core/types';
import { installPlacementHintWatcher } from '../../src/tabs/right/map-placement-hint';
import { mapTabCache, type MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';
import { askAfterPin, barActs, closeMapBar, placedFromBar } from '../../src/tabs/right/map-after-bar';
import { holdArea } from '../../src/tabs/right/map-area-question';
import { togglePutting } from '../../src/tabs/right/map-put-location';
import { cancelDrawing, disposeDraftForMap, getActiveDraft, placeMarkerAt, startDrawing, undoLast } from '../../src/tabs/right/zone-drawing';

(L.Browser as unknown as { svg: boolean }).svg = true;
// A desk's width: the map stands beside the page, in no drawer.
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
const W = 'w1';
const toasts = { info: vi.fn(), success: vi.fn(), error: vi.fn(), show: vi.fn(), problem: vi.fn() } as never;
let store: FsFolderStore, entry: MapTabCacheEntry, map: L.Map, box: HTMLElement, mapId: string;
let now = 0;
let hand = 'touch';

const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);
const press = (sel: string): void => { const b = $(sel); if (!b) throw new Error(`nothing at ${sel}`); b.click(); };
const act = (a: string): string => `[data-zone-draft-overlay] [data-action="${a}"]`;
const pointer = (type: string, x: number, y: number, id = 1): void => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(e, { pointerId: { value: id }, isPrimary: { value: id === 1 }, pointerType: { value: hand }, timeStamp: { value: now } });
  box.dispatchEvent(e);
};
type At = [number, number];
const island = (n = 120, r = 120): At[] => Array.from({ length: n }, (_, i) => {
  const t = (i / n) * Math.PI * 1.9; const k = r * (1 + 0.15 * Math.sin(9 * t) + 0.06 * Math.sin(23 * t));
  return [170 + k * Math.cos(t), 300 + k * Math.sin(t)];
});
const stroke = (at: At[], end = 'pointerup'): void => { pointer('pointerdown', ...at[0]); now += 400; for (const p of at.slice(1)) pointer('pointermove', ...p); pointer(end, ...at[at.length - 1]); };
const key = (target: HTMLElement, k: string): KeyboardEvent => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); target.dispatchEvent(e); return e; };
const count = (): number => getActiveDraft()?.markerCount ?? -1;
const field = (): HTMLInputElement => $<HTMLInputElement>('[data-role="zone-draft-name"]')!;
const asking = (): boolean => getActiveDraft()?.asking ?? false;
const says = (): string => $('.atlas-zone-draft-say')?.textContent ?? '';
const bar = (): string | null => $('[data-role="map-bar"] .atlas-map-bar-says')?.textContent ?? null;
const acts = (): string[] => [...document.querySelectorAll('[data-role="map-bar"] .atlas-map-bar-acts > button')].map(b => b.textContent!);
const kept = async (): Promise<[number, number]> => [(await store.listZones()).length, (await store.listMarkers()).length];
const refresh = async (): Promise<void> => { patchSlice('data', { ...getState().data, loading: false, elements: await store.listElements() } as never); };

beforeAll(() => installPlacementHintWatcher());
beforeEach(async () => {
  store = new FsFolderStore({ tabId: 't', disableHeartbeat: true, locks: null } as never);
  await store.open(memoryDirectory() as never);
  setActiveStore(store);
  mapId = (await store.createMap({ name: 'Grey Shoal', width: 2000, height: 3000 })).id;
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'Grey Shoal', state: 'local-only' }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal' } } as never);
  patchSlice('ui', { ...getState().ui, pinPlacement: null, rightTabs: [{ kind: 'context' }, { kind: 'map', mapId, label: 'm', worldId: W }], rightActiveIndex: 1 } as never);
  await refresh();
  const wrapper = document.createElement('div'), toolbar = document.createElement('div');
  box = document.createElement('div');
  box.className = 'atlas-map-canvas-container';
  box.tabIndex = 0;
  wrapper.append(toolbar, box);
  document.body.append(wrapper);
  Object.defineProperties(box, { clientWidth: { value: 340 }, clientHeight: { value: 600 }, offsetWidth: { value: 340 }, offsetHeight: { value: 600 } });
  box.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 600, width: 340, height: 600, x: 0, y: 0, toJSON: () => null });
  map = L.map(box, { crs: L.CRS.Simple, zoomSnap: 0.25, minZoom: -4, maxZoom: 4, zoomAnimation: false }).setView([1500, 1000], -2.5);
  entry = { mapId, worldId: W, wrapper, container: box, toolbar, manager: { getMap: () => map, getConfig: () => ({ canvasWidth: 2000, canvasHeight: 3000 }) } } as never;
  mapTabCache.set(mapId, entry);
  notePress('touch');
  startDrawing(entry, 'polygon', toasts);
});
afterEach(() => { hand = 'touch'; cancelDrawing(); closeMapBar(); mapTabCache.clear(); map.remove(); document.body.innerHTML = ''; resetLastPointerForTests(); vi.clearAllMocks(); });

describe('strokes', () => {
  it('a finger draws from the first touch; the island is its outline alone, and Undo takes it whole', () => {
    stroke(island());
    expect(count()).toBeGreaterThan(12);
    expect(box.querySelectorAll('.atlas-zone-draft-marker')).toHaveLength(0);
    undoLast();
    expect(count()).toBe(0);
  });
  it('a second finger at once drops the stroke and leaves the pinch; late, it changes nothing and brings none', () => {
    const p = island();
    pointer('pointerdown', ...p[0]); now += 100;
    p.slice(1, 80).forEach(q => pointer('pointermove', ...q));
    pointer('pointerdown', 20, 20, 2);
    expect(map.touchZoom.enabled()).toBe(true);
    p.slice(80).forEach(q => pointer('pointermove', ...q)); pointer('pointerup', ...p[119]);
    expect(count()).toBe(0);
    pointer('pointerdown', ...p[0]); now += 600;
    p.slice(1, 80).forEach(q => pointer('pointermove', ...q));
    pointer('pointerdown', 20, 20, 2);
    expect(map.touchZoom.enabled()).toBe(false);
    pointer('pointerup', 20, 20, 2);
    p.slice(80).forEach(q => pointer('pointermove', ...q)); pointer('pointerup', ...p[119]);
    expect(count()).toBeGreaterThan(12);
    expect(map.touchZoom.enabled()).toBe(true);
  });
  it('a cancelled stroke that is a shape lands', () => {
    stroke(island(), 'pointercancel');
    expect(count()).toBeGreaterThan(12);
    expect(asking()).toBe(true);
  });
  it('a stroke that is none leaves nothing, and the click after it places nothing', () => {
    stroke([[100, 100], [104, 100], [108, 100], [112, 100], [114, 100]]);
    placeMarkerAt({ x: 700, y: 700 }, 2000, 3000);
    expect(count()).toBe(0);
  });
  it('one that left the map says so; the next that did not, no longer', () => {
    stroke(island(160, 230));
    expect(says()).toBe('Part of that lay outside the map.');
    press(act('again'));
    expect(says()).toBe('');
  });
  it('Area and Line turn the shape in hand, from the strip and from the toolbar', () => {
    stroke(island());
    const n = count();
    startDrawing(entry, 'line', toasts);
    expect([getActiveDraft()!.mode, count(), asking()]).toEqual(['line', n, true]);
    expect(field().placeholder).toBe('a road, a river, a border');
    startDrawing(entry, 'line', toasts); // the lit button again
    expect(count()).toBe(n);
    key(document.body, 'Escape');
    press(act('shape-polygon'));
    expect([getActiveDraft()!.mode, count(), field().placeholder]).toEqual(['polygon', n, 'an island, a wood, a kingdom']);
  });
});

describe('its name', () => {
  it('is asked when a stroke lands, with no focus taken; another stroke goes on, and the typed name stays', () => {
    stroke(island(60));
    const n = count();
    expect(asking()).toBe(true);
    expect(document.activeElement).toBe(document.body);
    field().value = 'Skerrow';
    stroke(island(60, 60));
    expect(count()).toBeGreaterThan(n);
    expect([asking(), field().value]).toEqual([true, 'Skerrow']);
    // A tap beside the buttons is no corner of the island.
    const both = count();
    now += 1000;
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    placeMarkerAt({ x: 1900, y: 100 }, 2000, 3000);
    expect(count()).toBe(both);
    vi.restoreAllMocks();
  });
  it('Escape in the field lets the caret go; elsewhere it closes the question, then the drawing, and the drawer hears of neither', () => {
    stroke(island());
    const n = count();
    field().value = 'Skerrow';
    field().focus();
    expect(escapeOwned(key(field(), 'Escape'))).toBe(true);
    expect([document.activeElement === field(), asking(), count()]).toEqual([false, true, n]);
    expect(escapeOwned(key(document.body, 'Escape'))).toBe(true);
    expect([asking(), count()]).toEqual([false, n]);
    press(act('finish'));
    expect(asking()).toBe(true);
    key(document.body, 'Escape'); field().blur(); key(document.body, 'Escape'); key(document.body, 'Escape');
    expect(getActiveDraft()).toBeNull();
  });
  it('Enter on a button elsewhere is the button\'s; on the map it asks the name, then goes to the field', () => {
    const b = document.createElement('button'); document.body.append(b); b.focus();
    expect(key(b, 'Enter').defaultPrevented).toBe(false);
    expect((toasts as unknown as { info: ReturnType<typeof vi.fn> }).info).not.toHaveBeenCalled();
    for (const [x, y] of [[100, 100], [1500, 100], [700, 1500]]) placeMarkerAt({ x, y }, 2000, 3000);
    expect(asking()).toBe(false);
    // Asked by a key, the caret goes into the name: what is typed next is the name, and no key of the map's.
    key(box, 'Enter');
    expect([asking(), document.activeElement === field()]).toEqual([true, true]);
    // Let go by Escape, a second Enter on the map brings it back.
    field().blur(); box.focus(); key(box, 'Enter');
    expect(document.activeElement).toBe(field());
  });
  it('a mouse has the caret in the name when the question comes, and after each stroke that goes on; a finger never', () => {
    expect(document.activeElement).toBe(document.body);
    hand = 'mouse';
    stroke(island(60));
    expect(document.activeElement).toBe(field());
    box.focus();
    stroke(island(60, 60));
    expect(document.activeElement).toBe(field());
    press(act('again'));
    hand = 'touch';
    field().blur();
    stroke(island(60));
    stroke(island(60, 60));
    expect([asking(), document.activeElement === field()]).toEqual([true, false]);
  });
  it('its keys turn nothing while the name is asked: "Island" typed beside the field leaves an area an area', async () => {
    const { wireMapInteractions } = await import('../../src/tabs/right/map-tab-interactions');
    const manager = { ...entry.manager, on: () => {}, fitToCanvas: () => {} };
    wireMapInteractions({ entry, manager, container: box, tooltip: document.createElement('div'), width: 2000, height: 3000, mapId, toasts } as never);
    key(box, 'l');
    expect(getActiveDraft()!.mode).toBe('line');
    key(box, 'z');
    stroke(island());
    for (const c of 'Island zoo') key(box, c);
    expect([getActiveDraft()!.mode, asking()]).toEqual(['polygon', true]);
  });
  it('Escape in a field with nothing in it closes the question at once and leaves the shape; the next ends the drawing', () => {
    hand = 'mouse';
    stroke(island());
    const n = count();
    expect(document.activeElement).toBe(field());
    expect(escapeOwned(key(field(), 'Escape'))).toBe(true);
    expect([asking(), count()]).toEqual([false, n]);
    key(document.body, 'Escape');
    expect(getActiveDraft()).toBeNull();
  });
  it('a page that gets shorter is a keyboard under a finger, and only a smaller window under a mouse', () => {
    const tall = window.innerHeight;
    const shorter = (by: number): void => { Object.defineProperty(window, 'innerHeight', { configurable: true, value: tall - by }); window.dispatchEvent(new Event('resize')); };
    try {
      for (const [by, moves] of [['mouse', false], ['touch', true]] as const) {
        hand = by;
        stroke(island());
        field().focus();
        map.setView([1500, 1000], -1, { animate: false });
        field().blur(); field().focus();
        shorter(200);
        expect(map.getZoom() !== -1, by).toBe(moves);
        shorter(0);
        press(act('again'));
        map.setView([1500, 1000], -2.5, { animate: false });
      }
    } finally { shorter(0); }
  });
  it('a stroke is read at the zoom it began at, however deep the wheel went under it', () => {
    hand = 'mouse';
    const points = (deeper: boolean): number => {
      map.setView([1500, 1000], -2.5, { animate: false });
      const p = island(400).map(([x, y], i): At => [x + 1.5 * Math.sin(i * 0.8), y + 1.5 * Math.cos(i * 1.3)]);
      pointer('pointerdown', ...p[0]); now += 400;
      const m = 320;
      for (const q of p.slice(1, m)) pointer('pointermove', ...q);
      if (deeper) map.setZoomAround(map.containerPointToLatLng(p[m - 1]), 1.5, { animate: false });
      pointer('pointerup', ...p[m - 1]);
      const n = count();
      press(act('again'));
      return n;
    };
    expect(points(true)).toBe(points(false));
  });
  it('Undo stands beside it: the last stroke goes; with none left the strip is back and the name kept', () => {
    stroke(island(60));
    const n = count();
    field().value = 'Skerrow';
    stroke(island(60, 60));
    press(act('ask-undo'));
    expect([count(), asking(), field().value]).toEqual([n, true, 'Skerrow']);
    press(act('ask-undo'));
    expect([count(), asking(), field().value]).toEqual([0, false, 'Skerrow']);
    stroke(island(60));
    expect([asking(), field().value]).toEqual([true, 'Skerrow']);
  });
  it('a shape under another tab hears no key, and whose Escape it is keeps it', () => {
    stroke(island());
    const n = count();
    patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 });
    expect([escapeOwned(key(document.body, 'Escape')), asking(), count()]).toEqual([false, true, n]);
    key(document.body, 'Escape');
    expect(count()).toBe(n);
  });
  it('the strip turns to the other hand only once the press on it is through', async () => {
    const strip = $('[data-zone-draft-overlay]')!;
    strip.querySelector('[data-action="shape-line"]')!.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true }), { pointerType: 'mouse' }));
    expect(strip.classList.contains('is-finger')).toBe(true);
    press(act('shape-line'));
    await wait(5);
    expect([strip.classList.contains('is-finger'), getActiveDraft()!.mode]).toEqual([false, 'line']);
    // A press anywhere else turns it at once: nothing of it lies under that.
    notePress('touch');
    expect(strip.classList.contains('is-finger')).toBe(true);
  });
  it('Again drops the shape and keeps the drawing and the name; Put a Location waits for the name', () => {
    stroke(island());
    const n = count();
    togglePutting(mapId);
    expect([getState().ui.pinPlacement, count()]).toEqual([null, n]);
    field().value = 'Skerrow';
    press(act('again'));
    expect([count(), asking(), field().value]).toEqual([0, false, 'Skerrow']);
    togglePutting(mapId);
    expect([getState().ui.pinPlacement?.elementId, getActiveDraft()]).toEqual([null, null]);
  });
});

describe('Keep', () => {
  it('writes the Zone and its Markers under the typed name, once for two presses; what is drawn meanwhile is no part of it', async () => {
    stroke(island());
    const n = count();
    field().value = '  Skerrow ';
    const slow = store.createMarker.bind(store);
    store.createMarker = async d => { await wait(1); return slow(d); };
    press(act('keep')); press(act('keep'));
    $('[data-face="ask"]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    stroke(island(60, 40)); placeMarkerAt({ x: 5, y: 5 }, 2000, 3000); cancelDrawing();
    expect(count()).toBe(n);
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    expect(await kept()).toEqual([1, n]);
    const [zone] = await store.listZones();
    expect(zone).toMatchObject({ name: 'Skerrow', shape: 'polygon', supertype: 'polygon' });
    expect((await store.listMarkers()).map(m => m.order).sort((a, b) => a! - b!)).toEqual(Array.from({ length: n }, (_, i) => i));
    expect([getActiveDraft(), bar(), window.location.hash, getState().ui.selectedElementId]).toEqual([null, 'Skerrow is on the map.', '', null]);
  });
  it('the empty field suggests what one may have drawn, and is still asked as "What is this?"; kept so, the shape takes the numbered name', async () => {
    const formName = async (): Promise<string> => {
      press(act('more'));
      await vi.waitFor(() => expect($('[data-modal="zone-create"]')).not.toBeNull());
      const name = $<HTMLInputElement>('[data-role="zone-create-name"]')!.value;
      press('[data-modal="zone-create"] [data-action="cancel"]');
      await vi.waitFor(() => expect($('[data-modal="zone-create"]')).toBeNull());
      return name;
    };
    for (const [mode, suggests, first, second] of [
      ['polygon', 'an island, a wood, a kingdom', 'New zone', 'New zone (2)'],
      ['line', 'a road, a river, a border', 'New line', 'New line (2)'],
    ] as const) {
      for (const name of [first, second]) {
        startDrawing(entry, mode, toasts);
        stroke(island());
        expect([field().placeholder, field().value, field().labels![0].textContent, field().getAttribute('aria-label')]).toEqual([suggests, '', 'What is this?', null]);
        expect(await formName()).toBe(name);
        press(act('keep'));
        await vi.waitFor(() => expect(bar()).toBe(`${name} is on the map.`));
      }
    }
    expect((await store.listZones()).map(z => z.name).sort()).toEqual(['New line', 'New line (2)', 'New zone', 'New zone (2)']);
  });
  for (const at of [0, 1, 2, 9]) {
    it(`failing at its write ${at}: nothing of it stays, the shape and the name do, and Keep again makes one`, async () => {
      stroke(island());
      const n = count();
      field().value = 'Skerrow';
      const [zone, marker] = [store.createZone.bind(store), store.createMarker.bind(store)];
      let i = 0, broken = true;
      const once = <T, D>(run: (d: D) => Promise<T>) => async (d: D): Promise<T> => { const out = await run(d); if (broken && i++ === at) throw new Error('disk'); return out; };
      store.createZone = once(zone); store.createMarker = once(marker);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      press(act('keep'));
      await vi.waitFor(() => expect(says()).toMatch(/^It was not saved\. /));
      expect(await kept()).toEqual([0, 0]);
      expect([count(), field().value, field().readOnly]).toEqual([n, 'Skerrow', false]);
      broken = false;
      press(act('keep'));
      await vi.waitFor(() => expect(bar()).not.toBeNull());
      expect(await kept()).toEqual([1, n]);
    });
  }
  it('what could not be taken back is taken back first by the next try', async () => {
    stroke(island());
    const n = count();
    const marker = store.createMarker.bind(store), del = store.deleteElement.bind(store);
    let broken = true, i = 0;
    store.createMarker = async d => { if (broken && i++ === 3) throw new Error('disk'); return marker(d); };
    store.deleteElement = async (id, o) => { if (broken) throw new Error('disk'); return del(id, o); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    press(act('keep'));
    await vi.waitFor(() => expect(says()).not.toBe(''));
    expect(await kept()).toEqual([1, 3]);
    broken = false;
    press(act('keep'));
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    expect(await kept()).toEqual([1, n]);
  });
  it('saved, and the list can\'t be read back: the drawing is over, it is said, and it is not written twice', async () => {
    stroke(island());
    const n = count();
    field().value = 'Skerrow';
    const list = store.listElements.bind(store);
    let bad = true;
    store.listElements = (async (t: never) => { if (bad && t === undefined) { bad = false; throw new Error('read'); } return list(t); }) as never;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    press(act('keep'));
    await vi.waitFor(() => expect(getActiveDraft()).toBeNull());
    expect((toasts as unknown as { info: ReturnType<typeof vi.fn> }).info.mock.calls[0][0]).toBe('Skerrow is saved. The list could not be read again; it comes back by itself.');
    expect(await kept()).toEqual([1, n]);
    // And it does.
    await vi.waitFor(() => expect(getState().data.elements.some(e => e.type === 'zone')).toBe(true), { timeout: 4000 });
  });
  it('a stroke while the list is read back is none: nothing is drawn that would be lost', async () => {
    stroke(island());
    const n = count();
    const list = store.listElements.bind(store);
    let reading = false;
    store.listElements = (async (t: never) => { if (t === undefined) { reading = true; await wait(60); } return list(t); }) as never;
    press(act('keep'));
    await vi.waitFor(() => expect(reading).toBe(true));
    stroke(island(60, 40));
    expect(count()).toBe(n);
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    expect((await kept())[1]).toBe(n);
  });
  it('what a failed one could not take back is taken back when the drawing is given up', async () => {
    stroke(island());
    const marker = store.createMarker.bind(store), del = store.deleteElement.bind(store);
    let i = 0;
    store.createMarker = async d => { if (i++ === 3) throw new Error('disk'); return marker(d); };
    store.deleteElement = async () => { throw new Error('disk'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    press(act('keep'));
    await vi.waitFor(() => expect(says()).not.toBe(''));
    store.deleteElement = del;
    press(act('again')); press(act('cancel'));
    await vi.waitFor(async () => expect(await kept()).toEqual([0, 0]));
  });
  it('a placement armed while it writes keeps the one line: no bar comes in beside it', async () => {
    const inn = await store.createElement('location', { name: 'The inn' }); await refresh();
    stroke(island());
    const slow = store.createMarker.bind(store);
    store.createMarker = async d => { await wait(1); return slow(d); };
    press(act('keep'));
    patchSlice('ui', { ...getState().ui, pinPlacement: { elementId: inn.id } });
    await vi.waitFor(() => expect(getActiveDraft()).toBeNull());
    await wait(10);
    expect([bar(), $('.atlas-map-placement-hint') !== null]).toEqual([null, true]);
  });
  it('asks first whether its Map is still there, and again after the last write', async () => {
    stroke(island());
    const n = count();
    await store.deleteMap(mapId);
    const zones = vi.spyOn(store, 'createZone');
    press(act('keep'));
    await vi.waitFor(() => expect(says()).toBe('This map is not in the world any more, so it was not saved.'));
    expect([await kept(), count(), zones.mock.calls.length]).toEqual([[0, 0], n, 0]);
    await store.createMap({ id: mapId, name: 'Grey Shoal' });
    const marker = store.createMarker.bind(store);
    let i = 0;
    store.createMarker = async d => { const m = await marker(d); if (i++ === 4) await store.deleteElement(mapId, { cascade: false }); return m; };
    press(act('keep'));
    await vi.waitFor(() => expect(says()).not.toBe(''));
    expect(await kept()).toEqual([0, 0]);
  });
  it('its tab closed under the write: the Zone is there, and no bar on a map nobody has open', async () => {
    stroke(island());
    const n = count();
    press(act('keep'));
    disposeDraftForMap(mapId); mapTabCache.delete(mapId);
    await vi.waitFor(async () => expect(await kept()).toEqual([1, n]));
    await wait(20);
    expect([getActiveDraft(), bar()]).toEqual([null, null]);
  });
});

describe('the drawing ends with nothing in it when the map is left, and a shape stays', () => {
  const leave = async (): Promise<void> => { patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 }); await wait(5); };
  it('empty', async () => { await leave(); expect(getActiveDraft()).toBeNull(); });
  it('a shape', async () => { stroke(island()); const n = count(); await leave(); expect(count()).toBe(n); });
});

describe('the bar after it', () => {
  const withInn = async (more: Partial<Element> = {}): Promise<string> => {
    const inn = await store.createElement('location', { name: 'The inn', ...more } as Partial<Element>);
    const mara = await store.createElement('character', { name: 'Mara' });
    patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal', x_strand: { character: mara.id, location: inn.id } } } as never);
    await refresh();
    return inn.id;
  };
  const keepIt = async (): Promise<void> => { stroke(island()); press(act('keep')); await vi.waitFor(() => expect(bar()).not.toBeNull()); };
  it('without a Location, or with one that is on a map: Draw more and its page', async () => {
    await keepIt();
    expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']);
    press('[data-role="map-bar"] [data-act="draw"]');
    expect([bar(), getActiveDraft()]).toEqual([null, { mode: 'polygon', mapId, markerCount: 0, asking: false, trace: true }]);
    const id = await withInn();
    await store.createPin({ map_id: mapId, element_id: id, element_type: 'location', x: 1, y: 1 }); await refresh();
    await keepIt();
    expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']);
  });
  it('Put The inn on it: its placement, one line at a time, and the bar says it once it stands', async () => {
    const id = await withInn();
    await keepIt();
    expect(acts()).toEqual(['Put The inn on it', 'It is The inn', 'Sea round it', 'Draw more', 'Open its page']);
    press('[data-role="map-bar"] [data-act="put"]');
    const placement = getState().ui.pinPlacement as { elementId: string };
    expect([placement.elementId, bar(), $('.atlas-map-placement-hint-text')!.textContent]).toEqual([id, null, 'Tap where The inn is']);
    await store.createPin({ map_id: mapId, element_id: id, element_type: 'location', x: 1, y: 1 }); await refresh();
    patchSlice('ui', { ...getState().ui, pinPlacement: null });
    expect(placedFromBar(placement)).toBe(true);
    await wait(5);
    expect([bar(), acts()]).toEqual(['The inn is on the map.', ['Draw more', 'Open its page']]);
    expect(placedFromBar(placement)).toBe(false);
  });
  it('the tour keeps the line its steps were written beside', async () => {
    const id = await withInn();
    document.body.classList.add('atlas-touring');
    patchSlice('ui', { ...getState().ui, pinPlacement: { elementId: id } });
    expect($('.atlas-map-placement-hint-text')!.textContent).toBe('Tap the map to place The inn');
    document.body.classList.remove('atlas-touring');
  });
  it('let go without a press, the bar that offered it stands again; the map left, neither does', async () => {
    await withInn();
    await keepIt();
    press('[data-role="map-bar"] [data-act="put"]');
    press('.atlas-map-placement-hint-cancel');
    await wait(5);
    expect(acts()[0]).toBe('Put The inn on it');
    press('[data-role="map-bar"] [data-act="put"]');
    patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 });
    await wait(15);
    expect([getState().ui.pinPlacement, bar()]).toEqual([null, null]);
  });
  it('It is The inn writes that one link, and only for an area and a Location with no Zone', async () => {
    const id = await withInn();
    await keepIt();
    press('[data-role="map-bar"] [data-act="is"]');
    await vi.waitFor(() => expect(bar()).toBe('The inn is on the map.'));
    const [zone] = await store.listZones();
    expect((await store.getElement(id) as unknown as { zone: string }).zone).toBe(zone.id);
    expect(await store.listPins()).toEqual([]);
    closeMapBar();
    await withInn({ zone: 'somewhere' } as never);
    startDrawing(entry, 'polygon', toasts); await keepIt();
    expect(acts()).toEqual(['Put The inn on it', 'Sea round it', 'Draw more', 'Open its page']);
    await withInn();
    startDrawing(entry, 'line', toasts); await keepIt();
    expect(acts()).toEqual(['Put The inn on it', 'Draw more', 'Open its page']);
  });
  it('begun from the whole world\'s question: nothing offers the Location\'s name, and a shore somebody gives that name is it, unasked', async () => {
    const id = await withInn();
    const zoneOf = async (): Promise<unknown> => (await store.getElement(id) as unknown as { zone?: unknown }).zone ?? null;
    const from = { of: { id, unsaid: true as const } };
    startDrawing(entry, 'polygon', toasts, from);
    stroke(island());
    expect(($(act('it-is')) as HTMLElement).hidden).toBe(true);
    field().value = 'The island'; press(act('keep'));
    await vi.waitFor(() => expect(bar()).toBe('The island is on the map.'));
    expect([acts()[0], await zoneOf()]).toEqual(['Put The inn on it', null]);
    closeMapBar();
    startDrawing(entry, 'polygon', toasts, from);
    stroke(island());
    field().value = 'the inn'; press(act('keep'));
    await vi.waitFor(async () => expect(await zoneOf()).not.toBeNull());
    await vi.waitFor(() => expect(acts()).not.toContain('It is The inn'));
  });
  it('an area kept under the Location\'s own name is that Location: "It is" comes first; under another name, or where it can\'t be, Put does', async () => {
    const keepAs = async (name: string): Promise<string[]> => { stroke(island()); field().value = name; press(act('keep')); await vi.waitFor(() => expect(bar()).not.toBeNull()); const a = acts(); closeMapBar(); return a; };
    await withInn();
    expect(await keepAs('  the INN ')).toEqual(['It is The inn', 'Put The inn on it', 'Sea round it', 'Draw more', 'Open its page']);
    startDrawing(entry, 'polygon', toasts);
    expect((await keepAs('The inn yard'))[0]).toBe('Put The inn on it');
    startDrawing(entry, 'line', toasts);
    expect(await keepAs('The inn')).toEqual(['Put The inn on it', 'Draw more', 'Open its page']);
    await withInn({ zone: 'somewhere' } as never);
    startDrawing(entry, 'polygon', toasts);
    expect(await keepAs('The inn')).toEqual(['Put The inn on it', 'Sea round it', 'Draw more', 'Open its page']);
    // On a phone the first, the sea and Draw more are in sight.
    const area = { id: 'z', name: 'The island' };
    expect(barActs({ area }, { zoneless: true, name: 'the island' }, true)).toEqual({ shown: ['is', 'draw'], behind: ['put', 'page'] });
    expect(barActs({ area }, { zoneless: true, name: 'The inn' }, true)).toEqual({ shown: ['put', 'draw'], behind: ['is', 'page'] });
    expect(barActs({ area }, { zoneless: true, name: 'The inn' }, true, 'sea')).toEqual({ shown: ['put', 'sea', 'draw'], behind: ['is', 'page'] });
    expect(barActs({ area }, null, true, 'green')).toEqual({ shown: ['draw', 'green'], behind: ['page'] });
  });
  it('on a narrow bar a first act that does not fit whole has a row of its own; cut even there, it is said whole; read again at every resize', async () => {
    let pane = 340;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('atlas-map-bar-slot') ? pane : 340; });
    // jsdom lays nothing out: a letter is 8 wide, and the two presses beside the first take 150.
    const real = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains('is-first')) return real.call(this);
      const whole = this.textContent!.length * 8 + 24, room = pane - 20 - (this.parentElement!.classList.contains('has-long') ? 0 : 150);
      return { width: this.style.flex.startsWith('0 0') ? whole : room } as DOMRect;
    });
    const look = (): [boolean, string | null] => [$('.atlas-map-bar-acts')!.classList.contains('has-long'), $('.atlas-map-bar-acts > .is-first')!.getAttribute('title')];
    const resize = (to: number): void => { pane = to; window.dispatchEvent(new Event('resize')); };
    try {
      await withInn();
      await keepIt();
      expect([acts().slice(0, 2), look()]).toEqual([['Put The inn on it', 'Sea round it'], [false, null]]);
      closeMapBar();
      await withInn({ name: 'The Drowned Bell' });
      startDrawing(entry, 'polygon', toasts); await keepIt();
      expect([acts()[0], look()]).toEqual(['Put The Drowned Bell on it', [true, null]]);
      const first = $('.atlas-map-bar-acts > .is-first')!;
      first.focus();
      resize(440);
      expect(look()).toEqual([false, null]);
      resize(200);
      expect(look()).toEqual([true, 'Put The Drowned Bell on it']);
      resize(320);
      expect(look()).toEqual([true, null]);
      // The same press all along, with the focus on it.
      expect([$('.atlas-map-bar-acts > .is-first') === first, document.activeElement === first, first.style.flex]).toEqual([true, true, '']);
      // Wide, all of it stands in one row as before.
      resize(900);
      expect([acts(), look()[0]]).toEqual([['Put The Drowned Bell on it', 'It is The Drowned Bell', 'Sea round it', 'Draw more', 'Open its page'], false]);
    } finally { vi.restoreAllMocks(); }
  });
  it('goes with the next press on the map, not with a drag of it, and with the map', async () => {
    await keepIt();
    const at = (type: string, x: number): void => { box.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 50 })); };
    at('pointerdown', 50); at('click', 120);
    expect(bar()).not.toBeNull();
    at('pointerdown', 50); at('click', 51);
    expect(bar()).toBeNull();
    startDrawing(entry, 'polygon', toasts); await keepIt();
    patchSlice('ui', { ...getState().ui, rightActiveIndex: 0 });
    await wait(5);
    expect(bar()).toBeNull();
  });
});

describe('the sea', () => {
  const keepIt = async (mode: 'polygon' | 'line' = 'polygon'): Promise<void> => { startDrawing(entry, mode, toasts); stroke(island()); press(act('keep')); await vi.waitFor(() => expect(bar()).not.toBeNull()); };
  const sea = () => $<HTMLButtonElement>('[data-role="map-bar"] [data-act="sea"]');
  const theMap = async (): Promise<Record<string, unknown>> => (await store.getElement(mapId)) as never;
  const colour = async (): Promise<unknown> => (await theMap()).background_color ?? null;
  const set = async (more: Record<string, unknown>): Promise<void> => { await store.updateElement(mapId, more as Partial<Element>); await refresh(); };
  const turned = (to: string) => vi.waitFor(() => expect(sea()?.textContent).toBe(to));

  it('a press writes the water and nothing else, and the same button takes it away; the bar, its words and the focus stay', async () => {
    await keepIt();
    const [before, button, words] = [await theMap(), sea()!, bar()];
    expect(await colour()).toBeNull();
    button.focus();
    button.click();
    await turned('No sea');
    expect({ ...await theMap(), local_updated_at: 0 }).toEqual({ ...before, background_color: '#0c2531', local_updated_at: 0 });
    expect([sea() === button, document.activeElement === button, bar()]).toEqual([true, true, words]);
    button.click();
    await turned('Sea round it');
    expect([await colour(), document.activeElement === button, bar()]).toEqual([null, true, words]);
  });
  it('is offered for an area alone, on a Map with no picture, style or colour that this person may change', async () => {
    await keepIt('line');
    expect(sea()).toBeNull();
    await keepIt();
    expect(sea()).not.toBeNull();
    for (const has of [{ background_color: '#0c2531' }, { background_color: 7 }, { image_url: 'https://x.y/z.png' }, { image_media_id: 'm' }, { atlas_map_style: 'ink' }]) {
      const [field] = Object.keys(has);
      await set(has);
      await vi.waitFor(() => expect(acts(), field).toEqual(['Draw more', 'Open its page']));
      await set({ [field]: null });
      await vi.waitFor(() => expect(acts(), field).toEqual(['Draw more', 'Sea round it', 'Open its page']));
    }
    const world = { id: W, name: 'Grey Shoal' };
    for (const w of [{ ...world, demo: true }, { ...world, api: { read_only: true } }, { ...world, api: { member_role: 'contributor', membership: 'me' }, theirs: true }]) {
      if ('theirs' in w) await set({ created_by: 'them' });
      patchSlice('registry', { ...getState().registry, worlds: [w] } as never);
      await vi.waitFor(() => expect(sea(), JSON.stringify(w)).toBeNull());
      patchSlice('registry', { ...getState().registry, worlds: [{ ...world, state: 'local-only' }] } as never);
      await vi.waitFor(() => expect(sea()).not.toBeNull());
    }
  });
  it('a sea from an earlier bar is not this one\'s to take', async () => {
    await keepIt();
    sea()!.click();
    await turned('No sea');
    await keepIt();
    expect(acts()).toEqual(['Draw more', 'Open its page']);
  });
  it('a colour chosen meanwhile is neither written over nor taken away', async () => {
    await keepIt();
    // Another program's, not read yet.
    await store.updateElement(mapId, { background_color: '#123456' } as Partial<Element>);
    expect(sea()!.textContent).toBe('Sea round it');
    sea()!.click();
    await vi.waitFor(() => expect(sea()).toBeNull());
    expect(await colour()).toBe('#123456');
    await set({ background_color: null });
    sea()!.click();
    await turned('No sea');
    await store.updateElement(mapId, { background_color: '#654321' } as Partial<Element>);
    sea()!.click();
    await vi.waitFor(() => expect(sea()).toBeNull());
    expect(await colour()).toBe('#654321');
  });
  it('two presses on a slow write are one; one that fails leaves the Map and the button as they were', async () => {
    await keepIt();
    const write = store.updateElementWith.bind(store);
    let n = 0;
    store.updateElementWith = async (id, by) => { n++; await wait(20); return write(id, by); };
    sea()!.click(); sea()!.click();
    await turned('No sea');
    await wait(40);
    expect([n, await colour()]).toEqual([1, '#0c2531']);
    store.updateElementWith = async () => { throw new Error('disk'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sea()!.click();
    await wait(20);
    expect([sea()!.textContent, await colour()]).toEqual(['No sea', '#0c2531']);
    store.updateElementWith = write;
    sea()!.click();
    await turned('Sea round it');
    expect(await colour()).toBeNull();
  });
  it('written, and the list can\'t be read back: the button still says what stands', async () => {
    await keepIt();
    const list = store.listElements.bind(store);
    store.listElements = async () => { throw new Error('read'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sea()!.click();
    await turned('No sea');
    store.listElements = list;
    expect(await colour()).toBe('#0c2531');
  });
});

describe('the green', () => {
  type Rec = Record<string, unknown>;
  const green = () => $<HTMLButtonElement>('[data-role="map-bar"] [data-act="green"]');
  const turned = (to: string | null) => vi.waitFor(() => expect(green()?.textContent ?? null).toBe(to));
  const drawWood = async (name = 'The old wood'): Promise<string> => {
    await keepNamed(name);
    return (await store.listZones()).find(z => z.name === name)!.id;
  };
  const keepNamed = async (name: string, r = 120): Promise<void> => {
    if (!getActiveDraft()) startDrawing(entry, 'polygon', toasts);
    stroke(island(120, r));
    field().value = name;
    press(act('keep'));
    await vi.waitFor(() => expect(bar()).toBe(`${name} is on the map.`));
  };
  const zone = async (id: string): Promise<Rec> => (await store.getElement(id)) as never;
  const set = async (id: string, more: Rec): Promise<void> => { await store.updateElement(id, more as Partial<Element>); await refresh(); };

  it('stands where the name is a wood\'s, in the sea\'s place; a press writes the area\'s own colour and nothing else, and the same button takes it away', async () => {
    const id = await drawWood();
    expect(acts()).toEqual(['Draw more', 'Make it green', 'Open its page']);
    const [before, map, button, words] = [await zone(id), await zone(mapId), green()!, bar()];
    button.focus();
    button.click();
    await turned('No green');
    expect({ ...await zone(id), local_updated_at: 0 }).toEqual({ ...before, atlas_color: '#3b5740', local_updated_at: 0 });
    expect([green() === button, document.activeElement === button, bar(), await zone(mapId)]).toEqual([true, true, words, map]);
    button.click();
    await turned('Make it green');
    expect([(await zone(id)).atlas_color ?? null, document.activeElement === button, bar()]).toEqual([null, true, words]);
  });
  it('follows the name while the bar stands, and is never there beside the sea', async () => {
    const id = await drawWood();
    await set(id, { name: 'Mere Island' });
    await vi.waitFor(() => expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']));
    await set(id, { name: 'Mere copse' });
    await vi.waitFor(() => expect(acts()).toEqual(['Draw more', 'Make it green', 'Open its page']));
  });
  it('on a Map with no picture and no style, of an area with no colour, that this person may change', async () => {
    const id = await drawWood();
    const none = () => vi.waitFor(() => expect(acts()).toEqual(['Draw more', 'Open its page']));
    for (const has of [{ image_url: 'https://x.y/z.png' }, { image_media_id: 'm' }, { atlas_map_style: 'ink' }]) {
      await set(mapId, has); await none();
      await set(mapId, { [Object.keys(has)[0]]: null }); await turned('Make it green');
    }
    // A colour of the Map's own, the water too, is the ground a wood stands on.
    for (const background_color of ['#0c2531', '#e9dcc0']) { await set(mapId, { background_color }); await turned('Make it green'); }
    await set(id, { atlas_color: '#ff0000' }); await none();
    await set(id, { atlas_color: null }); await turned('Make it green');
    await set(id, { subtype: 'Royal' });
    patchSlice('styles', { version: 1, rules: [{ type: 'zone', subtype: 'Royal', color: '#aa0000' }] } as never); await none();
    patchSlice('styles', { version: 1, rules: [] } as never); await turned('Make it green');
    const world = { id: W, name: 'Grey Shoal' };
    const theirs = { ...world, api: { member_role: 'contributor', membership: 'me' } };
    for (const w of [{ ...world, demo: true }, { ...world, api: { read_only: true } }]) {
      patchSlice('registry', { ...getState().registry, worlds: [w] } as never); await none();
      patchSlice('registry', { ...getState().registry, worlds: [world] } as never); await turned('Make it green');
    }
    // It is the area that counts, whosever the Map is.
    await set(mapId, { created_by: 'them' }); await set(id, { created_by: 'me' });
    patchSlice('registry', { ...getState().registry, worlds: [theirs] } as never); await turned('Make it green');
    await set(id, { created_by: 'them' }); await none();
  });
  it('a colour chosen meanwhile is neither written over nor taken away, and a green from an earlier bar is not this one\'s to take', async () => {
    const id = await drawWood();
    await store.updateElement(id, { atlas_color: '#123456' } as Partial<Element>);
    green()!.click();
    await turned(null);
    expect((await zone(id)).atlas_color).toBe('#123456');
    await set(id, { atlas_color: null });
    green()!.click();
    await turned('No green');
    await store.updateElement(id, { atlas_color: '#654321' } as Partial<Element>);
    green()!.click();
    await turned(null);
    expect((await zone(id)).atlas_color).toBe('#654321');
    await set(id, { atlas_color: '#3b5740' });
    await turned('No green');
    await keepNamed('Mere Island', 60);
    expect(green()).toBeNull();
  });
  it('two presses on a slow write are one; one that fails leaves the area and the button as they were', async () => {
    const id = await drawWood();
    const write = store.updateElementWith.bind(store);
    let n = 0;
    store.updateElementWith = async (el, by) => { n++; await wait(20); return write(el, by); };
    green()!.click(); green()!.click();
    await turned('No green');
    await wait(40);
    expect(n).toBe(1);
    store.updateElementWith = async () => { throw new Error('disk'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    green()!.click();
    await wait(20);
    expect([green()!.textContent, (await zone(id)).atlas_color]).toEqual(['No green', '#3b5740']);
  });
  it('the area is gone, by whoever\'s hand: its bar goes with it, and offers nothing for it', async () => {
    const id = await drawWood();
    await set(mapId, { description: 'Another change' });
    expect(bar()).toBe('The old wood is on the map.');
    await store.deleteZone(id); await refresh();
    await vi.waitFor(() => expect(bar()).toBeNull());
  });
  it('no sea is offered for an area in another one, whatever that is; the larger one drawn round it gets it', async () => {
    await keepNamed('Hill', 60);
    expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']);
    await keepNamed('Mere Island');
    expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']);
    await keepNamed('Pond', 40);
    expect(acts()).toEqual(['Draw more', 'Open its page']);
    await keepNamed('Alder grove', 30);
    expect(acts()).toEqual(['Draw more', 'Make it green', 'Open its page']);
  });
});

describe('the sand of a track', () => {
  let offered: string[] = [];
  const line = async (name: string, mode: 'line' | 'polygon' = 'line'): Promise<Record<string, unknown>> => {
    cancelDrawing();
    startDrawing(entry, mode, toasts);
    stroke(island());
    field().value = name;
    press(act('keep'));
    await vi.waitFor(() => expect([bar(), getActiveDraft()]).toEqual([`${name.trim() || 'New line'} is on the map.`, null]));
    offered = acts();
    const zone = (await store.listZones()).find(z => z.name === (name.trim() || 'New line'))! as never as Record<string, unknown>;
    await store.deleteZone(zone.id as string); await refresh();
    return zone;
  };
  const sand = async (name: string, mode?: 'line' | 'polygon') => (await line(name, mode)).atlas_color ?? null;

  it('is written with a line that is a track by its name, in the write that makes it, and nothing is said of it', async () => {
    const made: unknown[] = [];
    const [make, change, changeWith] = [store.createZone.bind(store), vi.spyOn(store, 'updateElement'), vi.spyOn(store, 'updateElementWith')];
    store.createZone = async d => { made.push((d as Record<string, unknown>).atlas_color); return make(d); };
    for (const name of ['The track', ' goat PATH ', 'The long way', 'The old road']) expect([name, await sand(name)]).toEqual([name, '#d8cda6']);
    expect([made, change.mock.calls.length, changeWith.mock.calls.length]).toEqual([Array(4).fill('#d8cda6'), 0, 0]);
    expect(offered).toEqual(['Draw more', 'Open its page']);
  });
  it('not with another name, none, or an area', async () => {
    for (const name of ['The river', 'Broadway', '']) expect('atlas_color' in await line(name)).toBe(false);
    expect(await sand('The long way', 'polygon')).toBeNull();
  });
  it('not where a world style rule says its colour, width or stroke, by its subtype or as a line; one of another kind, or of a label, holds nothing back', async () => {
    const rules = (...all: object[]) => patchSlice('styles', { version: 1, rules: all.map(r => ({ type: 'zone', ...r })) } as never);
    const asRoute = async (): Promise<unknown> => {
      cancelDrawing();
      startDrawing(entry, 'line', toasts);
      stroke(island());
      field().value = 'The road';
      press(act('more'));
      await vi.waitFor(() => expect($('[data-modal="zone-create"]')).not.toBeNull());
      $<HTMLInputElement>('[data-role="zone-create-subtype"]')!.value = 'Route';
      press('[data-modal="zone-create"] [data-action="create"]');
      await vi.waitFor(() => expect([bar(), getActiveDraft()]).toEqual(['The road is on the map.', null]));
      const zone = (await store.listZones()).find(z => z.name === 'The road')! as never as Record<string, unknown>;
      expect(zone.subtype).toBe('Route');
      await store.deleteZone(zone.id as string); await refresh();
      return zone.atlas_color ?? null;
    };
    try {
      rules({ subtype: 'Route', color: '#aa0000' }); expect([await asRoute(), await sand('The road')]).toEqual([null, '#d8cda6']);
      rules({ supertype: 'Line', color: '#aa0000' }); expect([await asRoute(), await sand('The road')]).toEqual([null, null]);
      for (const says of [{ weight: 5 }, { dash: 'dotted' }]) { rules({ supertype: 'line', ...says }); expect([says, await sand('The road')]).toEqual([says, null]); }
      rules({ subtype: 'Route', label_priority: true }, { subtype: 'River', color: '#0000aa' }); expect(await asRoute()).toBe('#d8cda6');
    } finally { rules(); }
  });
  it('not on a Map with a picture or a style, nor in the demo or the tour; the sea is no picture', async () => {
    const set = async (more: Record<string, unknown>): Promise<void> => { await store.updateElement(mapId, more as Partial<Element>); await refresh(); };
    for (const has of [{ image_url: 'https://x.y/z.png' }, { image_media_id: 'm' }, { atlas_map_style: 'ink' }, { atlas_map_style: 'later' }]) {
      await set(has); expect([has, await sand('The track')]).toEqual([has, null]);
      await set({ [Object.keys(has)[0]]: null });
    }
    await set({ background_color: '#0c2531' }); expect(await sand('The track')).toBe('#d8cda6');
    const { registry } = getState();
    patchSlice('registry', { ...registry, worlds: [{ ...registry.worlds[0], demo: true }] } as never); expect(await sand('The track')).toBeNull();
    patchSlice('registry', registry); expect(await sand('The track')).toBe('#d8cda6');
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true }));
    try { expect(await sand('The track')).toBeNull(); } finally { localStorage.removeItem('atlas_tour_v1'); }
  });
});

describe('What is The island?', () => {
  type Rec = Record<string, unknown>;
  const ANSWERS = ['Somewhere one can go. The inn is in\u00a0it', 'Only an area on the map'];
  const locations = async (): Promise<Rec[]> => (await store.listElements('location')) as unknown as Rec[];
  const make = (name: string, more: Rec = {}): Promise<Element> => store.createElement('location', { name, ...more } as Partial<Element>);
  const pinIn = async (id: string): Promise<void> => { await store.createPin({ map_id: mapId, element_id: id, element_type: 'location', x: 1000, y: 1500 }); await refresh(); };
  const draw = async (name = 'The island', mode: 'polygon' | 'line' = 'polygon'): Promise<void> => {
    startDrawing(entry, mode, toasts); stroke(island()); field().value = name; press(act('keep'));
    await vi.waitFor(() => expect(bar()).not.toBeNull());
  };
  /** The inn, there first, and the island drawn round it. */
  const drawnRound = async (more: Rec = {}): Promise<string> => { const inn = await make('The inn', more); await pinIn(inn.id); await draw(); return inn.id; };
  const answer = (a: 'somewhere' | 'only-area'): void => press(`[data-role="map-bar"] [data-act="${a}"]`);
  const QUESTION = 'The island is on the map. What is The island?';
  const DONE = 'The inn is in The island now. The island is a Location.';

  it('is asked of an area drawn round a Location, and by itself writes nothing', async () => {
    await drawnRound();
    expect([bar(), acts()]).toEqual([QUESTION, ANSWERS]);
    expect((await locations()).map(l => [l.name, l.zone ?? null, l.parent_location ?? null])).toEqual([['The inn', null, null]]);
  });
  it('Somewhere one can go: a Location by the area\'s name and with its Zone, no kind guessed, and the inn in it', async () => {
    const inn = await drawnRound();
    $('[data-act="somewhere"]')!.focus();
    answer('somewhere');
    expect([...document.querySelectorAll<HTMLButtonElement>('[data-role="map-bar"] button')].every(b => b.disabled)).toBe(true);
    await vi.waitFor(() => expect(bar()).toBe(DONE));
    const [zone] = await store.listZones();
    const all = await locations();
    const made = all.find(l => l.id !== inn)!;
    expect([all.length, made.name, made.zone, made.supertype ?? null, all.find(l => l.id === inn)!.parent_location]).toEqual([2, 'The island', zone.id, null, made.id]);
    expect(acts()).toEqual(['Draw more', 'Sea round it', 'Open its page']);
    expect($('[data-role="map-bar"] [data-act="draw"]')).toBe(document.activeElement);
    // The area is a Location now: another one put in it is no question.
    const well = await make('The well'); await pinIn(well.id);
    expect(askAfterPin(entry, toasts, well.id)).toBe(false);
  });
  it('a Pin put down in it asks the same, from the bar and from anywhere else', async () => {
    const inn = await make('The inn');
    await draw();
    expect(bar()).toBe('The island is on the map.');
    closeMapBar();
    await pinIn(inn.id);
    expect(askAfterPin(entry, toasts, inn.id)).toBe(true);
    expect([bar(), acts()]).toEqual(['The inn is on the map. What is The island?', ANSWERS]);
  });
  it('Only an area writes nothing, brings the bar\'s acts back, and is remembered for that area alone', async () => {
    const inn = await drawnRound();
    answer('only-area');
    expect([bar(), acts()]).toEqual(['The island is on the map.', ['Draw more', 'Sea round it', 'Open its page']]);
    expect(await locations()).toHaveLength(1);
    const [zone] = await store.listZones();
    expect(getState().registry.worlds[0].strand_lines).toEqual({ hidden: [`area:${zone.id}`], opened: [] });
    closeMapBar();
    expect(askAfterPin(entry, toasts, inn)).toBe(false);
    await draw('The reef');
    expect(bar()).toBe('The reef is on the map. What is The reef?');
  });
  it('the second write fails: the bar says what is missing, and the same press makes no second island', async () => {
    const inn = await drawnRound();
    const real = store.updateElementWith.bind(store);
    store.updateElementWith = () => Promise.reject(new Error('disk full'));
    answer('somewhere');
    await vi.waitFor(() => expect(bar()).toBe('The island is a Location now. The inn is not in it yet.'));
    expect(acts()).toEqual([ANSWERS[0]]);
    expect(await locations()).toHaveLength(2);
    answer('somewhere');
    await vi.waitFor(() => expect($('[data-role="map-bar"]')!.getAttribute('aria-busy')).toBeNull());
    expect(await locations()).toHaveLength(2);
    store.updateElementWith = real;
    answer('somewhere');
    await vi.waitFor(() => expect(bar()).toBe(DONE));
    const all = await locations();
    expect([all.length, all.find(l => l.id === inn)!.parent_location]).toEqual([2, all.find(l => l.id !== inn)!.id]);
  });
  it('the first write fails: nothing is made and the question stands', async () => {
    await drawnRound();
    const real = store.createElement.bind(store);
    store.createElement = () => Promise.reject(new Error('disk full'));
    answer('somewhere');
    await vi.waitFor(() => expect($('[data-role="map-bar"]')!.getAttribute('aria-busy')).toBeNull());
    store.createElement = real;
    expect([bar(), acts(), (await locations()).length]).toEqual([QUESTION, ANSWERS, 1]);
  });
  it('one Location of the name is taken, not one that lies in the inn', async () => {
    const isle = await make('the Island');
    const inn = await drawnRound();
    answer('somewhere');
    await vi.waitFor(() => expect(bar()).toBe('The inn is in the Island now. the Island is a Location.'));
    const [zone] = await store.listZones();
    expect((await locations()).map(l => [l.id, l.zone ?? null, l.parent_location ?? null]).sort()).toEqual([[isle.id, zone.id, null], [inn, null, isle.id]].sort());
  });
  it('one that lies in the inn is left alone, and a new one is made', async () => {
    const inn = await make('The inn');
    const model = await make('The island', { parent_location: inn.id });
    await pinIn(inn.id); await draw();
    answer('somewhere');
    await vi.waitFor(() => expect(bar()).toBe(DONE));
    const all = await locations();
    expect([all.length, all.find(l => l.id === model.id)!.zone ?? null, all.find(l => l.id === inn.id)!.parent_location === model.id]).toEqual([3, null, false]);
  });
  it('asked of the folder once more at the press: what no longer holds writes nothing, and the bar goes', async () => {
    const changes: Array<[string, (inn: string, zone: string) => Promise<unknown>]> = [
      ['the inn lies in another', inn => store.updateElement(inn, { parent_location: 'elsewhere' } as Partial<Element>)],
      ['the area is a Location', (_, zone) => make('Skerrow', { zone })],
      ['the Pin was moved out', async () => store.updateElement((await store.listPins())[0].id, { x: 5, y: 5 } as Partial<Element>)],
      ['the Pin is gone', async () => store.deleteElement((await store.listPins())[0].id)],
      ['the area is gone', (_, zone) => store.deleteElement(zone)],
      ['the inn is hidden', inn => store.updateElement(inn, { hidden: true } as never)],
    ];
    for (const [why, change] of changes) {
      for (const e of await store.listElements()) if (e.id !== mapId) await store.deleteElement(e.id);
      await refresh();
      const inn = await drawnRound();
      expect(bar(), why).toBe(QUESTION);
      const [zone] = await store.listZones();
      await change(inn, zone.id);
      const before = JSON.stringify(await locations());
      answer('somewhere');
      await vi.waitFor(() => expect(bar(), why).toBeNull());
      expect(JSON.stringify(await locations()), why).toBe(before);
    }
  });
  it('one write at a time for an area, whatever becomes of its bar: no second island', async () => {
    await drawnRound();
    const slow = store.createElement.bind(store);
    let go = (): void => {};
    const gate = new Promise<void>(r => { go = r; });
    store.createElement = (async (...a: Parameters<typeof slow>) => { if (a[0] === 'location') await gate; return slow(...a); }) as typeof slow;
    answer('somewhere');
    closeMapBar();
    const well = await slow('location', { name: 'The well' });
    await pinIn(well.id);
    expect(askAfterPin(entry, toasts, well.id)).toBe(false);
    const [zone] = await store.listZones();
    expect(holdArea(W, zone.id)).toBeNull();
    go();
    await vi.waitFor(async () => expect((await locations()).filter(l => l.zone === zone.id)).toHaveLength(1));
    await vi.waitFor(() => { const free = holdArea(W, zone.id); expect(free).not.toBeNull(); free!(); });
    expect((await locations()).map(l => l.name).sort()).toEqual(['The inn', 'The island', 'The well']);
  });
  it('a long name is cut in the question and the answer, and said whole', async () => {
    const slot = document.createElement('div');
    slot.className = 'atlas-guide-slot';
    document.body.append(slot);
    const [inn, isle] = [`The inn ${'n'.repeat(200)}`, `The island ${'s'.repeat(200)}`];
    const at = await make(inn); await pinIn(at.id); await draw(isle);
    const asks = $('[data-role="map-bar"] strong')!;
    const first = $('[data-act="somewhere"]')!;
    expect(asks.textContent).toBe(`What is ${isle.slice(0, 31)}…?`);
    expect(first.textContent).toBe(`Somewhere one can go. ${inn.slice(0, 31)}… is in\u00a0it`);
    expect([asks.title, asks.getAttribute('aria-label')]).toEqual([`What is ${isle}?`, `What is ${isle}?`]);
    expect([first.title, first.getAttribute('aria-label')]).toEqual([`Somewhere one can go. ${inn} is in it`, `Somewhere one can go. ${inn} is in it`]);
    expect($('[data-role="said-quietly"]')!.textContent).toBe(`${isle} is on the map. What is ${isle}?`);
  });
  it('not of a line, not where the strand\'s own Location bears the name, not of a world one only looks at', async () => {
    const well = await make('The well'); await pinIn(well.id);
    await draw('The road', 'line');
    expect(bar()).toBe('The road is on the map.');
    const inn = await make('The inn');
    patchSlice('active', { worldId: W, meta: { id: W, name: 'Grey Shoal', x_strand: { character: null, location: inn.id } } } as never); await refresh();
    await draw('The inn');
    expect([bar(), acts()[0]]).toEqual(['The inn is on the map.', 'It is The inn']);
    patchSlice('registry', { ...getState().registry, worlds: [{ id: W, name: 'Grey Shoal', state: 'local-only', demo: true }] } as never);
    expect(askAfterPin(entry, toasts, well.id)).toBe(false);
  });
  it('a name is words, never markup', async () => {
    const inn = await make('<b>inn</b>'); await pinIn(inn.id); await draw('<img src=x>');
    expect(bar()).toContain('What is <img src=x>?');
    expect($('[data-role="map-bar"] img, [data-role="map-bar"] b')).toBeNull();
  });
});
