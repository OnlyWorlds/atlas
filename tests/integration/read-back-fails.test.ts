/**
 * A world just downloaded (into a folder or this browser), brought down again or imported, whose files will not
 * list when they are read back (conv. 205, 1.125.103): it used to stand open on an empty list, and an import on the
 * list of the world before it. On the REAL store over a fake disk, since the second open reads what landed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { patchSlice, getState, subscribe } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { clearParkedStores, getActiveStore, setActiveStore } from '../../src/core/active-store';
import { setOpfsRootForTests } from '../../src/core/browser-worlds';
import { enqueueActivationTask } from '../../src/core/activation-chain';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { installWorldPrefsSync, __resetWorldPrefsForTests } from '../../src/core/world-prefs';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';

const TEST_BASE = 'https://test-ow.local/api/v2';
const SERVER_WORLD = '068e5012-d77c-799d-8000-95548fbae700';
const vault = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../../src/store/handle-vault', () => ({
  storeHandle: async (k: string, h: unknown) => { vault.set(k, h); },
  loadHandle: async (k: string) => vault.get(k) ?? null,
  ensureWritable: async () => true,
  queryWritable: async () => true,
  deleteHandle: async (k: string) => { vault.delete(k); },
  listHandleKeys: async () => [...vault.keys()],
}));
vi.mock('../../src/sync/make-online', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/sync/make-online')>()),
  buildV2Adapter: (apiKey: string, apiPin: string) => new OwV2ClientAdapter({ apiKey, apiPin, baseUrl: TEST_BASE }),
}));
vi.mock('../../src/sync/sync-attach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/sync/sync-attach')>()),
  attachSyncEngine: vi.fn(),
}));

import { createWorldFromImportedData, linkExistingApiWorldInRoot } from '../../src/setup/atlas-root-flow';
import { bringDownAgain } from '../../src/setup/bring-down-again';
import { activateWorld } from '../../src/sidebar/worlds-sidebar';
import { attachSyncEngine } from '../../src/sync/sync-attach';
import { saveRegistry } from '../../src/registry/registry';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { allLandings } from '../../src/store/land-behind';
import { toastManager } from '../../src/ui/toast-manager';

type Fix = { label: string; run: () => unknown };
let opfs: FakeDirHandle;
let said: Array<{ sentence: string; fixes: Fix[] }>;

beforeEach(async () => {
  opfs = new FakeDirHandle('opfs');
  setOpfsRootForTests(async () => opfs as unknown as FileSystemDirectoryHandle);
  vault.clear();
  vault.set('home-root', new FakeDirHandle('OnlyWorlds'));
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  const reg = { ...defaultRegistry(), pin: '1234', atlas_root: { handle_key: 'home-root', folder_name: 'OnlyWorlds' } } as never;
  saveRegistry(reg);
  patchSlice('registry', reg);
  mswServer.use(...statefulV2Handlers({ baseUrl: TEST_BASE, clock: new MonotonicClock('2026-01-01T00:00:00.000Z').next }).handlers);
  const server = new OwV2ClientAdapter({ apiKey: 'k', apiPin: '1234', baseUrl: TEST_BASE });
  for (const name of ['Alice', 'Bob']) await server.createElement('character', { name });
  said = [];
  vi.spyOn(toastManager, 'problem').mockImplementation(((p: { sentence: string }, o: { fixes: Fix[] }) => { said.push({ sentence: p.sentence, fixes: o.fixes }); }) as never);
  vi.mocked(attachSyncEngine).mockClear();
});
afterEach(async () => {
  await Promise.allSettled(allLandings().map((l) => l.landed));
  await getActiveStore()?.close().catch(() => {});
  setOpfsRootForTests(null);
  mswServer.resetHandlers();
  vi.restoreAllMocks();
});

/** The stores whose list refused, and every store closed so far. */
let refused: FsFolderStore[];
let closed: FsFolderStore[];
/** The open world's own list refuses `times` times (every other read of a list answers). */
function refuse(times: number): void {
  refused = [];
  closed = [];
  const realClose = FsFolderStore.prototype.close;
  vi.spyOn(FsFolderStore.prototype, 'close').mockImplementation(async function (this: FsFolderStore) { closed.push(this); return realClose.call(this); });
  const real = FsFolderStore.prototype.listElements;
  vi.spyOn(FsFolderStore.prototype, 'listElements').mockImplementation(async function (this: FsFolderStore, ...a: Parameters<typeof real>) {
    if (getActiveStore() === this && getState().active && times-- > 0) {
      refused.push(this);
      throw new DOMException('a directory would not list', 'InvalidStateError');
    }
    return real.apply(this, a);
  });
}
/** Every open queued so far has run. */
const settled = () => enqueueActivationTask(async () => {});

const link = (where: 'folder' | 'browser') => async () =>
  (await linkExistingApiWorldInRoot({ where, apiKey: 'k', apiPin: '1234', knownWorld: { id: SERVER_WORLD, name: 'Hollow Reach' } })).entry.id;
const imported = async () => {
  const plan = reconcile(parsePayload({ World: { name: 'Imported' }, Character: ['1', '2'].map((n) => ({ id: `068e5012-d77c-799d-8000-95548fbae70${n}`, name: `P${n}` })) }) as never, [] as never);
  return (await createWorldFromImportedData(plan as never, { where: 'browser' })).entry.id;
};
const broughtDown = async () => {
  const cleared = {
    id: 'w1', name: 'Hollow Reach', state: 'api-linked', where: 'browser', cleared_at: '2026-10-05T09:00:00.000Z', created_at: '2026-10-01T00:00:00.000Z',
    api: { world_id: SERVER_WORLD, api_key: 'k', world_name: 'Hollow Reach' },
    folder: { handle_key: `world-${SERVER_WORLD}`, folder_name: 'hollow-reach-dead', last_path_hint: '' },
  } as unknown as WorldRegistryEntry;
  const reg = { ...getState().registry, worlds: [cleared] };
  saveRegistry(reg);
  patchSlice('registry', reg);
  return (await bringDownAgain('w1')).entry.id;
};

const WAYS: Array<[string, () => Promise<string>]> = [
  ['downloaded into a folder', link('folder')],
  ['downloaded into this browser', link('browser')],
  ['brought down again', broughtDown],
  ['imported', imported],
];

describe('a world whose files will not read back once they have landed', () => {
  for (const [what, make] of WAYS) {
    it(`${what}: a passing fault opens it after all, whole, and nothing is said`, async () => {
      refuse(1);
      const id = await make();
      await settled();
      expect(getState().active?.worldId).toBe(id);
      expect(getState().data.elements).toHaveLength(2);
      expect(getState().data.loading).toBeFalsy();
      expect(said).toEqual([]);
      // One engine, on the store that is open.
      expect(vi.mocked(attachSyncEngine)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(attachSyncEngine).mock.calls[0][1]).toBe(getActiveStore());
    });

    it(`${what}: a lasting one leaves it closed and on the list, said with a retry that opens it`, async () => {
      refuse(2);
      const id = await make();
      await settled();
      expect(getState().active).toBeNull();
      expect(getActiveStore()).toBeNull();
      expect(getState().registry.worlds.map((w) => w.id)).toEqual([id]);
      // Both stores are closed, so no lock or heartbeat outlives them.
      expect(refused).toHaveLength(2);
      for (const s of refused) expect(closed).toContain(s);
      expect(said).toHaveLength(1);
      expect(said[0].sentence).toContain('opening this world');
      said[0].fixes.find((f) => f.label === 'Retry now')!.run();
      await settled();
      expect(getState().active?.worldId).toBe(id);
      expect(getState().data.elements).toHaveLength(2);
    });
  }

  for (const [what, make] of WAYS) {
    it(`${what}: the world before it is never shown under its name, nor an empty one that is still being read`, async () => {
      const first = await imported();
      expect(getState().data.elements.map((e) => e.name)).toEqual(['P1', 'P2']);
      const before = new Set(getState().data.elements);
      const wrong: string[] = [];
      const off = subscribe(() => {
        const s = getState();
        if (!s.active || s.active.worldId === first) return;
        if (s.data.elements.some((e) => before.has(e))) wrong.push('the last world\'s elements');
        if (s.data.elements.length === 0 && !s.data.loading) wrong.push('empty, not loading');
      });
      const id = await make();
      await settled();
      off();
      expect(getState().active?.worldId).toBe(id);
      expect(wrong).toEqual([]);
      expect(getState().data.loading).toBeFalsy();
    });
  }

  it('a world picked while the download ran is the one that opens', async () => {
    const other = await imported();
    const third = await imported();
    refuse(1);
    let pick: Promise<boolean> | null = null;
    await enqueueActivationTask(async () => {
      const real = OwV2ClientAdapter.prototype.listElements;
      vi.spyOn(OwV2ClientAdapter.prototype, 'listElements').mockImplementation(async function (this: OwV2ClientAdapter, ...a: Parameters<typeof real>) {
        pick ??= activateWorld(other, toastManager); // a click on a row, mid-download: it waits its turn on the chain
        return real.apply(this, a);
      });
      await link('browser')();
    });
    expect(refused).toHaveLength(1);
    expect(pick).not.toBeNull();
    expect(await pick).toBe(true);
    await settled();
    expect(getState().active?.worldId).toBe(other);
    expect(other).not.toBe(third);
  });

  it('a world picked while the download waited its turn is the one that opens', async () => {
    const other = await imported();
    const third = await imported();
    refuse(1);
    let go = () => {};
    const gate = new Promise<void>((r) => { go = r; });
    const busy = enqueueActivationTask(() => gate);
    const changedMind = activateWorld(third, toastManager); // a pick before it, dropped for the later one
    const task = enqueueActivationTask(link('browser'));
    const pick = activateWorld(other, toastManager);
    go();
    await Promise.all([busy, task]);
    expect(await changedMind).toBe(false);
    expect(refused).toHaveLength(1);
    expect(await pick).toBe(true);
    await settled();
    expect(getState().active?.worldId).toBe(other);
  });

  it('a world picked while an import\'s list was read, its open already running, keeps the screen', async () => {
    const other = await imported();
    await imported();
    let pick: Promise<boolean> | null = null;
    const real = FsFolderStore.prototype.listElements;
    vi.spyOn(FsFolderStore.prototype, 'listElements').mockImplementation(async function (this: FsFolderStore, ...a: Parameters<typeof real>) {
      if (!pick && getActiveStore() === this && getState().active) {
        pick = activateWorld(other, toastManager); // an import is off the chain, so this open starts at once
        await vi.waitFor(() => expect(opening).toBe(true), { interval: 1 });
        throw new DOMException('a directory would not list', 'InvalidStateError');
      }
      return real.apply(this, a);
    });
    const open = FsFolderStore.prototype.open;
    let opening = false;
    vi.spyOn(FsFolderStore.prototype, 'open').mockImplementation(async function (this: FsFolderStore, ...a: Parameters<typeof open>) {
      if (pick) { opening = true; await new Promise((r) => setTimeout(r, 40)); } // the picked world's, still under way as the import gives up
      return open.apply(this, a);
    });
    await imported();
    expect(getState().active).toBeNull();
    expect(await pick).toBe(true);
    await settled();
    expect(getState().active?.worldId).toBe(other);
  });

  it('a world closed on purpose while its list was read is not opened again', async () => {
    let shut = false;
    const real = FsFolderStore.prototype.listElements;
    vi.spyOn(FsFolderStore.prototype, 'listElements').mockImplementation(async function (this: FsFolderStore, ...a: Parameters<typeof real>) {
      if (!shut && getActiveStore() === this && getState().active) { shut = true; setActiveStore(null); patchSlice('active', null); throw new Error('FsFolderStore not open'); }
      return real.apply(this, a);
    });
    await imported();
    await settled();
    expect(shut).toBe(true);
    expect(getState().active).toBeNull();
    expect(said).toEqual([]);
  });

  for (const [what, make] of WAYS) {
    if (what === 'brought down again') continue; // its set-up replaces the list, the world before it included
    it(`${what}: a note of the last world, changed as this one takes its place, stays out of its folder`, async () => {
      __resetWorldPrefsForTests();
      const first = await imported();
      const off = installWorldPrefsSync();
      const write = vi.spyOn(FsFolderStore.prototype, 'writeWorldPrefs');
      const meta = FsFolderStore.prototype.readWorldMeta;
      let noted = false;
      vi.spyOn(FsFolderStore.prototype, 'readWorldMeta').mockImplementation(async function (this: FsFolderStore, ...a: Parameters<typeof meta>) {
        // The last read before the new world takes the screen: the last one has been released by now.
        if (!noted && getActiveStore() === null) {
          noted = true;
          const r = getState().registry;
          patchSlice('registry', { ...r, worlds: r.worlds.map((w) => (w.id === first ? { ...w, notes: 'NOTES OF FIRST' } : w)) } as never);
        }
        return meta.apply(this, a);
      });
      await make();
      await new Promise((r) => setTimeout(r, 400));
      off();
      expect(noted).toBe(true);
      expect(JSON.stringify(write.mock.calls)).not.toContain('NOTES OF FIRST');
    });
  }

  it('the Data room says a world is opening, then what it holds', async () => {
    const id = await imported();
    const { mountImportRoom } = await import('../../src/middle/import-room');
    const host = document.createElement('div');
    patchSlice('data', { elements: [], loading: true, loadingProgress: null });
    const off = mountImportRoom(host, toastManager);
    expect(host.textContent).toContain('Opening world…');
    expect(host.textContent).not.toContain('has no elements yet');
    patchSlice('data', { ...getState().data, loading: false });
    expect(host.textContent).toContain('This world has no elements yet');
    off();
    expect(id).toBe(getState().active?.worldId);
  });
});
