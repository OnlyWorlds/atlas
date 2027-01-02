/** The world's map, small, on a phone's Home (1.178.0, `src/middle/home-map.ts`). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';

let narrow = true;
vi.mock('../../src/layout/narrow-layout', async real => ({ ...(await real<object>()), isNarrow: () => narrow }));
const shown: string[] = [];
vi.mock('../../src/tabs/right/map-index-tab', async real => ({ ...(await real<object>()), showMapTab: (m: { id: string }) => { shown.push(m.id); } }));
const { buildHomeMap, mapForHome } = await import('../../src/middle/home-map');

const el = (type: string, id: string, more: object = {}): Element => ({ id, type, name: id, ...more }) as unknown as Element;
const pin = (id: string, map_id: string, x: number, y: number) => el('pin', id, { map_id, element_id: 'l', x, y });
const shore = (zone_id: string, map_id: string, at: Array<[number, number]>) => at.map(([x, y], i) => el('marker', `${zone_id}-${i}`, { map_id, zone_id, x, y, order: i }));
const SQUARE: Array<[number, number]> = [[400, 400], [600, 400], [600, 600], [400, 600]];
const world = (elements: Element[]): void => {
  patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'W' } } as never);
  patchSlice('data', { elements, loading: false } as never);
};
const view = (card: HTMLElement) => card.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number);
beforeEach(() => { narrow = true; shown.length = 0; });
afterEach(() => { patchSlice('active', null); patchSlice('data', { elements: [], loading: false } as never); });

describe('which map', () => {
  const two = [el('map', 'a'), el('map', 'b'), el('map', 'empty'), pin('p', 'a', 1, 1), pin('q', 'b', 1, 1), pin('r', 'b', 2, 2)];
  it('the one open last in this world, else the one that holds most; never one with nothing on it', () => {
    expect(mapForHome(two, [])!.map.id).toBe('b');
    expect(mapForHome(two, ['b', 'a', 'empty', 'of-another-world'])!.map.id).toBe('a');
    expect(mapForHome([el('map', 'empty')], ['empty'])).toBeNull();
  });
});

describe('the card', () => {
  it('only where the map does not stand beside Home, and only for a map that holds something', () => {
    world([el('map', 'm'), pin('p', 'm', 5, 5)]);
    expect(buildHomeMap('w')).not.toBeNull();
    narrow = false;
    expect(buildHomeMap('w')).toBeNull();
    narrow = true;
    world([el('map', 'm')]);
    expect(buildHomeMap('w')).toBeNull();
  });
  it('is cut to the land: a Pin far out falls outside', () => {
    world([el('map', 'm', { width: 1000, height: 1000 }), el('zone', 'z'), ...shore('z', 'm', SQUARE), pin('far', 'm', 10, 990)]);
    const [x, y, w, h] = view(buildHomeMap('w')!);
    expect([x < 400 && x + w > 600, y > 350 && y + h < 650, Math.abs(w / h - 2.4) < 0.01]).toEqual([true, true, true]);
  });
  it('a press opens its map, and a name or a colour from the world is never markup', () => {
    world([el('map', 'm', { name: '<img src=x onerror=1>', background_color: 'red;}' }), el('zone', 'z', { atlas_color: '"><script>' }), ...shore('z', 'm', SQUARE)]);
    const card = buildHomeMap('w')!;
    expect([card.querySelector('img'), card.querySelector('script'), card.querySelector('bdi')!.textContent]).toEqual([null, null, '<img src=x onerror=1>']);
    card.click();
    expect(shown).toEqual(['m']);
  });
  it('stands the way the map does: stored points count from the bottom, a drawing from the top', () => {
    world([el('map', 'm', { width: 1000, height: 800 }), pin('high', 'm', 100, 700), pin('low', 'm', 100, 100), el('zone', 'z'), ...shore('z', 'm', SQUARE)]);
    const card = buildHomeMap('w')!;
    expect([...card.querySelectorAll('circle')].map(c => c.getAttribute('cy'))).toEqual(['100', '700']);
    expect(card.querySelector('path')!.getAttribute('d')).toBe('M400 400L600 400L600 200L400 200Z');
    const [, y, , h] = view(card);
    expect(y < 200 && y + h > 400).toBe(true);
  });
  it('a coast of ten thousand points is drawn, thinner, and what comes after it too', () => {
    const coast: Array<[number, number]> = Array.from({ length: 10_000 }, (_, i) => [500 + 300 * Math.cos(i / 10_000 * 2 * Math.PI), 500 + 300 * Math.sin(i / 10_000 * 2 * Math.PI)]);
    world([el('map', 'm'), el('zone', 'z'), el('zone', 'y'), ...shore('z', 'm', coast), ...shore('y', 'm', SQUARE)]);
    const paths = [...buildHomeMap('w')!.querySelectorAll('path')];
    expect([paths.length, paths[0].getAttribute('d')!.split('L').length <= 401]).toEqual([2, true]);
  });
  const ring = (r: number): Array<[number, number]> => [[500 - r, 500 - r], [500 + r, 500 - r], [500 + r, 500 + r], [500 - r, 500 + r]];
  const first = (id: string) => buildHomeMap('w')!.querySelectorAll('path')[0]?.getAttribute('d')?.startsWith(`M${500 - Number(id)} `);
  it('three hundred rivers never leave out the land, and the larger area lies under the smaller, whichever was drawn first', () => {
    const rivers = Array.from({ length: 300 }, (_, i) => [el('zone', `r${i}`, { shape: 'line' }), ...shore(`r${i}`, 'm', [[1, i], [900, i]])]).flat();
    world([el('map', 'm', { width: 1000, height: 1000 }), ...rivers, el('zone', 'lake'), ...shore('lake', 'm', ring(50)), el('zone', 'land'), ...shore('land', 'm', ring(300))]);
    expect([buildHomeMap('w')!.querySelectorAll('path').length, first('300')]).toEqual([200, true]);
  });
  it('a picture that could not be read is asked for again at the next draw', async () => {
    let asked = 0;
    const store = await import('../../src/core/active-store');
    const spy = vi.spyOn(store, 'getActiveStore').mockReturnValue({ getMediaBlob: async () => { asked++; return null; } } as never);
    world([el('map', 'm', { image_media_id: 'pic' })]);
    buildHomeMap('w'); await new Promise(r => setTimeout(r, 0));
    buildHomeMap('w'); await new Promise(r => setTimeout(r, 0));
    spy.mockRestore();
    expect(asked).toBe(2);
  });
  it('shows what the map shows at the world\u2019s now', () => {
    world([el('map', 'm'), el('zone', 'old', { start_date: 1, end_date: 50 }), el('zone', 'here', { start_date: 400 }), ...shore('old', 'm', SQUARE), ...shore('here', 'm', SQUARE)]);
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'W', time_current: 500 } } as never);
    expect(buildHomeMap('w')!.querySelectorAll('path').length).toBe(1);
  });
  it('the same card goes back in while nothing on it changed, and another stands there once something did', () => {
    const all = [el('map', 'm', { width: 1000, height: 1000 }), pin('p', 'm', 50, 50)];
    world(all);
    const card = buildHomeMap('w');
    world([...all, el('character', 'c')]);
    expect(buildHomeMap('w')).toBe(card);
    world([...all, pin('q', 'm', 60, 60)]);
    expect(buildHomeMap('w')).not.toBe(card);
  });
  it('the map in front comes before one opened later', () => {
    world([el('map', 'a'), el('map', 'b'), pin('p', 'a', 1, 1), pin('q', 'b', 1, 1)]);
    const ui = getState().ui;
    patchSlice('ui', { ...ui, rightTabs: [{ kind: 'map-index' }, { kind: 'map', mapId: 'a', label: 'a', worldId: 'w' }, { kind: 'map', mapId: 'b', label: 'b', worldId: 'w' }], rightActiveIndex: 1 } as never);
    try { expect(buildHomeMap('w')!.querySelector('bdi')!.textContent).toBe('a'); } finally { patchSlice('ui', ui); }
  });
  it('one corner of an area is nothing to see, and neither is a number out of this world', () => {
    world([el('map', 'm'), el('zone', 'z'), ...shore('z', 'm', [[1, 1], [2, 2]]), pin('p', 'm', 1e300, 5)]);
    expect(buildHomeMap('w')).toBeNull();
  });
  it('points without a place are left out', () => {
    world([el('map', 'm'), pin('p', 'm', NaN, 3), pin('q', 'm', 50, 50)]);
    expect(buildHomeMap('w')!.querySelectorAll('circle').length).toBe(1);
    expect(view(buildHomeMap('w')!).every(Number.isFinite)).toBe(true);
  });
});
