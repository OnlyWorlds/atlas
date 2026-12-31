/** The way to a Pin on a map with no picture: the smallest area round it, whole, clear of what lies over the map. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import L from 'leaflet';
import { getState, patchSlice } from '../../src/core/state';
import { roomBeside, showItsArea } from '../../src/tabs/right/map-way-to-pin';
import { storageToLeaflet } from '../../src/visualization/leaflet-2d/CoordinateUtils';
import { ZoneOverlay } from '../../src/visualization/leaflet-2d/ZoneOverlay';

// jsdom names no 3d transforms, and without them Leaflet knows whole zooms only.
Object.assign(L.Browser, { svg: true, any3d: true });

describe('the room beside what is over a map', () => {
  const pane = { w: 400, h: 800 };
  const [bar, zooms] = [{ left: 6, top: 8, right: 394, bottom: 148 }, { left: 350, top: 720, right: 390, bottom: 790 }];
  it('is all of it, or what the bar leaves', () => {
    expect(roomBeside(pane, [], { w: 1, h: 1 })).toEqual({ left: 0, top: 0, right: 400, bottom: 800 });
    expect(roomBeside(pane, [bar], { w: 1, h: 1 })).toEqual({ left: 0, top: 148, right: 400, bottom: 800 });
  });
  it('a corner costs a wide shape some height and a tall one some width', () => {
    expect(roomBeside(pane, [bar, zooms], { w: 300, h: 100 })).toEqual({ left: 0, top: 148, right: 400, bottom: 720 });
    expect(roomBeside(pane, [bar, zooms], { w: 100, h: 900 })).toEqual({ left: 0, top: 148, right: 350, bottom: 800 });
  });
  it('what lies outside the pane costs nothing', () => {
    expect(roomBeside(pane, [{ left: 0, top: -90, right: 400, bottom: 0 }], { w: 1, h: 1 })).toEqual({ left: 0, top: 0, right: 400, bottom: 800 });
  });
});

describe('the view', () => {
  const H = 2000;
  let map: L.Map, over: ZoneOverlay, wrapper: HTMLElement, entry: never;
  const square = (x: number, y: number, r: number) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]].map(([a, b]) => ({ x: a, y: b }));
  const rect = (left: number, top: number, right: number, bottom: number) => () => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => null });
  const theMap = (more: object = {}) => patchSlice('data', { ...getState().data, elements: [{ id: 'm', type: 'map', name: 'M', width: H, height: H, ...more }] } as never);
  /** Where a square stands in the pane now. */
  const seen = (x: number, y: number, r: number) => {
    const at = (a: number, b: number) => map.latLngToContainerPoint(storageToLeaflet({ x: a, y: b }, H));
    const [a, b] = [at(x - r, y + r), at(x + r, y - r)];
    return { left: Math.round(a.x), top: Math.round(a.y), right: Math.round(b.x), bottom: Math.round(b.y) };
  };
  beforeEach(() => {
    wrapper = document.createElement('div');
    const box = document.createElement('div');
    wrapper.append(box);
    document.body.append(wrapper);
    Object.defineProperties(box, { clientWidth: { value: 390 }, clientHeight: { value: 640 } });
    box.getBoundingClientRect = rect(0, 100, 390, 740) as never;
    map = L.map(box, { crs: L.CRS.Simple, zoomAnimation: false, fadeAnimation: false, zoomSnap: 0.25, minZoom: -4, maxZoom: 4 });
    map.setMaxBounds(L.latLngBounds([0, 0], [H, H]).pad(0.15));
    map.setView([1000, 1000], -1);
    over = new ZoneOverlay(map, H);
    entry = { mapId: 'm', container: box, wrapper, zoneOverlay: over, manager: { getConfig: () => ({ canvasHeight: H }) } } as never;
    theMap();
    over.addZone({ id: 'isle', mode: 'polygon', points: square(900, 1000, 500) });
    over.addZone({ id: 'wood', mode: 'polygon', points: square(900, 1000, 200) });
    over.addZone({ id: 'road', mode: 'line', points: square(900, 1000, 10) });
  });
  afterEach(() => { over.dispose(); map.remove(); document.body.innerHTML = ''; });

  it('shows the smallest area in sight whole, with air round it, as large as that lets it', () => {
    expect(showItsArea(entry, map, { x: 1050, y: 1000 })).toBe(true);
    expect(seen(900, 1000, 200)).toEqual({ left: 28, top: 153, right: 362, bottom: 487 });
    expect(map.options.zoomSnap).toBe(0.25);
    over.setZoneVisible('wood', false);
    expect(showItsArea(entry, map, { x: 1050, y: 1000 })).toBe(true);
    expect(seen(900, 1000, 500)).toEqual({ left: 28, top: 153, right: 362, bottom: 487 });
  });
  it('is clear of the bar over the map', () => {
    const bar = document.createElement('div');
    bar.className = 'atlas-map-bar';
    bar.getBoundingClientRect = rect(6, 108, 384, 448) as never;
    wrapper.append(bar);
    showItsArea(entry, map, { x: 900, y: 1000 });
    const s = seen(900, 1000, 200);
    expect([s.top >= 348 + 27, s.bottom <= 640 - 27, s.left >= 0]).toEqual([true, true, true]);
  });
  it('never comes closer than a Pin is shown, and stands off where the map\'s edge would leave the area under the bar', () => {
    over.addZone({ id: 'hut', mode: 'polygon', points: square(900, 1000, 10) });
    showItsArea(entry, map, { x: 900, y: 1000 });
    expect([map.getZoom(), seen(900, 1000, 0)]).toEqual([1, { left: 195, top: 320, right: 195, bottom: 320 }]);
    const bar = document.createElement('div');
    bar.className = 'atlas-map-bar';
    bar.getBoundingClientRect = rect(6, 100, 384, 300) as never;
    wrapper.append(bar);
    // As large as the map, which a pane higher than it holds in its middle.
    over.addZone({ id: 'land', mode: 'polygon', points: square(1000, 1000, 1000) });
    showItsArea(entry, map, { x: 1900, y: 1900 });
    const { top, bottom } = seen(1000, 1000, 1000);
    expect([top >= 200, bottom - top > 200]).toEqual([true, true]);
  });
  it('leaves it to the caller where the area does not fit even from as far off as the map goes', () => {
    map.setMaxBounds(L.latLngBounds([0, 0], [12000, 12000]).pad(0.15));
    over.addZone({ id: 'mainland', mode: 'polygon', points: square(6000, 6000, 5900) });
    const before = map.getZoom();
    expect([showItsArea(entry, map, { x: 11600, y: 11600 }), map.getZoom()]).toEqual([false, before]);
  });
  it('leaves the way as it was in no area, and on a map with a picture', () => {
    const before = [map.getZoom(), map.getCenter()];
    expect(showItsArea(entry, map, { x: 1900, y: 1900 })).toBe(false);
    theMap({ image_url: 'https://x.y/z.png' });
    expect(showItsArea(entry, map, { x: 900, y: 1000 })).toBe(false);
    expect([map.getZoom(), map.getCenter()]).toEqual(before);
  });
});
