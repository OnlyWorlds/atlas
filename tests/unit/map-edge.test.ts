/** Beside the map: which presses count, how much longer a side becomes, and who is offered it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { setActiveStore } from '../../src/core/active-store';
import { beyondMap, longer, pressedBesideMap } from '../../src/tabs/right/map-edge';
import type { MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';

const S = { width: 2000, height: 1000 };
const M = '00000000-0000-4000-8000-0000000000a1';
const info = vi.fn();
const toasts = { info, error: vi.fn(), show: vi.fn(), success: vi.fn(), problem: vi.fn() } as never;
let entry: MapTabCacheEntry;
function world(map: Record<string, unknown> = {}, reg: Record<string, unknown> = {}): void {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: 'w', name: 'w', state: 'local-only', ...reg }] } as never);
  patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'w' } } as never);
  patchSlice('data', { ...getState().data, elements: [{ id: M, type: 'map', name: 'The valley', ...S, ...map }] } as never);
}
beforeEach(() => {
  info.mockClear();
  document.body.innerHTML = '<div id="c"><div class="atlas-map-placement-hint"><span class="atlas-map-placement-hint-text">Click where a Location stands</span></div></div>';
  entry = { mapId: M, worldId: 'w', container: document.getElementById('c')! } as unknown as MapTabCacheEntry;
  world();
});
afterEach(() => { document.body.innerHTML = ''; setActiveStore(null); patchSlice('active', null); });
const press = (x: number, y: number): boolean => pressedBesideMap(entry, { x, y }, S, toasts);
const offer = (): string | null => document.querySelector('[data-action="grow-map"]')?.textContent ?? null;
const said = (): string | null => document.querySelector('[data-role="map-edge"]')?.textContent ?? null;

describe('a press beside the map', () => {
  it('a hundredth past the edge still counts as the edge; the storage counts from the bottom left', () => {
    expect(beyondMap({ x: 2020, y: 1010 }, S)).toBeNull();
    expect(beyondMap({ x: -20, y: -10 }, S)).toBeNull();
    expect(beyondMap({ x: 5, y: 1011 }, S)).toEqual({ up: true, right: false, other: false });
    expect(beyondMap({ x: 2021, y: 5 }, S)).toEqual({ up: false, right: true, other: false });
    expect(beyondMap({ x: 5, y: -11 }, S)).toEqual({ up: false, right: false, other: true });
  });
  it('a side grows by a quarter, or past the press, to a round number', () => {
    expect(longer(1000, 1020)).toBe(1250);
    expect(longer(1000, 1900)).toBe(2100);
    expect(longer(2048, 2100)).toBe(2600);
  });
  it('offers the side that is short, and nothing below or to the left', () => {
    expect(press(5, 5)).toBe(false);
    expect(press(5, 1100)).toBe(true); expect([said(), offer()]).toEqual(['The map ends here.', 'Make it taller']);
    expect(press(2100, 5)).toBe(true); expect(offer()).toBe('Make it wider');
    expect(press(2100, 1100)).toBe(true); expect(offer()).toBe('Make it larger');
    expect(document.querySelectorAll('[data-role="map-edge"]')).toHaveLength(1);
    expect(press(5, -100)).toBe(true); expect([said(), offer()]).toEqual(['The map ends here. It can grow above and to the right.', null]);
    expect(press(-100, 1100)).toBe(true); expect(offer()).toBeNull();
    expect(press(5, 5)).toBe(false); expect(said()).toBeNull();
    expect(info).not.toHaveBeenCalled();
  });
  it('a map with a picture has its picture\'s size; somebody else\'s map is not offered', () => {
    world({ image_url: 'https://example.com/m.png' }); press(5, 1100);
    expect([said(), offer()]).toEqual(['The map ends here.', null]);
    press(5, -100); expect(said()).toBe('The map ends here.'); // nor is it said of a map that cannot grow
    world({ created_by: 'somebody' }, { state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } }); press(5, 1100);
    expect(offer()).toBeNull();
  });
  it('with no line on the map (a right-click, a drop) it is said in a message', () => {
    document.querySelector('.atlas-map-placement-hint')!.remove();
    expect(press(5, 1100)).toBe(true);
    expect(info).toHaveBeenCalledWith('The map ends here, so nothing was put there.');
  });
  it('writes the one side, once for a double press', async () => {
    let file: Record<string, unknown> = { ...S };
    const updateElementWith = vi.fn(async (_id: string, mutate: (e: never) => object | null) => { await new Promise(r => setTimeout(r, 5)); const p = mutate(file as never); if (p) file = { ...file, ...p }; });
    setActiveStore({ updateElementWith, listElements: async () => getState().data.elements } as never);
    press(5, 1100);
    const b = document.querySelector<HTMLButtonElement>('[data-action="grow-map"]')!;
    b.click(); b.click();
    await vi.waitFor(() => expect(file).toEqual({ width: 2000, height: 1250 }));
    expect(updateElementWith).toHaveBeenCalledTimes(1);
    // Another program made it far larger meanwhile, one side of it: that side stays, the other grows.
    file = { width: 2000, height: 5000 };
    press(2100, 1100);
    document.querySelector<HTMLButtonElement>('[data-action="grow-map"]')!.click();
    await vi.waitFor(() => expect(file).toEqual({ width: 2500, height: 5000 }));
  });
});
