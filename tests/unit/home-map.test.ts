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
  it('points without a place are left out', () => {
    world([el('map', 'm'), pin('p', 'm', NaN, 3), pin('q', 'm', 50, 50)]);
    expect(buildHomeMap('w')!.querySelectorAll('circle').length).toBe(1);
    expect(view(buildHomeMap('w')!).every(Number.isFinite)).toBe(true);
  });
});
