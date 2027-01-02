/**
 * What somebody would like to find out next is kept in this browser's registry alone (`core/find-out.ts`): "Did the
 * priest do it?" must not be in the world a game master hands to the players.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { setActiveStore } from '../../src/core/active-store';
import { BROWSER_HOME, setOpfsRootForTests } from '../../src/core/browser-worlds';
import { REGISTRY_STORAGE_KEY } from '../../src/core/constants';
import { findOutOf, writeFindOut, writeFound } from '../../src/core/find-out';
import { buildPagePayload } from '../../src/core/share-payload';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldRegistryEntry, type WorldsRegistry } from '../../src/core/types';
import { WORLD_PREF_KEYS, prefsOf } from '../../src/core/world-prefs';
import { buildWorldExport } from '../../src/import/export-world';
import { __setRegistryTabBaseForTests, adoptStoredRegistry, deleteWorldEntry, saveRegistry } from '../../src/registry/registry';
import { downloadWorld } from '../../src/setup/world-download';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { FakeDirHandle } from '../fixtures/fake-fs';

vi.setConfig({ testTimeout: 60_000 });

const LINE = 'Did the priest do it?';
const WID = '0192a000-aaaa-7bbb-8ccc-000000000001';
const DIR = 'hollow-reach-0192a000-1a2b';
const asDir = (d: FakeDirHandle) => d as unknown as FileSystemDirectoryHandle;
const entry = (over: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry => ({
  id: 'w1', name: 'Hollow Reach', state: 'local-only', where: 'browser', created_at: '2026-10-05T00:00:00.000Z',
  folder: { handle_key: `world-${WID}`, folder_name: DIR }, notes: 'The notes go along', ...over,
});
const stored = (): WorldsRegistry => JSON.parse(localStorage.getItem(REGISTRY_STORAGE_KEY)!) as WorldsRegistry;
const now = () => new Date().toISOString();
let store: FsFolderStore;
let world: FakeDirHandle;

beforeEach(async () => {
  localStorage.clear();
  __setRegistryTabBaseForTests(null);
  const opfs = new FakeDirHandle('opfs');
  world = await (await opfs.getDirectoryHandle(BROWSER_HOME, { create: true })).getDirectoryHandle(DIR, { create: true });
  world.put('world.json', JSON.stringify({ id: WID, name: 'Hollow Reach' }));
  setOpfsRootForTests(async () => asDir(opfs));
  store = new FsFolderStore({ tabId: 't', disableHeartbeat: true });
  await store.open(asDir(world));
  await store.createElement('character', { name: 'The priest', description: 'Wrings his hands' } as never);
  setActiveStore(store);
  const reg = { ...defaultRegistry(), worlds: [entry()] };
  saveRegistry(reg);
  patchSlice('registry', reg);
  patchSlice('active', { worldId: 'w1', meta: { id: WID, name: 'Hollow Reach' }, opened: true } as never);
  writeFindOut('w1', LINE, now());
  // An answer not put anywhere yet, its question with it: every check below holds for both.
  writeFound('w1', LINE, 'The priest did', now());
});
afterEach(async () => {
  await store.close().catch(() => {});
  setActiveStore(null);
  setOpfsRootForTests(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
});

describe('kept in this browser alone', () => {
  it('on the world\'s entry, and in nothing that leaves it', async () => {
    expect(JSON.stringify(stored())).toContain(LINE);
    const cur = getState().registry.worlds[0];
    expect(findOutOf(cur)?.text).toBe(LINE);

    // What goes into the folder beside the world, its notes among it.
    expect(WORLD_PREF_KEYS as readonly string[]).not.toContain('find_out');
    expect(JSON.stringify(prefsOf(cur))).toContain('The notes go along');
    expect(JSON.stringify(prefsOf(cur))).not.toContain(LINE);

    expect(JSON.stringify(await buildWorldExport(store))).toContain('Wrings his hands');
    expect(JSON.stringify(await buildWorldExport(store))).not.toContain(LINE);

    let bytes: Uint8Array | null = null;
    await downloadWorld(cur, { kind: 'test' as const, write: async (_: string, b: Uint8Array) => { bytes = b; } });
    const files = Object.entries(unzipSync(bytes!)).map(([name, b]) => `${name}\n${new TextDecoder().decode(b)}`).join('\n');
    expect(files).toContain('Wrings his hands');
    expect(files).not.toContain(LINE);

    const all = await store.listElements();
    const page = { id: 'p', type: 'narrative', subtype: 'page', name: 'For the players', atlas_page_blocks: [{ id: 'b', kind: 'element', element_id: all[0].id, fields: ['description'] }] } as unknown as Element;
    expect(JSON.stringify(buildPagePayload(page, [page, ...all]))).not.toContain(LINE);
  });

  it('no other file of Atlas reads it', () => {
    const src = join(__dirname, '../../src');
    const readers: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(p) && /\bfind_out\b|\bfound_out\b/.test(readFileSync(p, 'utf8'))) readers.push(relative(src, p).split(sep).join('/'));
      }
    };
    walk(src);
    expect(readers.sort()).toEqual(['core/find-out.ts', 'core/types.ts']);
  });

  it('Forget world takes it along, and nothing written later brings the world back', () => {
    const reg = deleteWorldEntry(getState().registry, 'w1');
    saveRegistry(reg);
    expect(JSON.stringify(stored())).not.toContain(LINE);
    // Another tab that hasn't heard of it writes a last word.
    writeFindOut('w1', 'And the sexton?', now());
    expect(stored().worlds).toEqual([]);
  });
});

describe('two tabs', () => {
  const elsewhere = (find_out: WorldRegistryEntry['find_out']): void => {
    const s = stored();
    localStorage.setItem(REGISTRY_STORAGE_KEY, JSON.stringify({ ...s, worlds: s.worlds.map(w => ({ ...w, find_out })) }));
  };

  it('the newest text counts, whichever tab writes last', () => {
    const early = new Date(Date.now() - 5000).toISOString();
    elsewhere({ text: 'Who rang the bell?', at: new Date(Date.now() - 1000).toISOString() });
    writeFindOut('w1', 'typed before that', early);
    expect(findOutOf(stored().worlds[0])?.text).toBe('Who rang the bell?');
    writeFindOut('w1', 'typed after it', now());
    expect(findOutOf(stored().worlds[0])?.text).toBe('typed after it');
  });

  it('this one hears of the other\'s, and of its going', () => {
    elsewhere({ text: 'Who rang the bell?', at: now() });
    patchSlice('registry', adoptStoredRegistry(getState().registry)!);
    expect(findOutOf(getState().registry.worlds[0])?.text).toBe('Who rang the bell?');
    elsewhere(undefined);
    patchSlice('registry', adoptStoredRegistry(getState().registry)!);
    expect(findOutOf(getState().registry.worlds[0])).toBeNull();
  });

  it('a time still to come, from a clock that was wrong, never shuts the line', () => {
    elsewhere({ text: 'Who rang the bell?', at: new Date(Date.now() + 86_400_000).toISOString() });
    writeFindOut('w1', 'typed now', now());
    expect(findOutOf(stored().worlds[0])?.text).toBe('typed now');
  });
});
