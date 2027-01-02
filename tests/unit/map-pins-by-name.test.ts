/**
 * A Location with its own area in sight is its name alone (DESIGN_MAPS.md §3.15): which Pins (`core/pins-by-name.ts`),
 * and the same drawn on a real Leaflet map with the map's own syncs. Sizes are made up, since jsdom lays nothing out: a
 * letter is 7 px wide and a name 18 high. Presses, holds and looks in a real browser: `tests/e2e/a-wood-needs-no-sign.spec.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type L from 'leaflet';
import { noteOver, notePress } from '../../src/core/last-pointer';
import { pinsByName } from '../../src/core/pins-by-name';
import { defaultRegistry, type Element, type Pin } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { setMapOverride, type MapViewPrefs } from '../../src/core/map-view-prefs';

vi.mock('../../src/tabs/right/pin-visuals', async (orig) => ({ ...(await orig<object>()), pinVisualFor: () => ({ iconUrl: 'data:,', color: '#008300' }) }));

import { buildDateBar } from '../../src/tabs/right/map-date-bar';
import { refreshLabelDensity } from '../../src/tabs/right/map-label-density';
import { buildLayerSwitch, setLayerHidden } from '../../src/tabs/right/map-layer-switches';
import { mapTabCache, type MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';
import { syncPins } from '../../src/tabs/right/map-tab-pins';
import { syncZones } from '../../src/tabs/right/map-tab-zones';
import { Leaflet2DManager } from '../../src/visualization/leaflet-2d/Leaflet2DManager';
import { ZoneOverlay } from '../../src/visualization/leaflet-2d/ZoneOverlay';

const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, local_updated_at: '2027-01-01T10:00:00Z', ...more }) as unknown as Element;
const pin = (id: string, element_id: string, x: number, y: number): Pin => el(id, 'pin', { element_id, element_type: 'location', map_id: 'm', x, y }) as unknown as Pin;
const square = (x0: number, y0: number, w: number, h: number) => [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
const RING = square(100, 200, 120, 80);

describe('which Pins', () => {
  const wood = el('wood', 'location', { zone: 'trees' }), trees = el('trees', 'zone', { subtype: 'Forest' });
  const find = (elements: Element[], p: Pin, ring: typeof RING | null = RING) => [...pinsByName([p], new Map(elements.map(e => [e.id, e] as const)), id => (id === 'trees' ? ring : null))];
  it('one whose Location has a Zone of its own, as an area in sight, with the Pin inside it', () => {
    expect(find([wood, trees], pin('p', 'wood', 150, 240))).toEqual([['p', 'trees']]);
  });
  it('not outside the area, not where it is no area in sight, not with no Zone or one that is not here', () => {
    expect(find([wood, trees], pin('p', 'wood', 90, 240))).toEqual([]);
    expect(find([wood, trees], pin('p', 'wood', 150, 240), null)).toEqual([]);
    expect(find([wood, trees], pin('p', 'wood', 150, 240), RING.slice(0, 2))).toEqual([]);
    expect(find([el('wood', 'location'), trees], pin('p', 'wood', 150, 240))).toEqual([]);
    expect(find([wood], pin('p', 'wood', 150, 240))).toEqual([]);
  });
  it('only an area that says what it is: by its kind, or by a wood\'s green', () => {
    const by = (more: Record<string, unknown>) => find([wood, el('trees', 'zone', more)], pin('p', 'wood', 150, 240)).length === 1;
    for (const subtype of ['Forest', 'marsh', 'Range', 'Desert', 'Lake', 'Sea', 'Lake: salt']) expect([subtype, by({ subtype })]).toEqual([subtype, true]);
    for (const subtype of [undefined, 'Territory', 'Landmass', 'Coast', 'Ward']) expect([subtype, by({ subtype })]).toEqual([subtype, false]);
    expect([by({ atlas_color: ' #3B5740 ' }), by({ atlas_color: '#22d3ee' }), by({ subtype: 'Territory', atlas_color: '#3b5740' })]).toEqual([true, false, true]);
  });
  it('a Zone that several Locations have is no one\'s own: each keeps its sign', () => {
    expect(find([wood, trees, el('mill', 'location', { zone: 'trees' })], pin('p', 'wood', 150, 240))).toEqual([]);
    expect(find([wood, trees, el('owl', 'creature', { zone: 'trees' })], pin('p', 'wood', 150, 240))).toHaveLength(1);
  });
  it('a Location\'s alone: whoever else names a Zone keeps the sign', () => {
    expect(find([el('wood', 'creature', { zone: 'trees' }), trees], pin('p', 'wood', 150, 240))).toEqual([]);
  });
});

// Leaflet's own canvas draws a frame later, when a test may be over: for the whole file, not for each.
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_, k) => (k === 'measureText' ? (t: string) => ({ width: 7 * t.length }) : () => {}), set: () => true })) as never;

describe('on the map', () => {
  const SIDE = 400;
  let entry: MapTabCacheEntry, n = 0;
  const rect = (x: number, y: number, width: number, height: number): DOMRect => ({ left: x, top: y, right: x + width, bottom: y + height, x, y, width, height, toJSON: () => null }) as DOMRect;
  const prefs = (p: Partial<MapViewPrefs>): void => setMapOverride('m', p);
  /** A wood, by its kind (its green needs a real browser's drawing), of 120 by 80 with its Pin in the middle, in its own words or these. */
  const wood = (more: { zone?: Record<string, unknown>; loc?: Record<string, unknown>; map?: Record<string, unknown>; ring?: typeof RING; at?: [number, number] } = {}): Element[] => [
    el('m', 'map', { width: SIDE, height: SIDE, ...more.map }), el('trees', 'zone', { name: 'Crow Wood', subtype: 'Forest', ...more.zone }),
    ...(more.ring ?? RING).map((p, order) => el(`k${order}`, 'marker', { map_id: 'm', zone_id: 'trees', order, ...p })),
    el('wood', 'location', { name: 'Crow Wood', zone: 'trees', ...more.loc }), pin('p', 'wood', ...(more.at ?? [160, 240])),
  ];
  const draw = (elements = getState().data.elements): void => {
    mapTabCache.clear(); // the tab's own listener draws by itself, and would measure the background too
    patchSlice('data', { ...getState().data, loading: false, elements } as never);
    mapTabCache.set('m', entry);
    syncPins(entry); syncZones(entry);
    refreshLabelDensity(entry);
  };
  const byName = () => entry.manager.getPin('p')!.byName;
  /** What stands for the wood: its name and how far from the spot, its dot, or the sign. */
  const stands = (): string => {
    const shown = entry.container.querySelectorAll('.leaflet-marker-pane img.leaflet-marker-icon[alt="Crow Wood"]').length;
    const p = byName();
    if (!p) return shown === 1 ? 'sign' : 'nothing';
    return `${shown ? 'sign and ' : ''}${p.el.classList.contains('is-dot') ? 'dot' : `name ${Math.round(p.off.x)} ${Math.round(p.off.y)}`}`;
  };

  beforeEach(async () => {
    localStorage.clear(); document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = `map${++n}`;
    document.body.append(container);
    Object.defineProperties(container, { clientWidth: { value: SIDE }, clientHeight: { value: SIDE } });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === container) return rect(0, 0, SIDE, SIDE);
      return this.tagName === 'SPAN' ? rect(0, 0, 7 * (this.textContent ?? '').length, 18) : rect(0, 0, 0, 0);
    });
    const manager = new Leaflet2DManager({ containerId: container.id, canvasWidth: SIDE, canvasHeight: SIDE, showLabels: true, defaultIconSize: 32, defaultLabelOffset: 7 } as never);
    await manager.init();
    const toolbar = document.createElement('div');
    toolbar.append(buildLayerSwitch('zones'), buildLayerSwitch('pins'));
    entry = {
      mapId: 'm', worldId: 'w', container, manager, toolbar, dateBar: buildDateBar(), zoneDate: { kind: 'now' }, hiddenPinTypes: new Set(), hiddenZoneKinds: new Set(),
      chipStrip: document.createElement('div'), zoneStrip: Object.assign(document.createElement('div'), { style: 'display: none' }), tooltip: document.createElement('div'), trashZone: document.createElement('div'),
      zoneOverlay: new ZoneOverlay(manager.getMap()!, SIDE),
    } as unknown as MapTabCacheEntry;
    patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: 'w', name: 'w', state: 'local-only' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'w', time_current: 500 } } as never);
    patchSlice('ui', { ...getState().ui, selectedElementId: null });
  });
  afterEach(() => { entry.zoneOverlay!.dispose(); mapTabCache.clear(); vi.restoreAllMocks(); patchSlice('active', null); });

  it('the name in the middle of the wood and no sign; the area\'s own, the same, is not written beside it', () => {
    draw(wood());
    expect(stands()).toBe('name 0 0');
    expect(entry.zoneOverlay!.getLabelElement('trees')!.classList.contains('atlas-label-culled')).toBe(true);
    expect([...entry.container.querySelectorAll('.pin-label-text')].map(e => e.textContent)).toEqual(['Crow Wood']);
    const { el: button } = byName()!;
    expect([button.getAttribute('role'), button.tabIndex, button.getAttribute('aria-label')]).toEqual(['button', 0, 'Crow Wood']);
  });
  it('a finger on an area whose name stands at its Pin brings no second one, as a mouse over it does', () => {
    const over = (by: string, type = 'mouseover'): boolean => {
      notePress(by);
      const path = (entry.zoneOverlay as unknown as { entries: Map<string, { visibleLayer: L.Path }> }).entries.get('trees')!.visibleLayer;
      path.fire(type);
      return entry.zoneOverlay!.getLabelElement('trees')!.classList.contains('atlas-label-revealed');
    };
    draw(wood());
    expect(over('touch')).toBe(false);
    expect(over('mouse')).toBe(true);
    expect(over('touch', 'mouseout')).toBe(false);
    // A pen hovers, and so does a mouse that comes back after a touch.
    notePress('touch'); noteOver('mouse');
    const path = (entry.zoneOverlay as unknown as { entries: Map<string, { visibleLayer: L.Path }> }).entries.get('trees')!.visibleLayer;
    path.fire('mouseover');
    expect(entry.zoneOverlay!.getLabelElement('trees')!.classList.contains('atlas-label-revealed')).toBe(true);
  });
  it('an area narrower or lower than the name has it right under it, from its own middle', () => {
    draw(wood({ ring: square(140, 220, 50, 60), at: [150, 240] }));
    expect(stands()).toBe('name 15 35'); // the area ends 20 px under the spot; 6 of air, and half the name's 18
    draw(wood({ ring: square(100, 232, 120, 16) }));
    expect(stands()).toBe('name 0 23');
  });
  it('a line, a Pin outside, another map\'s or nobody\'s area: the sign', () => {
    draw(wood({ zone: { shape: 'line' } }));
    expect(stands()).toBe('sign');
    draw(wood({ at: [60, 240] }));
    expect(stands()).toBe('sign');
    draw(wood({ loc: { zone: null } }));
    expect(stands()).toBe('sign');
    draw(wood().map(e => (e.type === 'marker' ? { ...e, map_id: 'other' } as Element : e)));
    expect(stands()).toBe('sign');
    draw(wood());
    expect(stands()).toBe('name 0 0');
  });
  it('the sign is back while the area is hidden, by its switch or its date, and goes again with it', () => {
    draw(wood());
    setLayerHidden(entry, 'zones', true); refreshLabelDensity(entry);
    expect(stands()).toBe('sign');
    expect([...entry.container.querySelectorAll('.leaflet-2d-pin-label')].map(e => [e.textContent, (e as HTMLElement).style.display])).toEqual([['Crow Wood', '']]);
    setLayerHidden(entry, 'zones', false); refreshLabelDensity(entry);
    expect(stands()).toBe('name 0 0');
    draw(wood({ zone: { start_date: 600 } }));
    expect(stands()).toBe('sign');
  });
  it('the teardrop and a printed style keep their sign; a map with a picture does not', () => {
    prefs({ pin_style: 'pin-shape' }); draw(wood());
    expect(stands()).toBe('sign');
    prefs({ pin_style: 'icon' }); draw(wood({ map: { atlas_map_style: 'ink' }, zone: { subtype: 'Lake' } }));
    expect(stands()).toBe('sign');
    draw(wood({ map: { image_url: 'https://example.org/a.png' } }));
    expect(stands()).toBe('name 0 0');
  });
  it('where the Pins\' names are off, a dot: never, on hover, over the count', () => {
    for (const [p, want] of [[{ pin_labels: 'never' }, 'dot'], [{ pin_labels: 'hover' }, 'dot'], [{ pin_labels: 'threshold', pin_label_threshold: 0 }, 'dot'],
      [{ pin_labels: 'threshold', pin_label_threshold: 1 }, 'name 0 0'], [{ pin_labels: 'always' }, 'name 0 0'], [{ pin_labels: 'auto' }, 'name 0 0']] as const) {
      prefs(p); draw(wood());
      expect(stands(), JSON.stringify(p)).toBe(want);
      // The area's own name, the same, is written only where the Location's is not.
      expect(entry.zoneOverlay!.getLabelElement('trees')!.classList.contains('atlas-label-culled'), JSON.stringify(p)).toBe(want !== 'dot');
    }
    // With names off the sign that comes back brings none.
    prefs({ pin_labels: 'never' }); draw();
    setLayerHidden(entry, 'zones', true);
    expect(stands()).toBe('sign');
    expect([...entry.container.querySelectorAll<HTMLElement>('.leaflet-2d-pin-label')].map(e => e.style.display)).toEqual(['none']);
  });
  it('with no room in the middle it goes under the area; with none there either, the dot', () => {
    const near = [el('mill', 'location'), pin('q', 'mill', 176, 246)];
    draw([...wood(), ...near]);
    expect(stands()).toBe('name 0 55');
    // And where a finger finds both, the mill's sign has the press.
    const sign = entry.container.querySelector<HTMLElement>('img[alt="mill"]')!;
    expect(Number(byName()!.el.style.zIndex)).toBeLessThan(Number(sign.style.zIndex));
    draw([...wood(), ...near, el('ford', 'location'), pin('r', 'ford', 160, 185)]);
    expect(stands()).toBe('dot');
  });
  it('its place below the screen with the spot in sight: the dot', () => {
    draw(wood({ ring: square(140, -60, 50, 200), at: [165, 60] }));
    expect(stands()).toBe('dot');
  });
  it('nobody else\'s name lies on the dot', () => {
    prefs({ pin_labels: 'never' });
    // The marsh ends 5 px over the wood's Pin, and its name hangs there.
    const marsh = [el('marsh', 'zone', { name: 'Marsh' }), ...square(120, 245, 60, 60).map((p, order) => el(`w${order}`, 'marker', { map_id: 'm', zone_id: 'marsh', order, ...p }))];
    const moved = (): boolean => { const e = entry.zoneOverlay!.getLabelElement('marsh')!; return e.classList.contains('atlas-label-culled') || !!parseFloat(e.style.marginTop); };
    draw([...wood(), ...marsh].filter(e => e.type !== 'pin'));
    expect(moved()).toBe(false);
    draw([...wood(), ...marsh]);
    expect([stands(), moved()]).toEqual(['dot', true]);
  });
  it('a new name is the name at once, as text, also on the sign that comes back; with none there is the dot', () => {
    draw(wood());
    draw(wood({ loc: { name: '<b>Rook</b>' } }));
    expect([byName()!.words.textContent, byName()!.words.children.length, byName()!.el.getAttribute('aria-label')]).toEqual(['<b>Rook</b>', 0, '<b>Rook</b>']);
    setLayerHidden(entry, 'zones', true);
    expect([...entry.container.querySelectorAll('.leaflet-2d-pin-label')].map(e => e.textContent)).toEqual(['<b>Rook</b>']);
    setLayerHidden(entry, 'zones', false);
    draw(wood({ loc: { name: ' ' } }));
    expect(stands()).toBe('dot');
  });
  it('a city keeps its sign on the land drawn round it, until that is said to be a forest', () => {
    draw(wood({ zone: { subtype: 'Territory' } }));
    expect(stands()).toBe('sign');
    draw(wood());
    expect(stands()).toBe('name 0 0');
  });
  it('in the air round the name somebody else\'s letters have the press, and its own always', () => {
    draw(wood());
    const at = (e: HTMLElement, y: number) => { e.getBoundingClientRect = () => rect(100, y, 60, 18); };
    draw([...wood(), el('mill', 'location', { name: 'Mill' }), pin('q', 'mill', 160, 340)]);
    at(byName()!.words, 100);
    at(entry.container.querySelector<HTMLElement>('.leaflet-2d-pin-label .pin-label-text')!, 116);
    const p = entry.manager.getPin('p')!, q = entry.manager.getPin('q')!;
    expect([95, 110, 117, 125].map(y => entry.manager.pressIsHis(p, 130, y))).toEqual([true, true, true, false]);
    expect(entry.manager.pressIsHis(q, 130, 110)).toBe(true); // a sign has no air round it
    entry.manager.otherNameAt = () => true;
    expect([95, 110].map(y => entry.manager.pressIsHis(p, 130, y))).toEqual([false, true]);
  });
  it('and somebody else\'s dot has it as their letters do', () => {
    prefs({ pin_labels: 'never' });
    draw([...wood(), el('reeds', 'zone', { subtype: 'Marsh' }), ...square(240, 200, 120, 80).map((p, order) => el(`r${order}`, 'marker', { map_id: 'm', zone_id: 'reeds', order, ...p })),
      el('fen', 'location', { name: 'Fen', zone: 'reeds' }), pin('q', 'fen', 300, 240)]);
    const p = entry.manager.getPin('p')!, q = entry.manager.getPin('q')!;
    p.byName!.seen.getBoundingClientRect = () => rect(100, 100, 10, 10);
    q.byName!.seen.getBoundingClientRect = () => rect(100, 118, 10, 10);
    expect([105, 115, 123].map(y => entry.manager.pressIsHis(p, 105, y))).toEqual([true, true, false]);
    expect(entry.manager.pinNamedAt(105, 123)).toBe(q);
  });
  describe('in somebody\'s hand', () => {
    /** A name that stands under its small area, on its way: the Pin is at 300, 100 of the window just now. */
    const carried = () => {
      draw(wood({ ring: square(140, 220, 50, 60), at: [150, 240] }));
      const p = entry.manager.getPin('p')!, cut = vi.fn();
      p.marker.on('dragcut', cut);
      p.marker.fire('dragstart');
      p.marker.setLatLng([300, 300]);
      return { p, cut };
    };
    const left = (e: HTMLElement) => [...e.classList].filter(c => c === 'is-carried' || c === 'is-lifted');
    it('no pass moves the name, nor one that is only lifted; let go, the next does', () => {
      const { p } = carried();
      const was = { ...p.byName!.off };
      refreshLabelDensity(entry); syncZones(entry); refreshLabelDensity(entry);
      expect(p.byName!.off).toEqual(was);
      p.marker.fire('dragend');
      refreshLabelDensity(entry);
      expect(p.byName!.off).not.toEqual(was);
      const now = { ...p.byName!.off };
      p.byName!.el.classList.add('is-lifted');
      p.marker.setLatLng([240, 150]); refreshLabelDensity(entry);
      expect(p.byName!.off).toEqual(now);
    });
    it('cut short by hiding it or by its sign coming back, it is where it was and nothing of the carry is left', () => {
      const one = carried();
      entry.manager.setPinVisibility([]); entry.manager.setPinVisibility(['p']);
      expect([left(one.p.byName!.el), one.p.marker.getLatLng().lat, one.p.marker.getLatLng().lng, one.cut.mock.calls.length]).toEqual([[], 240, 150, 1]);
      draw([]); // and anew
      const two = carried();
      setLayerHidden(entry, 'zones', true);
      expect([stands(), left(two.p.marker.getElement()!), two.p.marker.getLatLng().lat, two.cut.mock.calls.length]).toEqual(['sign', [], 240, 1]);
      // A sign's own carry, which a sync ends, leaves as little.
      two.p.marker.fire('dragstart'); two.p.marker.getElement()!.classList.add('is-lifted');
      syncPins(entry);
      expect([left(two.p.marker.getElement()!), two.cut.mock.calls.length]).toEqual([[], 2]);
    });
  });
  it('the same after the Pins were hidden and shown', () => {
    draw(wood());
    setLayerHidden(entry, 'pins', true);
    expect(entry.container.querySelectorAll('.atlas-name-pin, .leaflet-2d-pin-label')).toHaveLength(0);
    setLayerHidden(entry, 'pins', false); refreshLabelDensity(entry);
    expect(stands()).toBe('name 0 0');
    expect(entry.container.querySelectorAll('.atlas-name-pin, .leaflet-2d-pin-label')).toHaveLength(1);
  });
  it('no round under it, and one under the sign again', () => {
    draw(wood());
    const rounds = () => entry.container.querySelectorAll('.atlas-pin-round').length;
    expect(rounds()).toBe(0);
    setLayerHidden(entry, 'zones', true);
    expect(rounds()).toBe(1);
  });
});
