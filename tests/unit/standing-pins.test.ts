/**
 * Whoever stands at a Location's Pin, as drawn (`tabs/right/standing-pins.ts`): a real Leaflet map, a manager that
 * only knows its Pins, and made-up sizes, since jsdom lays nothing out. The rule is `standing.test.ts`, their room
 * `standing-place.test.ts`; presses and drags in a real browser are `tests/e2e/standing.spec.ts`.
 */
import L from 'leaflet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element, Pin } from '../../src/core/types';
import { defaultRegistry } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { storageToLeaflet } from '../../src/visualization/leaflet-2d/CoordinateUtils';

vi.mock('../../src/tabs/right/pin-visuals', () => ({ pinVisualFor: () => ({ iconUrl: 'data:,', color: '#abcdef' }) }));
vi.mock('../../src/tabs/right/map-label-density', async (orig) => ({ ...(await orig<object>()), scheduleLabelDensity: () => {} }));
const openOnMap = vi.hoisted(() => vi.fn());
vi.mock('../../src/tabs/right/map-open', () => ({ openOnMap }));
const info = vi.hoisted(() => vi.fn());
vi.mock('../../src/ui/toast-manager', () => ({ toastManager: { info, error: vi.fn() } }));

import { buildDateBar, clearRevealed, mapZoneDate, pinShownOnMap, updateDateBar, wireDateBar } from '../../src/tabs/right/map-date-bar';
import { disposeGhostsForMap } from '../../src/tabs/right/ghost-pins';
import { mapTabCache, type MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';
import { buildLayerSwitch, setLayerHidden } from '../../src/tabs/right/map-layer-switches';
import { putByHand } from '../../src/core/standing';
import { refreshStanding, showWhoIsThere, standWithZones, watchWhoIsPut } from '../../src/tabs/right/standing-pins';

const SIDE = 400;
let n = 0;
let M = 'm';
let W = 'w';
let entry: MapTabCacheEntry;
let named: unknown = null;
let dragged = false;
/** The height of one row, and what is free: a wall leaves room for fewer. */
let walls: Array<{ x: number; y: number; w: number; h: number }> = [];

const at = (s: number): string => `2026-12-30T10:00:${String(s).padStart(2, '0')}.000Z`;
const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, local_updated_at: at(0), ...more }) as unknown as Element;
const who = (id: string, more: Record<string, unknown> = {}): Element => el(id, 'character', { location: 'gela', ...more });
const pin = (id: string, element_id: string, x = 200, y = 200): Pin => el(id, 'pin', { element_id, map_id: M, x, y }) as unknown as Pin;
const gela = el('gela', 'location');
const proposed = { x_review_proposed: { by: 'someone' } };

const rect = (x: number, y: number, w: number, h: number): DOMRect => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => null }) as DOMRect;
/** The world as it is now, and the map drawn anew as every change of it does. */
function world(elements: Element[], look = true): void {
  patchSlice('data', { ...getState().data, loading: false, elements } as never);
  if (look) watchWhoIsPut();
  draw();
}
function draw(): void {
  refreshStanding(entry);
  updateDateBar(entry);
  entry.afterLabels?.();
}
const standing = (): string[] => [...entry.container.querySelectorAll<HTMLElement>('[data-standing]')].filter(b => !b.hidden).map(b => b.dataset.standing!);
const row = (id: string): HTMLButtonElement => entry.container.querySelector<HTMLButtonElement>(`[data-standing="${id}"]`)!;
const more = (): HTMLButtonElement => entry.container.querySelector<HTMLButtonElement>('[data-role="standing-more"]')!;
const ghosts = (): string[] => [...entry.container.querySelectorAll<HTMLElement>('.atlas-ghost-pin-icon')].map(g => g.title.split(' · ')[0]).sort();
const press = (b: HTMLElement, type = 'click', detail = 1): void => { b.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail })); };
const now = (time_current: number | null): void => patchSlice('active', { worldId: W, meta: { id: W, name: W, time_current } } as never);
/** Things nobody stands as, to make the world a larger one. */
const things = (k: number): Element[] => Array.from({ length: k }, (_, i) => el(`thing${i}`, 'object'));

beforeEach(() => {
  M = `m${++n}`; W = `w${n}`; named = null; dragged = false; walls = [];
  openOnMap.mockClear(); info.mockClear();
  const container = document.createElement('div');
  document.body.append(container);
  Object.defineProperties(container, { clientWidth: { value: SIDE }, clientHeight: { value: SIDE } });
  container.getBoundingClientRect = () => rect(0, 0, SIDE, SIDE);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
  const lMap = L.map(container, { crs: L.CRS.Simple, center: storageToLeaflet({ x: 200, y: 200 }, SIDE), zoom: 0, zoomControl: false, attributionControl: false, fadeAnimation: false, markerZoomAnimation: false });
  (lMap.dragging as unknown as { moved: () => boolean }).moved = () => dragged;
  const pinsHere = (): Pin[] => getState().data.elements.filter((e): e is Pin => e.type === 'pin' && (e as Pin).map_id === M && Number.isFinite((e as Pin).x)); // as `syncPins` hands them over
  const drawn = (p: Pin) => {
    const icon = document.createElement('img');
    icon.getBoundingClientRect = () => rect(p.x - 10, SIDE - p.y - 10, 20, 20);
    const own = getState().data.elements.find(e => e.id === p.element_id);
    return { id: p.id, visible: !entry.hiddenPinTypes.has(own?.type ?? '') && pinShownOnMap(entry, p, own), marker: { getElement: () => icon } };
  };
  const dateBar = buildDateBar();
  entry = {
    mapId: M, worldId: W, container, dateBar, zoneDate: { kind: 'now' }, hiddenPinTypes: new Set(), zoneOverlay: null,
    manager: {
      getMap: () => lMap, getConfig: () => ({ canvasHeight: SIDE }), pinNamedAt: () => named,
      getPin: (id: string) => { const p = pinsHere().find(q => q.id === id); return p ? drawn(p) : undefined; },
      getVisiblePins: () => [
        ...pinsHere().map(drawn).filter(p => p.visible),
        ...walls.map((w, i) => { const e = document.createElement('i'); e.getBoundingClientRect = () => rect(w.x, w.y, w.w, w.h); return { id: `wall${i}`, visible: true, marker: { getElement: () => e } }; }),
      ],
    },
  } as unknown as MapTabCacheEntry;
  container.append(dateBar);
  wireDateBar(entry, draw);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: W, state: 'local-only' }] } as never);
  patchSlice('ui', { ...getState().ui, selectedElementId: null, pinPlacement: null });
  now(null);
  mapTabCache.set(M, entry);
});
afterEach(() => {
  disposeGhostsForMap(M, entry.manager.getMap());
  clearRevealed(M);
  mapTabCache.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the date of the map', () => {
  const bar = (): HTMLElement => entry.dateBar;
  const button = (which: string): HTMLButtonElement => bar().querySelector<HTMLButtonElement>(`[data-action="datebar-${which}"]`)!;

  it('hides somebody born after it, says so by its bar, and All dates brings them', () => {
    now(500);
    world([gela, pin('p', 'gela'), who('gelon', { birth_date: 600 }), who('hieron', { birth_date: 460 })]);
    expect(standing()).toEqual(['hieron']);
    expect(bar().hidden).toBe(false);
    expect(bar().querySelector<HTMLElement>('[data-role="datebar-label"]')!.title).toMatch(/1 of 2 standing at a Location show$/);
    button('all').click();
    expect(standing().sort()).toEqual(['gelon', 'hieron']);
    expect(bar().hidden).toBe(false); // the way back
    button('now').click();
    expect(standing()).toEqual(['hieron']);
  });
  it('has its bar as the map opens too, where the zones are drawn before the Pins', () => {
    now(500);
    patchSlice('data', { ...getState().data, loading: false, elements: [gela, pin('p', 'gela'), who('gelon', { birth_date: 600 })] } as never);
    updateDateBar(entry);
    expect(bar().hidden).toBe(true);
    refreshStanding(entry);
    expect(bar().hidden).toBe(false);
  });
  it('has no bar where it hides nobody: a birth date alone is no reason', () => {
    now(500);
    world([gela, pin('p', 'gela'), who('hieron', { birth_date: 460 })]);
    expect(standing()).toEqual(['hieron']);
    expect(bar().hidden).toBe(true);
    now(null);
    world([gela, pin('p', 'gela'), who('gelon', { birth_date: 600 })]);
    expect(standing()).toEqual(['gelon']);
    expect(bar().hidden).toBe(true);
  });
  it('is no matter for somebody just put there, and the bar is there already', () => {
    now(500);
    const gelon = el('gelon', 'character', { birth_date: 600 });
    world([gela, pin('p', 'gela'), gelon]);
    expect([standing(), bar().hidden]).toEqual([[], true]);
    world([gela, pin('p', 'gela'), { ...gelon, location: 'gela' } as Element]);
    expect([standing(), bar().hidden]).toEqual([['gelon'], false]);
  });
  it('keeps their own Pin hidden when they are put somewhere', () => {
    now(500);
    const gelon = el('gelon', 'character', { birth_date: 600 });
    const own = pin('q', 'gelon', 50, 50);
    world([gela, pin('p', 'gela'), own, gelon]);
    const there = { ...gelon, location: 'gela' } as Element;
    world([gela, pin('p', 'gela'), own, there]);
    expect(pinShownOnMap(entry, own, there, mapZoneDate(entry))).toBe(false);
    expect(standing()).toEqual([]);
  });
});

describe('who stands there', () => {
  it('nobody whose type its chip hides', () => {
    world([gela, pin('p', 'gela'), who('gelon'), el('argos', 'creature', { location: 'gela' })]);
    expect(standing().sort()).toEqual(['argos', 'gelon']);
    entry.hiddenPinTypes.add('creature');
    draw();
    expect(standing()).toEqual(['gelon']);
  });
  it('whoever stood there as the world grew past a small one', () => {
    world([gela, pin('p', 'gela'), who('gelon')]);
    world([gela, pin('p', 'gela'), who('gelon'), ...things(20), who('late', { server_updated_at: at(0) })]);
    expect(standing()).toEqual(['gelon']);
  });
  it('in a larger world, somebody a hand put there on the Location\'s own page before the map was opened, and only while they are there', () => {
    const gelon = (location: string | null): Element[] => [gela, pin('p', 'gela'), who('gelon', { location }), who('tomas'), ...things(20)];
    world(gelon('gela'), false);
    expect(standing()).toEqual([]);
    putByHand(W, 'gelon', 'gela');
    draw();
    expect(standing()).toEqual(['gelon']);
    world(gelon(null), false);
    expect(standing()).toEqual([]);
  });
  it('nobody proposed, unasked; a right-click shows them with the word', () => {
    world([gela, pin('p', 'gela'), who('gelon'), who('draft', proposed)]);
    expect(standing()).toEqual(['gelon']);
    showWhoIsThere(entry, 'p');
    expect(ghosts()).toEqual(['draft (Proposed)']);
    expect(entry.container.querySelector('.atlas-ghost-pin-label')!.textContent).toBe('draftProposed');
  });
  it('somebody proposed whom a hand put there just now, with the word', () => {
    const draft = el('draft', 'character', proposed);
    world([gela, pin('p', 'gela'), who('gelon'), draft]);
    world([gela, pin('p', 'gela'), who('gelon'), { ...draft, location: 'gela' } as Element]);
    expect(standing().sort()).toEqual(['draft', 'gelon']);
    expect(row('draft').textContent).toContain('Proposed');
    expect(row('gelon').textContent).not.toContain('Proposed');
    // A keeper accepts it: the word goes.
    world([gela, pin('p', 'gela'), who('gelon'), who('draft')]);
    expect(row('draft').textContent).not.toContain('Proposed');
  });
});

describe('a press', () => {
  beforeEach(() => world([gela, pin('p', 'gela'), who('gelon'), el('sword', 'object', { location: 'gela' })]));
  it('opens their page', () => { press(row('gelon')); expect(openOnMap).toHaveBeenCalledWith('gelon'); });
  it('that ended a drag of the map is the map\'s; one by the keyboard never is', () => {
    dragged = true;
    press(row('gelon')); expect(openOnMap).not.toHaveBeenCalled();
    press(row('gelon'), 'click', 0); expect(openOnMap).toHaveBeenCalledTimes(1);
  });
  it('on a Pin\'s name that lies over them is the Pin\'s', () => { named = {}; press(row('gelon')); expect(openOnMap).not.toHaveBeenCalled(); });
  it('while something is placed is the map\'s, a right-click too', () => {
    patchSlice('ui', { ...getState().ui, pinPlacement: { elementId: 'x' } });
    press(row('gelon')); press(row('gelon'), 'contextmenu');
    expect(openOnMap).not.toHaveBeenCalled();
    expect(ghosts()).toEqual([]);
  });
  it('to the right on their name is one on the Pin', () => { press(row('gelon'), 'contextmenu'); expect(ghosts()).toEqual(['sword']); });
});

describe('a Location with no Pin, whose Zone is drawn here', () => {
  /** A bay: its middle by the points' mean lies in the water. */
  const shore: Array<[number, number]> = [[40, 40], [360, 40], [360, 100], [120, 100], [120, 360], [40, 360]];
  const markers = (points = shore): Element[] => points.map(([x, y], i) => el(`k${i}`, 'marker', { map_id: M, zone_id: 'land', x, y, order: i }));
  const land = el('land', 'zone');
  const isle = el('isle', 'location', { zone: 'land' });
  let shown = true;
  beforeEach(() => { shown = true; (entry as unknown as { zoneOverlay: unknown }).zoneOverlay = { isZoneVisible: () => shown, getZoneIds: () => [], getLabelElement: () => null, isOnScreen: () => true, getZoneMode: () => 'line', getOutline: () => [] }; });
  /** Where the group's own point lies on the map, as the storage counts. */
  const point = (): { x: number; y: number } => { const box = row('gelon').parentElement!.parentElement!; const p = L.DomUtil.getPosition(box); const at = (entry.manager.getMap()!).layerPointToContainerPoint(p); return { x: at.x, y: SIDE - at.y }; };

  it('they stand in the middle of it, on the land, and a Pin made there takes them', () => {
    const gelon = el('gelon', 'character', { location: 'isle' });
    world([isle, land, ...markers(), gelon]);
    expect(standing()).toEqual(['gelon']);
    expect(row('gelon').title).toBe('gelon is in isle');
    const p = point();
    expect(p.x < 120 || p.y < 100).toBe(true);
    expect(p.x > 40 && p.y > 40).toBe(true);
    world([isle, land, ...markers(), gelon, pin('p', 'isle', 300, 70)]);
    expect(standing()).toEqual(['gelon']);
    expect(Math.round(point().x)).toBe(300);
  });
  it('they go with the Zone when it is hidden, and are nowhere while it is on another map or gone', () => {
    const gelon = el('gelon', 'character', { location: 'isle' });
    world([isle, land, ...markers(), gelon]);
    shown = false; standWithZones(entry); entry.afterLabels?.();
    expect(standing()).toEqual([]);
    shown = true; standWithZones(entry); entry.afterLabels?.();
    expect(standing()).toEqual(['gelon']);
    world([isle, land, ...markers().map(m => ({ ...m, map_id: 'other' }) as Element), gelon]);
    expect(standing()).toEqual([]);
    world([isle, ...markers(), gelon]);
    expect(standing()).toEqual([]);
  });
  it('a right-click on a name there shows the others round it, gone as they leave or the shore moves', () => {
    const gelon = el('gelon', 'character', { location: 'isle' });
    const sword = el('sword', 'object', { location: 'isle' });
    const shield = el('shield', 'object', { location: 'isle' });
    world([isle, land, ...markers(), gelon, sword, shield]);
    press(row('gelon'), 'contextmenu');
    expect(ghosts()).toEqual(['shield', 'sword']);
    world([isle, land, ...markers(), gelon, { ...sword, location: null } as Element, shield]);
    expect(ghosts()).toEqual(['shield']);
    press(row('gelon'), 'contextmenu');
    world([isle, land, ...markers(), gelon, sword]);
    press(row('gelon'), 'contextmenu');
    world([isle, land, ...markers([[40, 40], [360, 40], [360, 360], [40, 360]]), gelon, sword]);
    expect(ghosts()).toEqual([]);
    expect(standing()).toEqual(['gelon']);
  });
  it('they come back with the Zones though something changed while those were hidden, and leave no ghost behind', () => {
    const toolbar = document.createElement('div');
    toolbar.append(buildLayerSwitch('zones'));
    (entry as unknown as { toolbar: HTMLElement }).toolbar = toolbar;
    const overlay = entry.zoneOverlay as unknown as { setLayerVisible: (on: boolean) => void };
    overlay.setLayerVisible = on => { shown = on; };
    const gelon = el('gelon', 'character', { location: 'isle' });
    world([isle, land, ...markers(), gelon, el('sword', 'object', { location: 'isle' })]);
    press(row('gelon'), 'contextmenu');
    setLayerHidden(entry, 'zones', true); draw();
    expect([standing(), ghosts()]).toEqual([[], []]);
    setLayerHidden(entry, 'zones', false); entry.afterLabels?.();
    expect(standing()).toEqual(['gelon']);
  });
  it('about the middle of a line, and about the name lettered there, never over it', () => {
    const line = el('land', 'zone', { shape: 'line' });
    world([isle, line, ...markers([[10, 200], [20, 200], [390, 200]]), el('gelon', 'character', { location: 'isle' })]);
    expect(Math.round(point().x)).toBe(205);
    const label = document.createElement('div');
    const name = label.appendChild(document.createElement('span'));
    name.getBoundingClientRect = () => rect(165, 190, 80, 20);
    (entry.zoneOverlay as unknown as { getLabelElement: () => HTMLElement; getZoneIds: () => string[] }).getLabelElement = () => label;
    (entry.zoneOverlay as unknown as { getZoneIds: () => string[] }).getZoneIds = () => ['land'];
    const three = ['gelon', 'hieron', 'theron'].map(id => el(id, 'character', { location: 'isle' }));
    world([isle, line, ...markers([[10, 200], [20, 200], [390, 200]]), ...three]);
    expect(standing()).toHaveLength(3);
    const top = 200 + parseFloat(row('gelon').parentElement!.style.top);
    expect(top >= 210 || top + 60 <= 190).toBe(true);
  });
  it('though the Location has a Pin that cannot be drawn', () => {
    world([isle, land, ...markers(), pin('p', 'isle', Number.NaN, 3), el('gelon', 'character', { location: 'isle' })]);
    expect(standing()).toEqual(['gelon']);
  });
  it('is not drawn before the map\'s Pins are', () => {
    patchSlice('data', { ...getState().data, loading: false, elements: [isle, land, ...markers(), el('gelon', 'character', { location: 'isle' })] } as never);
    standWithZones(entry);
    expect(standing()).toEqual([]);
  });
});

describe('everybody, by a right-click', () => {
  const eight = Array.from({ length: 8 }, (_, i) => who(`r${i}`, { local_updated_at: at(20 - i) }));
  /** Room for two names and the count alone: under the Pin and beside it, and nowhere else. */
  const narrow = (): void => { walls = [{ x: 0, y: 0, w: 400, h: 188 }, { x: 0, y: 276, w: 400, h: 124 }, { x: 0, y: 188, w: 150, h: 88 }, { x: 250, y: 188, w: 150, h: 88 }]; };

  it('goes with whoever leaves the Location', () => {
    const sword = el('sword', 'object', { location: 'gela' });
    world([gela, pin('p', 'gela'), sword]);
    showWhoIsThere(entry, 'p');
    expect(ghosts()).toEqual(['sword']);
    world([gela, pin('p', 'gela'), { ...sword, location: null } as Element]);
    expect(ghosts()).toEqual([]);
  });
  it('the count says shown only when all it stands for are shown, and one press shows them', () => {
    world([gela, pin('p', 'gela'), ...eight]);
    expect([standing().length, more().textContent]).toEqual([6, '+2']);
    press(more());
    expect([ghosts(), more().getAttribute('aria-pressed')]).toEqual([['r6', 'r7'], 'true']);
    narrow(); draw();
    expect([standing(), more().textContent, more().getAttribute('aria-pressed')]).toEqual([['r0', 'r1'], '+6', 'false']);
    press(more());
    expect([ghosts(), more().getAttribute('aria-pressed')]).toEqual([['r2', 'r3', 'r4', 'r5', 'r6', 'r7'], 'true']);
    press(more());
    expect([ghosts(), more().getAttribute('aria-pressed')]).toEqual([[], 'false']);
    // Room again, and then none: whoever stood in between is no ghost, and the count says so.
    press(more()); walls = []; draw(); narrow(); draw();
    expect([ghosts(), more().getAttribute('aria-pressed')]).toEqual([['r6', 'r7'], 'false']);
  });
  it('one taken away by hand stays away, and the next press takes the others', () => {
    world([gela, pin('p', 'gela'), ...eight]);
    press(more());
    press([...entry.container.querySelectorAll<HTMLElement>('.atlas-ghost-pin-icon')].find(g => g.title.startsWith('r6'))!, 'contextmenu');
    draw();
    expect(ghosts()).toEqual(['r7']);
    press(more());
    expect(ghosts()).toEqual([]);
  });
  it('on somebody else\'s Pin brings nobody who stands on the map already', () => {
    const hieron = who('hieron');
    world([gela, pin('p', 'gela'), pin('q', 'hieron', 60, 60), hieron, who('gelon'), el('sword', 'object', { location: 'gela' })]);
    expect(standing()).toEqual(['gelon']);
    showWhoIsThere(entry, 'q');
    expect(ghosts()).toEqual(['sword']);
    // Somebody who comes to stand later is no ghost there either.
    showWhoIsThere(entry, 'q');
    entry.hiddenPinTypes.add('character'); draw();
    showWhoIsThere(entry, 'q');
    expect(ghosts()).toEqual(['gelon', 'sword']);
    entry.hiddenPinTypes.clear(); draw();
    expect([standing(), ghosts()]).toEqual([['gelon'], ['sword']]);
    world([gela, pin('p', 'gela'), pin('q', 'hieron', 60, 60), hieron, who('gelon')]);
    showWhoIsThere(entry, 'q');
    expect(ghosts()).toEqual([]);
    expect(info).toHaveBeenLastCalledWith('Everybody who is there stands on the map already.');
  });
});
