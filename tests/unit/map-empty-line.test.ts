/** What an empty map says, for whom, and when it goes (`map-empty-line.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import L from 'leaflet';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { drawEmptyLines, holdEmptyLine, watchEmptyLine } from '../../src/tabs/right/map-empty-line';
import { mapTabCache, type MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';
import { cancelDrawing, getActiveDraft } from '../../src/tabs/right/zone-drawing';

(L.Browser as unknown as { svg: boolean }).svg = true;
// A desk's width: the map stands beside the page, in no drawer.
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
const W = 'w1', M = 'm1';
let box: HTMLElement, map: L.Map;
const line = (): string | null => box.querySelector('[data-role="map-empty"]')?.textContent ?? null;
const press = (act: string): void => box.querySelector<HTMLElement>(`[data-role="map-empty"] [data-act="${act}"]`)!.click();
const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, ...more }) as unknown as Element;
function world(elements: Element[] = [el(M, 'map')], entry: Partial<WorldRegistryEntry> = {}): void {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'w', state: 'local-only', ...entry }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'w' } } as never);
  patchSlice('data', { ...getState().data, loading: false, elements } as never);
}
const tab = (i: number): void => patchSlice('ui', { ...getState().ui, rightTabs: [{ kind: 'context' }, { kind: 'map', mapId: M, label: 'm', worldId: W }], rightActiveIndex: i } as never);
const SAYS = 'Nothing here yet. Draw on it or put a Location here.';

beforeEach(() => {
  const wrapper = document.createElement('div'), toolbar = document.createElement('div');
  box = document.createElement('div'); box.tabIndex = 0;
  wrapper.append(toolbar, box); document.body.append(wrapper);
  map = L.map(box, { crs: L.CRS.Simple, zoomAnimation: false }).setView([0, 0], 0);
  const entry = { mapId: M, worldId: W, wrapper, container: box, toolbar, manager: { getMap: () => map, getConfig: () => ({ canvasWidth: 2000, canvasHeight: 2000 }) } } as unknown as MapTabCacheEntry;
  mapTabCache.set(M, entry);
  world(); tab(1);
  watchEmptyLine(entry);
});
afterEach(() => { cancelDrawing(); patchSlice('ui', { ...getState().ui, pinPlacement: null }); document.body.className = ''; mapTabCache.clear(); map.remove(); document.body.innerHTML = ''; });

describe('an empty map', () => {
  it('says so, with two presses: one draws, the other puts a Location', () => {
    expect(line()).toBe(SAYS);
    press('draw');
    expect([line(), getActiveDraft()?.mapId, getActiveDraft()?.trace]).toEqual([null, M, true]);
    cancelDrawing();
    expect(line()).toBe(SAYS);
    press('put');
    expect([line(), getState().ui.pinPlacement?.elementId]).toEqual([null, null]);
    expect(getState().ui.pinPlacement).not.toBeNull();
  });
  it('goes with a press on it, until it is next looked at', () => {
    box.click();
    expect(line()).toBeNull();
    tab(0); tab(1);
    expect(line()).toBe(SAYS);
  });
  it('waits while a drawing is on its way', () => {
    const ready = holdEmptyLine(M);
    drawEmptyLines();
    expect(line()).toBeNull();
    ready();
    expect(line()).toBe(SAYS);
  });
  for (const [why, set] of Object.entries({
    'a Pin is on it': () => world([el(M, 'map'), el('p', 'pin', { map_id: M })]),
    'a Marker is on it': () => world([el(M, 'map'), el('k', 'marker', { map_id: M })]),
    'it has a picture': () => world([el(M, 'map', { image_url: 'https://x.test/a.png' })]),
    'it has a picture of its own': () => world([el(M, 'map', { image_media_id: 'a' })]),
    'the world is only viewed': () => world(undefined, { copy_of: 'x' } as never),
    'the world is the demo': () => world(undefined, { demo: true }),
    'it is somebody else\'s to change': () => world([el(M, 'map', { created_by: 'ana' })], { api: { member_role: 'contributor', membership: 'me' } } as never),
    'the tour is on': () => { document.body.classList.add('atlas-touring'); drawEmptyLines(); },
  })) it(`says nothing where ${why}`, () => { set(); expect(line()).toBeNull(); });
  it('a Pin on some other map changes nothing here', () => { world([el(M, 'map'), el('n', 'map'), el('p', 'pin', { map_id: 'n' })]); expect(line()).toBe(SAYS); });
});
