/**
 * A layout recipe's way back (`x_layout.settings.origin`: the method's 0 in the Map's own coordinates) is only true
 * while every Pin less `origin` is the method's point. The two acts that change every Pin of a Map by no whole shift,
 * the flip and the scale onto a first picture, take it off before the first Pin moves.
 */
import { describe, it, expect } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { flipMapVertically } from '../../src/core/map-flip';
import { withoutLayoutOrigin } from '../../src/core/layout-recipe';
import { rescaleSketchOntoImage } from '../../src/middle/map-attach-scale';

const RECIPE = { note: 'kept', method: 'by-links-3d', settings: { margin: 4, origin: [27, 50, 0], tiers: { a: [1] } }, after: 1 };
const KEPT = { note: 'kept', method: 'by-links-3d', settings: { margin: 4, tiers: { a: [1] } }, after: 1 };

/** A Map of two Pins; `log` holds each write in order: the Map's, or a Pin's. */
async function made(x_layout: unknown): Promise<{ store: MockFolderStore; map: string; log: string[] }> {
  const store = new MockFolderStore();
  await store.open(null);
  const map = await store.createElement('map', { name: 'Plate', width: 100, height: 100, ...(x_layout === undefined ? {} : { x_layout }) } as never);
  for (const y of [10, 60]) {
    const loc = await store.createElement('location', { name: `Keep ${y}` });
    await store.createElement('pin', { map_id: map.id, element_id: loc.id, element_type: 'location', x: 10, y } as never);
  }
  const log: string[] = [];
  const update = store.updateElement.bind(store);
  store.updateElement = async (id, patch) => { log.push(id === map.id ? 'map' : 'pin'); return update(id, patch); };
  const updatePin = store.updatePin.bind(store);
  store.updatePin = async (id, patch) => { log.push('pin'); return updatePin(id, patch); };
  const updateWith = store.updateElementWith.bind(store);
  store.updateElementWith = async (id, mutate) => updateWith(id, ex => {
    const patch = mutate(ex);
    if (patch) log.push(id === map.id ? 'map' : 'pin');
    return patch;
  });
  return { store, map: map.id, log };
}
const recipeOf = async (store: MockFolderStore, id: string) => (await store.getElement(id) as unknown as { x_layout?: unknown }).x_layout;

const ACTS = {
  flip: (s: MockFolderStore, id: string) => flipMapVertically(s, id),
  scale: (s: MockFolderStore, id: string) => rescaleSketchOntoImage(s, id, { w: 100, h: 100 }, { w: 400, h: 200 }),
} as const;

describe.each(Object.keys(ACTS) as Array<keyof typeof ACTS>)('%s', name => {
  it('takes origin off before the first pin moves, the rest of the recipe byte for byte', async () => {
    const { store, map, log } = await made(RECIPE);
    await ACTS[name](store, map);
    expect(JSON.stringify(await recipeOf(store, map))).toBe(JSON.stringify(KEPT));
    expect(log[0]).toBe('map');
    expect(log.filter(l => l === 'map')).toHaveLength(1);
    expect(log.filter(l => l === 'pin').length).toBeGreaterThanOrEqual(2);
  });

  it('writes no Map that holds none', async () => {
    for (const recipe of [undefined, KEPT, { method: 'hand' }, 'words', [1]]) {
      const { store, map, log } = await made(recipe);
      await ACTS[name](store, map);
      expect(log).not.toContain('map');
      expect(JSON.stringify(await recipeOf(store, map))).toBe(JSON.stringify(recipe));
    }
  });
});

it('a Map with no Pins keeps its recipe whole: nothing moved', async () => {
  for (const act of Object.values(ACTS)) {
    const store = new MockFolderStore();
    await store.open(null);
    const map = await store.createElement('map', { name: 'Bare', width: 100, height: 100, x_layout: RECIPE } as never);
    await act(store, map.id);
    expect(await recipeOf(store, map.id)).toEqual(RECIPE);
  }
});

describe('withoutLayoutOrigin', () => {
  it('reads any value under origin, a malformed one too, and leaves the Map it was given alone', () => {
    const map = { x_layout: { method: 'by-links-3d', settings: { origin: 'far' } } };
    expect(withoutLayoutOrigin(map)).toEqual({ x_layout: { method: 'by-links-3d', settings: {} } });
    expect(map.x_layout.settings).toEqual({ origin: 'far' });
    expect(withoutLayoutOrigin({})).toBeNull();
  });
});
