/** Another world's map tab stays open and is never the one in front (1.177.0, `src/tabs/right/front-tab.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, RightTabRef } from '../../src/core/types';
import { frontIndex, frontTab, ofAnotherWorld } from '../../src/tabs/right/front-tab';
import { mountRightPane } from '../../src/tabs/right/right-pane';

const map = (id: string): Element => ({ id, type: 'map', name: `Map ${id}` }) as unknown as Element;
const tab = (mapId: string, worldId?: string): RightTabRef => ({ kind: 'map', mapId, label: `Map ${mapId}`, worldId }) as RightTabRef;
const FIXED: RightTabRef[] = [{ kind: 'context' }, { kind: 'family' }, { kind: 'map-index' }] as RightTabRef[];
const world = (worldId: string, elements: Element[]): void => {
  patchSlice('active', { worldId, meta: { id: worldId, name: worldId } } as never);
  patchSlice('data', { elements, loading: false, loadingProgress: null } as never);
};
const tabs = (rightTabs: RightTabRef[], rightActiveIndex: number): void => patchSlice('ui', { ...getState().ui, rightTabs, rightActiveIndex });
const toasts = { show: () => {}, success: () => {}, error: () => {}, info: () => {} } as never;

let bar: HTMLElement, pane: HTMLElement, off: () => void;
const drawn = (): string[] => [...bar.querySelectorAll<HTMLElement>('.atlas-tab')].map(t => t.dataset.tabMapId ?? t.dataset.tabKind!);
const front = (): string | undefined => { const t = bar.querySelector<HTMLElement>('.atlas-tab.active'); return t?.dataset.tabMapId ?? t?.dataset.tabKind; };

beforeEach(() => {
  localStorage.clear();
  patchSlice('registry', { ...getState().registry, worlds: [{ id: 'a', name: 'Sunken Reach' }, { id: 'b', name: 'Ember' }] } as never);
  bar = document.createElement('div'); pane = document.createElement('div');
  document.body.append(bar, pane);
  off = mountRightPane({ tabBar: bar, pane, toasts });
});
afterEach(() => {
  off(); bar.remove(); pane.remove();
  patchSlice('active', null);
  patchSlice('data', { elements: [], loading: false } as never);
  patchSlice('registry', { ...getState().registry, worlds: [] } as never);
  tabs(FIXED, 2);
  localStorage.clear();
});

describe('a map tab of another world', () => {
  it('gives its place to the map list in a new world, and is still there', () => {
    tabs([...FIXED, tab('m', 'a')], 3);
    world('b', []);
    expect([front(), drawn()]).toEqual(['map-index', ['context', 'map-index', 'm']]);
    expect(pane.querySelector('[data-role="map-stale-pane"]')).toBeNull();
    expect(bar.querySelector<HTMLElement>('[data-tab-map-id="m"]')!.title).toBe('A map of Sunken Reach. Click to close its tab');
  });
  it('is in front again in its own world: nothing was written', () => {
    tabs([...FIXED, tab('m', 'a')], 3);
    world('b', []);
    expect(getState().ui.rightActiveIndex).toBe(3);
    expect(frontTab({ ...getState(), active: { worldId: 'a' }, data: { elements: [map('m')] } })).toMatchObject({ mapId: 'm' });
  });
  it("stands behind this world's own, however early it was opened; each press reaches its own tab", () => {
    tabs([...FIXED, tab('m', 'a'), tab('n', 'a'), tab('k', 'b')], 2);
    world('b', [map('k')]);
    expect(drawn()).toEqual(['context', 'map-index', 'k', 'm', 'n']);
    bar.querySelector<HTMLElement>('[data-tab-map-id="n"]')!.click();
    expect(getState().ui.rightTabs.map(t => (t.kind === 'map' ? t.mapId : t.kind))).toEqual(['context', 'family', 'map-index', 'm', 'k']);
    expect(front()).toBe('map-index');
  });
  it('closed while it is the chosen one, unseen, leaves the map list in front', () => {
    tabs([...FIXED, tab('m', 'a')], 3);
    world('b', []);
    bar.querySelector<HTMLElement>('[data-tab-map-id="m"]')!.click();
    expect([front(), drawn()]).toEqual(['map-index', ['context', 'map-index']]);
  });
  it('one without its world named counts as another world’s only where the map is not here', () => {
    const s = (elements: Element[]) => ({ active: { worldId: 'b' }, data: { elements } });
    expect([ofAnotherWorld(tab('m'), s([])), ofAnotherWorld(tab('m'), s([map('m')])), ofAnotherWorld(tab('m', 'a'), s([map('m')]))]).toEqual([true, false, false]);
  });
});

it('while a world is read its own map is not called missing, and a press on its tab closes nothing', () => {
  tabs([...FIXED, tab('m', 'b')], 3);
  patchSlice('data', { elements: [], loading: true, loadingProgress: null } as never);
  patchSlice('active', { worldId: 'b', meta: { id: 'b', name: 'Ember' } } as never);
  const own = () => bar.querySelector<HTMLElement>('[data-tab-map-id="m"]')!;
  expect([front(), pane.textContent, own().classList.contains('atlas-tab-stale')]).toEqual(['m', '', false]);
  own().click();
  expect(front()).toBe('m');
  patchSlice('data', { elements: [], loading: false, loadingProgress: null } as never);
  expect([pane.textContent?.includes('no longer in this world'), own().classList.contains('atlas-tab-stale')]).toEqual([true, true]);
});

it("closing another world's tab changes nothing of what is on screen", () => {
  tabs([...FIXED, tab('k', 'b'), tab('m', 'a')], 4);
  world('b', ['k', ...Array.from({ length: 13 }, (_, i) => `k${i}`)].map(map));
  const search = () => pane.querySelector<HTMLInputElement>('input')!;
  search().value = 'k2';
  search().dispatchEvent(new Event('input', { bubbles: true }));
  bar.querySelector<HTMLElement>('[data-tab-map-id="m"]')!.click();
  expect(front()).toBe('map-index');
  expect(search().value).toBe('k2');
});

it("closing this world's own tab leaves another world's waiting one chosen", () => {
  tabs([...FIXED, tab('k', 'b'), tab('m', 'a')], 4);
  world('b', [map('k')]);
  bar.querySelector<HTMLElement>('[data-tab-map-id="k"] [data-role="close"]')!.click();
  expect([front(), getState().ui.rightTabs[getState().ui.rightActiveIndex]]).toEqual(['map-index', tab('m', 'a')]);
});

it("a map gone from this very world keeps its place and says so", () => {
  tabs([...FIXED, tab('m', 'b')], 3);
  world('b', []);
  expect([front(), frontIndex(getState())]).toEqual(['m', 3]);
  expect(pane.textContent).toContain('This map is no longer in this world');
});
