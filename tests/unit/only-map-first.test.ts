/** A world with a single Map begins on that Map (1.172.0, `src/tabs/right/only-map-first.ts`), once, and never over what somebody chose. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, RightTabRef } from '../../src/core/types';
import { installOnlyMapFirst } from '../../src/tabs/right/only-map-first';

const el = (type: string, id: string): Element => ({ id, type, name: id }) as unknown as Element;
const FIXED: RightTabRef[] = [{ kind: 'context' }, { kind: 'family' }, { kind: 'map-index' }] as RightTabRef[];
const LIST = 2;
const shown = (): string => { const t = getState().ui.rightTabs[getState().ui.rightActiveIndex]; return t.kind === 'map' ? t.mapId : t.kind; };
const tabs = (list: RightTabRef[], active: number): void => patchSlice('ui', { ...getState().ui, rightTabs: list, rightActiveIndex: active });
const settle = () => new Promise(r => setTimeout(r, 0));
/** As the sidebar opens a world: the old one's list goes, the new one is named, its elements are read. */
async function open(worldId: string, elements: Element[]): Promise<void> {
  patchSlice('data', { elements: [], loading: true, loadingProgress: null } as never);
  patchSlice('active', { worldId, meta: { id: worldId, name: worldId } } as never);
  await settle();
  patchSlice('data', { elements, loading: false, loadingProgress: null } as never);
  await settle();
}
let off: () => void = () => {};
beforeEach(() => { localStorage.clear(); tabs(FIXED, LIST); off = installOnlyMapFirst(); });
afterEach(() => { off(); patchSlice('active', null); patchSlice('data', { elements: [], loading: false } as never); localStorage.clear(); });

describe('a world with a single Map', () => {
  it('begins on it, in a tab of that world', async () => {
    await open('a', [el('character', 'c'), el('map', 'm')]);
    expect(shown()).toBe('m');
    expect(getState().ui.rightTabs[3]).toMatchObject({ kind: 'map', mapId: 'm', worldId: 'a' });
  });
  it('with none, or two, the list stands', async () => {
    await open('a', [el('character', 'c')]);
    expect(shown()).toBe('map-index');
    await open('b', [el('map', 'm'), el('map', 'n')]);
    expect(shown()).toBe('map-index');
  });
  it('once: the list chosen afterwards stays, over a reload and another world too', async () => {
    await open('a', [el('map', 'm')]);
    tabs(getState().ui.rightTabs, LIST);
    await open('b', [el('character', 'c')]);
    await open('a', [el('map', 'm')]);
    expect(shown()).toBe('map-index');
    off(); off = installOnlyMapFirst(); await settle();
    expect(shown()).toBe('map-index');
  });
  it('in place of a map of another world, which keeps its tab; the Web and the family tree stay', async () => {
    await open('a', [el('map', 'm')]);
    await open('b', [el('map', 'n')]);
    expect([shown(), getState().ui.rightTabs.length]).toEqual(['n', 5]);
    for (const [i, kind] of ['context', 'family'].entries()) {
      tabs(FIXED, i);
      await open(`w${i}`, [el('map', 'x')]);
      expect(shown()).toBe(kind);
    }
  });
  it('never by the elements of the world before, still in the list as the new one is named', async () => {
    await open('a', [el('map', 'm'), el('map', 'n')]);
    patchSlice('active', { worldId: 'b', meta: { id: 'b', name: 'b' } } as never);
    patchSlice('data', { elements: [el('map', 'k')], loading: false } as never);
    await settle();
    expect(shown()).toBe('k');
  });
  it('a world that began empty is filled by somebody here: nothing opens by itself', async () => {
    await open('a', []);
    patchSlice('data', { elements: [el('map', 'm')], loading: false } as never);
    await settle();
    expect(shown()).toBe('map-index');
  });
  it('not while the guided tour runs, nor in its world once it has ended', async () => {
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true }));
    await open('a', [el('map', 'm')]);
    expect(shown()).toBe('map-index');
    localStorage.removeItem('atlas_tour_v1');
    patchSlice('data', { elements: [el('map', 'm')], loading: false } as never);
    await settle();
    expect(shown()).toBe('map-index');
  });
  it('a world left while it loads begins anew when it is opened again', async () => {
    await open('b', [el('character', 'c')]);
    patchSlice('active', { worldId: 'a', meta: { id: 'a', name: 'a' } } as never);
    patchSlice('data', { elements: [], loading: true } as never);
    await settle();
    await open('b', [el('character', 'c')]);
    tabs([...FIXED, { kind: 'map', mapId: 'old', label: 'Old', worldId: 'z' }] as RightTabRef[], 3);
    await open('a', [el('map', 'm')]);
    expect(shown()).toBe('m');
  });
  it('the list pressed while the world loads stays', async () => {
    tabs([...FIXED, { kind: 'map', mapId: 'old', label: 'Old', worldId: 'z' }] as RightTabRef[], 3);
    patchSlice('data', { elements: [], loading: true } as never);
    patchSlice('active', { worldId: 'a', meta: { id: 'a', name: 'a' } } as never);
    await settle();
    tabs(getState().ui.rightTabs, LIST);
    patchSlice('data', { elements: [el('map', 'm')], loading: false } as never);
    await settle();
    expect(shown()).toBe('map-index');
  });
});
