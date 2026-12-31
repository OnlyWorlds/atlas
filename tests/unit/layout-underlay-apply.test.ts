/**
 * The canvas seam of the layout underlay: a pictureless laid-out Map's background is the flat backdrop and then
 * its ground (the picture at the recipe's rectangle, the zones on it), and its diff key moves when the ground's
 * zones move, so the open tab redraws. A Map with its own picture never gets the underlay.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const storeMock: { getMediaBlob: (id: string) => Promise<Blob | null> } = { getMediaBlob: async () => null };
vi.mock('../../src/core/active-store', () => ({ getActiveStore: () => storeMock }));
vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
import { applyMapBackground, forgetBackground, sourceKey } from '../../src/tabs/right/map-tab-backgrounds';
import { patchSlice } from '../../src/core/state';
import type { Element, WorldMap } from '../../src/core/types';
import type { MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';

const recipe = { method: 'trail-by-place', settings: { ground: { map: 'g', width: 100, height: 50 }, margin: 10 } };
const layout = { id: 'm', type: 'map', name: 'Layout', width: 120, height: 70, x_layout: recipe } as unknown as WorldMap;
const ground = { id: 'g', type: 'map', name: 'Ground', width: 100, height: 50, image_url: 'https://media.example/g.webp' } as unknown as WorldMap;
const river = { id: 'z', type: 'zone', name: 'River', shape: 'line' } as unknown as Element;
const mk = (order: number, x: number, y: number) => ({ id: `k${order}`, type: 'marker', map_id: 'g', zone_id: 'z', order, x, y } as unknown as Element);

function entryWith() {
  const calls: string[] = [];
  const manager = {
    setBackgroundFlat: vi.fn(() => calls.push('flat')),
    setBackgroundImage: vi.fn(() => calls.push('image')),
    addBackgroundUnderlay: vi.fn((..._args: unknown[]) => calls.push('underlay')),
    addBackgroundUnderlayShapes: vi.fn((_shapes: unknown, _color: string) => calls.push('shapes')),
    getMap: () => null,
  };
  const container = document.createElement('div');
  const entry = { manager, container, objectUrls: [] as string[], lastBg: '' } as unknown as MapTabCacheEntry;
  return { entry, manager, calls };
}

describe('the layout underlay on the canvas', () => {
  beforeEach(() => { patchSlice('data', { elements: [layout, ground, river, mk(0, 0, 0), mk(1, 100, 50)] } as never); });

  it('backdrop, then the ground picture at the recipe\'s rectangle, then its zones moved by the margin', async () => {
    const { entry, manager, calls } = entryWith();
    await applyMapBackground(entry, layout, 2000, 2000);
    expect(calls).toEqual(['flat', 'underlay', 'shapes']);
    expect(manager.addBackgroundUnderlay).toHaveBeenCalledWith('https://media.example/g.webp', { x: 10, y: 10 }, { x: 110, y: 60 }, expect.any(Function));
    expect(manager.addBackgroundUnderlayShapes.mock.calls[0][0]).toEqual([{ line: true, points: [{ x: 10, y: 10 }, { x: 110, y: 60 }] }]);
  });

  it('a sea\'s water for its colour is a colour here: the frame stays, and the dark round it; with no ground under it, the sea', async () => {
    const sea = { ...layout, background_color: '#0c2531' } as WorldMap;
    const { entry, manager } = entryWith();
    await applyMapBackground(entry, sea, 2000, 2000);
    expect(manager.setBackgroundFlat).toHaveBeenLastCalledWith('#0c2531');
    expect(entry.container.style.backgroundColor).toBe('rgb(10, 10, 10)');
    await applyMapBackground(entry, { ...sea, x_layout: null } as unknown as WorldMap, 2000, 2000);
    expect(manager.setBackgroundFlat).toHaveBeenLastCalledWith('#0c2531', '#0c2531');
    expect(entry.container.style.backgroundColor).toBe('rgb(12, 37, 49)');
  });

  it('a Map with its own picture keeps it, with no underlay', async () => {
    const { entry, calls } = entryWith();
    await applyMapBackground(entry, { ...layout, image_url: 'https://own.example/a.png' } as WorldMap, 2000, 2000);
    expect(calls).toEqual(['image']);
  });

  it('a slow local ground picture lands nothing once a newer apply began', async () => {
    let release!: (b: Blob) => void;
    const slow = new Promise<Blob>((r) => { release = r; });
    storeMock.getMediaBlob = vi.fn(() => slow);
    const localGround = { ...ground, image_url: '', image_media_id: 'med-1' } as WorldMap;
    patchSlice('data', { elements: [layout, localGround, river, mk(0, 0, 0), mk(1, 100, 50)] } as never);
    const { entry, calls } = entryWith();
    const a = applyMapBackground(entry, layout, 2000, 2000);
    patchSlice('data', { elements: [layout, ground, river, mk(0, 0, 0), mk(1, 100, 50)] } as never);
    await applyMapBackground(entry, layout, 2000, 2000);
    release(new Blob(['x']));
    await a;
    expect(calls).toEqual(['flat', 'flat', 'underlay', 'shapes']);
  });

  it('the key moves when the ground\'s river moves', () => {
    const before = sourceKey(layout);
    patchSlice('data', { elements: [layout, ground, river, mk(0, 0, 0), mk(1, 99, 50)] } as never);
    expect(sourceKey(layout)).not.toBe(before);
  });
});

describe('a Map whose online picture does not load', () => {
  const own = { id: 'm2', type: 'map', name: 'Skerry', width: 120, height: 70, image_url: 'https://own.example/a.png' };
  const hint = (entry: MapTabCacheEntry) => entry.container.querySelector('.atlas-map-imgfail-hint')?.textContent ?? null;
  const fails = (manager: ReturnType<typeof entryWith>['manager']) => (manager.setBackgroundImage.mock.calls as unknown as Array<[string, number, number, () => void]>).slice(-1)[0][3]();

  it('shows the file kept with the world, at the same size, and says so', async () => {
    storeMock.getMediaBlob = vi.fn(async () => new Blob(['x']));
    const { entry, manager, calls } = entryWith();
    await applyMapBackground(entry, { ...own, image_media_id: 'med-1' } as unknown as WorldMap, 2000, 2000);
    fails(manager);
    await vi.waitFor(() => expect(calls).toEqual(['image', 'image']));
    expect((manager.setBackgroundImage.mock.calls as unknown[][])[1].slice(0, 3)).toEqual(['blob:x', 120, 70]);
    expect(hint(entry)).toContain('kept with this world');
    // that one unreadable too: the flat canvas, as ever
    fails(manager);
    expect(calls).toEqual(['image', 'image', 'flat']);
  });

  it('the person\'s view of the Map is left where it was, and one line stands, not two', async () => {
    storeMock.getMediaBlob = vi.fn(async () => new Blob(['x']));
    const { entry, manager } = entryWith();
    const view = { setMaxBounds: vi.fn(), fitBounds: vi.fn() };
    (manager as unknown as { getMap: () => unknown }).getMap = () => view;
    await applyMapBackground(entry, { ...own, image_media_id: 'med-1' } as unknown as WorldMap, 2000, 2000);
    fails(manager);
    await vi.waitFor(() => expect(manager.setBackgroundImage).toHaveBeenCalledTimes(2));
    expect(view.fitBounds).toHaveBeenCalledTimes(1);
    fails(manager);
    expect(entry.container.querySelectorAll('.atlas-map-imgfail-hint')).toHaveLength(1);
  });

  it('the tab closed while the file is read: nothing drawn, no address left behind', async () => {
    let release!: (b: Blob) => void;
    storeMock.getMediaBlob = vi.fn(() => new Promise<Blob>((r) => { release = r; }));
    const { entry, manager, calls } = entryWith();
    await applyMapBackground(entry, { ...own, image_media_id: 'med-1' } as unknown as WorldMap, 2000, 2000);
    fails(manager);
    await vi.waitFor(() => expect(storeMock.getMediaBlob).toHaveBeenCalled());
    forgetBackground(entry);
    release(new Blob(['x']));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(['image']);
    expect(entry.objectUrls).toEqual([]);
  });

  it('a laid-out Map\'s ground: its own file stands in where its address is dead', async () => {
    storeMock.getMediaBlob = vi.fn(async () => new Blob(['x']));
    patchSlice('data', { elements: [layout, { ...ground, image_media_id: 'med-g' }, river, mk(0, 0, 0), mk(1, 100, 50)] } as never);
    const { entry, manager } = entryWith();
    await applyMapBackground(entry, layout, 2000, 2000);
    (manager.addBackgroundUnderlay.mock.calls[0] as unknown[])[3] instanceof Function && ((manager.addBackgroundUnderlay.mock.calls[0] as unknown[])[3] as () => void)();
    await vi.waitFor(() => expect(manager.addBackgroundUnderlay).toHaveBeenCalledTimes(2));
    expect((manager.addBackgroundUnderlay.mock.calls[1] as unknown[]).slice(0, 3)).toEqual(['blob:x', { x: 10, y: 10 }, { x: 110, y: 60 }]);
    expect(hint(entry)).toBeNull();
  });

  it('with no file here, the flat canvas and the line there was', async () => {
    const { entry, manager, calls } = entryWith();
    await applyMapBackground(entry, own as unknown as WorldMap, 2000, 2000);
    fails(manager);
    await vi.waitFor(() => expect(calls).toEqual(['image', 'flat']));
    expect(hint(entry)).toContain('did not load; check it');
  });

  it('a newer picture set meanwhile is not covered by the old file', async () => {
    let release!: (b: Blob) => void;
    storeMock.getMediaBlob = vi.fn(() => new Promise<Blob>((r) => { release = r; }));
    const { entry, manager, calls } = entryWith();
    await applyMapBackground(entry, { ...own, image_media_id: 'med-1' } as unknown as WorldMap, 2000, 2000);
    fails(manager);
    await vi.waitFor(() => expect(storeMock.getMediaBlob).toHaveBeenCalled());
    await applyMapBackground(entry, { ...own, image_url: 'https://own.example/b.png' } as unknown as WorldMap, 2000, 2000);
    release(new Blob(['x']));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(['image', 'image']);
    expect(hint(entry)).toBeNull();
  });
});
