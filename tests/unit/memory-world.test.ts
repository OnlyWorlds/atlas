/**
 * A public world read from memory (`src/core/memory-world.ts`, conv. 188): its
 * row is never saved, what the rooms remember about it goes with it, another
 * world in its place lets it go, and its address is the world's link again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import {
  holdMemoryWorld, letMemoryWorldGo, linkOfMemoryAddress, memoryWorldId, memoryWorldRoot, prefStore, watchMemoryWorlds,
} from '../../src/core/memory-world';
import { filesWhereOf, isBrowserWorld, worldHandleFor } from '../../src/core/browser-worlds';
import { memoryDirectory } from '../../src/store/memory-dir';
import { __setRegistryTabBaseForTests, adoptStoredRegistry, saveRegistry, storedRegistry } from '../../src/registry/registry';
import { getCameraState, saveCameraState } from '../../src/core/map-camera-persist';
import { captureOpenWorld, takePendingOpen, takePendingOpenElements, takePendingOpenWriting } from '../../src/core/open-capture';
import type { WorldRegistryEntry } from '../../src/core/types';

const W = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const E = '01a1b17c-0000-7000-8000-000000000001';
const M = '01a1b17c-0000-7000-8000-000000000002';
const ID = memoryWorldId(W);
const before = getState();
const row = (id: string, where?: 'memory' | 'browser'): WorldRegistryEntry =>
  ({ id, name: id, state: 'local-only', where, folder: { handle_key: id, folder_name: id }, ...(where === 'memory' ? { copy_of: { world_id: W } } : {}) }) as unknown as WorldRegistryEntry;
const active = (worldId: string) => ({ worldId, meta: {}, opened: true }) as never;

beforeEach(() => {
  localStorage.clear();
  __setRegistryTabBaseForTests(null);
  patchSlice('registry', { ...before.registry, worlds: [] });
});
afterEach(() => {
  letMemoryWorldGo(ID);
  for (const k of ['active', 'data', 'ui', 'registry'] as const) patchSlice(k, before[k] as never);
});

describe('its row', () => {
  it('is left out of every save, being open included, and another tab\'s save leaves it here', () => {
    saveRegistry({ ...getState().registry, worlds: [row('own', 'browser')], active_world_id: 'own' });
    patchSlice('registry', { ...storedRegistry() });
    holdMemoryWorld(row(ID, 'memory'), memoryDirectory());
    const open = { ...getState().registry, active_world_id: ID };
    patchSlice('registry', open);
    expect(saveRegistry(open)).toBe(true);
    expect(storedRegistry().worlds.map(w => w.id)).toEqual(['own']);
    expect(storedRegistry().active_world_id).toBe('own');
    expect(JSON.stringify({ ...localStorage })).not.toContain(W);
    const now = adoptStoredRegistry(getState().registry) ?? getState().registry;
    expect(now.worlds.map(w => w.id).sort()).toEqual(['own', ID].sort());
    expect(now.active_world_id).toBe(ID);
  });

  it('is Atlas\'s own storage, never browser storage, and opens on its memory', async () => {
    const root = memoryDirectory();
    const entry = row(ID, 'memory');
    holdMemoryWorld(entry, root);
    expect(isBrowserWorld(entry)).toBe(false);
    expect(filesWhereOf(entry)).toBe('browser');
    expect(await worldHandleFor(entry)).toEqual({ kind: 'ok', handle: root });
    letMemoryWorldGo(ID);
    expect(await worldHandleFor(entry)).toEqual({ kind: 'gone' });
  });
});

describe('what the rooms remember', () => {
  it('is read back while it is open and gone with it, the browser\'s own untouched', () => {
    saveCameraState('other', { center: [1, 1], zoom: 1 });
    const stored = JSON.stringify({ ...localStorage });
    holdMemoryWorld(row(ID, 'memory'), memoryDirectory());
    saveCameraState(M, { center: [5, 6], zoom: 2 });
    expect(getCameraState(M)?.zoom).toBe(2);
    expect(getCameraState('other')?.zoom).toBe(1);
    expect(JSON.stringify({ ...localStorage })).toBe(stored);
    letMemoryWorldGo(ID);
    expect(getCameraState(M)).toBeNull();
    expect(prefStore()).toBe(localStorage);
  });
});

describe('letting it go', () => {
  it('waits until another world is open and read, then takes its row, its map tabs and its files', () => {
    const stop = watchMemoryWorlds();
    try {
      holdMemoryWorld(row(ID, 'memory'), memoryDirectory());
      patchSlice('ui', { ...getState().ui, rightTabs: [{ kind: 'context' }, { kind: 'map', mapId: M, label: 'x', worldId: ID }, { kind: 'map-index' }], rightActiveIndex: 2 });
      patchSlice('data', { ...getState().data, loading: false }); // held, not opened yet: it stays
      expect(memoryWorldRoot(ID)).not.toBeNull();
      patchSlice('active', active(ID));
      patchSlice('data', { ...getState().data, loading: true });
      patchSlice('active', active('other'));
      expect(memoryWorldRoot(ID)).not.toBeNull(); // the other may still fail to be read
      patchSlice('data', { ...getState().data, loading: false });
      expect(memoryWorldRoot(ID)).toBeNull();
      expect(getState().registry.worlds).toEqual([]);
      expect(getState().ui.rightTabs).toEqual([{ kind: 'context' }, { kind: 'map-index' }]);
      expect(getState().ui.rightActiveIndex).toBe(1);
    } finally { stop(); }
  });
});

describe('its address', () => {
  it('is the link that opens the same place, unless this tab holds the world', () => {
    const at = (rest: string) => linkOfMemoryAddress(`#/w/${ID}${rest}`);
    expect(at('')).toBe(`#/open/${W}`);
    expect(at('/settings/world')).toBe(`#/open/${W}`);
    expect(at(`/element/${E}`)).toBe(`#/open/${W}/element/${E}`);
    expect(at(`/timeline/${E}`)).toBe(`#/open/${W}/element/${E}`);
    expect(at(`/map/${M}`)).toBe(`#/open/${W}/element/${M}`);
    expect(at(`/map/${M}/element/${E}`)).toBe(`#/open/${W}/element/${E}`);
    expect(at('/writing')).toBe(`#/open/${W}/writing`);
    expect(at(`/writing/${E}`)).toBe(`#/open/${W}/writing/${E}`);
    expect(linkOfMemoryAddress(`#/w/${W}/element/${E}`)).toBeNull();
    expect(linkOfMemoryAddress('#/')).toBeNull();
    holdMemoryWorld(row(ID, 'memory'), memoryDirectory());
    expect(at(`/element/${E}`)).toBeNull();
  });

  it('is captured as the link, and a link opened over it leaves the open world\'s address standing', () => {
    const hist = { state: null, replaceState: (_s: unknown, _t: string, url: string) => { hash = url; } };
    let hash = `#/w/${ID}/element/${E}`;
    const loc = { get hash() { return hash; } };
    expect(captureOpenWorld(loc, hist as never)).toBe(true);
    expect(hash).toBe('#/');
    expect(takePendingOpen()).toBe(W);
    expect(takePendingOpenElements()).toEqual([E]);
    holdMemoryWorld(row(ID, 'memory'), memoryDirectory());
    patchSlice('active', active(ID));
    hash = `#/open/${E}/writing`;
    expect(captureOpenWorld(loc, hist as never)).toBe(true);
    expect(hash).toBe(`#/w/${ID}`);
    expect(takePendingOpen()).toBe(E);
    expect(takePendingOpenWriting()).toEqual({ narrativeId: null });
  });
});
